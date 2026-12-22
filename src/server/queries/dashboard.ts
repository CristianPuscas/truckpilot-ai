import "server-only";

import { cache } from "react";
import { z } from "zod";

import { requireStaff, type StaffSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { getCompanySettings } from "@/server/queries/settings";
import { ensureFreshSnapshots } from "@/server/services/hos";

/**
 * Dashboard reads (ARCHITECTURE_PLAN §4). Every number comes from the DB RPCs
 * and views; nothing is computed from guesses here. Results are zod-parsed so a
 * contract drift surfaces as a section error instead of a wrong number.
 * All reads go through the user's JWT → RLS applies.
 */

export type DashboardScope = "all" | "mine";

/** Snapshots older than this are recomputed before the dashboard reads them. */
export const DASHBOARD_HOS_MAX_AGE_MINUTES = 15;
/** get_dashboard_stats counts a snapshot as current for 30 minutes (§4.2). */
const HOS_SNAPSHOT_CURRENT_MS = 30 * 60_000;

/**
 * Most stale drivers recomputed inline per dashboard request (oldest snapshot first).
 * Phase 7 load test: 100 inline recomputes cost ~1.5 s when a large fleet went stale at
 * once (each recompute is several round trips plus the engine); 20 keep that under
 * ~0.4 s. The rest is left to the next dashboard loads (20 more each) and the
 * `hos_refresh` cron job (/api/cron/hourly and /api/cron/daily, see docs/RUNBOOK.md).
 * Writes (status changes, corrections, settings) still recompute the affected drivers
 * immediately (services/hos.ts `recomputeAfterWrite`), so this only bounds how quickly
 * the clock-driven ageing of untouched drivers is caught up on a very large fleet;
 * HOS counts on the dashboard only ever use snapshots ≤ 30 minutes old.
 */
export const DASHBOARD_HOS_INLINE_RECOMPUTE_LIMIT = 20;

/**
 * Phase 3 (§4.2): before HOS numbers are read, recompute stale engine snapshots
 * (active drivers with events in the last 9 days; missing, > 15 min old, or older
 * than an input change), at most DASHBOARD_HOS_INLINE_RECOMPUTE_LIMIT per request.
 * Runs once per request; the caller has already passed requireStaff(). Never throws.
 */
const refreshHosSnapshots = cache(async () =>
  ensureFreshSnapshots({
    maxAgeMinutes: DASHBOARD_HOS_MAX_AGE_MINUTES,
    limit: DASHBOARD_HOS_INLINE_RECOMPUTE_LIMIT,
  }),
);

/** `mine` only applies to dispatchers (drivers.dispatcher_id = auth.uid()). */
export function effectiveScope(staff: StaffSession, requested: DashboardScope): DashboardScope {
  return staff.role === "dispatcher" && requested === "mine" ? "mine" : "all";
}

const count = z.coerce.number().int().nonnegative();

// --- get_dashboard_stats(p_scope) → jsonb (§4.2) -----------------------------
const dashboardStatsSchema = z.object({
  total_drivers: count,
  active_drivers: count,
  available_drivers: count,
  drivers_on_duty: count,
  drivers_driving: count.optional(),
  drivers_on_duty_not_driving: count.optional(),
  drivers_sleeper: count,
  drivers_on_break: count,
  /** NULL while the HOS engine is inactive (Phase 1–2): never approximated. */
  hos_warnings: count.nullable(),
  hos_engine_active: z.boolean(),
  active_loads: count,
  pending_deliveries: count,
  overdue_deliveries: count.optional(),
  completed_loads_30d: count,
  /** First local day (company timezone) of the completed-loads window, `YYYY-MM-DD`. */
  completed_since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  open_violations: count,
  pending_corrections: count,
  expiring_items: count,
  generated_at: z.string(),
});

export type DashboardStats = z.infer<typeof dashboardStatsSchema>;

export async function getDashboardStats(
  requested: DashboardScope = "all",
): Promise<{ stats: DashboardStats; scope: DashboardScope; staff: StaffSession }> {
  const staff = await requireStaff();
  const scope = effectiveScope(staff, requested);
  await refreshHosSnapshots();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_dashboard_stats", { p_scope: scope });
  if (error) throw new Error(`get_dashboard_stats: ${error.message}`);
  return { stats: dashboardStatsSchema.parse(data), scope, staff };
}

// --- get_fleet_activity(p_days) → table (§4.3) -------------------------------
const fleetActivityRowSchema = z.object({
  day: z.string(),
  driving_hours: z.coerce.number(),
  on_duty_hours: z.coerce.number(),
  loads_picked_up: count,
  loads_delivered: count,
  loads_created: count,
});

export type FleetActivityRow = z.infer<typeof fleetActivityRowSchema>;

export async function getFleetActivity(
  requested: DashboardScope = "all",
  days = 14,
): Promise<FleetActivityRow[]> {
  const staff = await requireStaff();
  const scope = effectiveScope(staff, requested);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_fleet_activity", {
    p_days: days,
    p_scope: scope,
  });
  if (error) throw new Error(`get_fleet_activity: ${error.message}`);
  return z
    .array(fleetActivityRowSchema)
    .parse(data ?? [])
    .sort((a, b) => a.day.localeCompare(b.day));
}

// --- v_driver_current_status (§4.1, §4.4 driver status overview) -------------
export const ACTIVITY_STATES = [
  "driving",
  "on_duty",
  "sleeper",
  "on_break",
  "off_duty",
  "no_data",
] as const;
export type ActivityState = (typeof ACTIVITY_STATES)[number];

const driverStatusRowSchema = z.object({
  driver_id: z.string(),
  driver_code: z.string(),
  full_name: z.string(),
  employment_status: z.string(),
  current_status: z.string().nullable(),
  status_since: z.string().nullable(),
  activity_state: z.enum(ACTIVITY_STATES),
  has_active_load: z.boolean().nullable(),
  active_load_id: z.string().nullable(),
  active_load_number: z.string().nullable(),
  availability: z.string(),
});

export type DriverStatusRow = {
  driverId: string;
  driverCode: string;
  fullName: string;
  activityState: ActivityState;
  statusSince: string | null;
  availability: string;
  activeLoadId: string | null;
  activeLoadNumber: string | null;
  /** From the driver's current HOS snapshot (≤ 30 min old); null without one. */
  driveRemainingMin: number | null;
  hosAlertLevel: "ok" | "warning" | "out_of_hours" | "violation" | null;
};

export type DriverStatusOverview = {
  counts: Record<ActivityState, number>;
  /** Active drivers by `availability` (available | on_load | unavailable). */
  availability: Record<"available" | "on_load" | "unavailable", number>;
  totalActive: number;
  drivers: DriverStatusRow[];
  /** Scope actually applied (dispatchers only may narrow to "mine"). */
  scope: DashboardScope;
};

/** Priority for the top-10 table: who is working right now comes first. */
const STATE_PRIORITY: Record<ActivityState, number> = {
  driving: 0,
  on_duty: 1,
  on_break: 2,
  sleeper: 3,
  off_duty: 4,
  no_data: 5,
};

export async function getDriverStatusOverview(
  requested: DashboardScope = "all",
  limit = 10,
): Promise<DriverStatusOverview> {
  const staff = await requireStaff();
  const scope = effectiveScope(staff, requested);
  await refreshHosSnapshots(); // availability uses the latest fresh HOS snapshot (§4.1)
  const supabase = await createClient();

  let query = supabase
    .from("v_driver_current_status")
    .select(
      "driver_id, driver_code, full_name, employment_status, current_status, status_since, activity_state, has_active_load, active_load_id, active_load_number, availability",
    )
    .eq("employment_status", "active");
  if (scope === "mine") query = query.eq("dispatcher_id", staff.userId);

  const { data, error } = await query;
  if (error) throw new Error(`v_driver_current_status: ${error.message}`);
  const rows = z.array(driverStatusRowSchema).parse(data ?? []);

  const counts = Object.fromEntries(ACTIVITY_STATES.map((s) => [s, 0])) as Record<
    ActivityState,
    number
  >;
  for (const r of rows) counts[r.activity_state] += 1;
  const availability = { available: 0, on_load: 0, unavailable: 0 };
  for (const r of rows) {
    if (r.availability === "available" || r.availability === "on_load" || r.availability === "unavailable") {
      availability[r.availability] += 1;
    }
  }

  const top = [...rows]
    .sort(
      (a, b) =>
        STATE_PRIORITY[a.activity_state] - STATE_PRIORITY[b.activity_state] ||
        (a.status_since ?? "9999").localeCompare(b.status_since ?? "9999") ||
        a.full_name.localeCompare(b.full_name),
    )
    .slice(0, limit);

  const hosByDriver = new Map<string, { drive: number; alert: DriverStatusRow["hosAlertLevel"] }>();
  if (top.length) {
    const { data: snaps, error: snapError } = await supabase
      .from("v_driver_hos_latest")
      .select("driver_id, drive_remaining_min, alert_level, computed_at")
      .in(
        "driver_id",
        top.map((r) => r.driver_id),
      )
      .gt("computed_at", new Date(Date.now() - HOS_SNAPSHOT_CURRENT_MS).toISOString());
    if (snapError) throw new Error(`v_driver_hos_latest: ${snapError.message}`);
    for (const h of snaps ?? []) {
      hosByDriver.set(h.driver_id, { drive: h.drive_remaining_min, alert: h.alert_level });
    }
  }

  return {
    counts,
    availability,
    totalActive: rows.length,
    scope,
    drivers: top.map((r) => ({
      driverId: r.driver_id,
      driverCode: r.driver_code,
      fullName: r.full_name,
      activityState: r.activity_state,
      statusSince: r.status_since,
      availability: r.availability,
      activeLoadId: r.active_load_id,
      activeLoadNumber: r.active_load_number,
      driveRemainingMin: hosByDriver.get(r.driver_id)?.drive ?? null,
      hosAlertLevel: hosByDriver.get(r.driver_id)?.alert ?? null,
    })),
  };
}

// --- v_driver_hos_latest (§4.4 HOS alerts) ------------------------------------
const hosAlertRowSchema = z.object({
  driver_id: z.string(),
  alert_level: z.enum(["ok", "warning", "out_of_hours", "violation"]),
  limiting_factor: z.string().nullable(),
  drive_remaining_min: count,
  shift_remaining_min: count,
  break_remaining_min: count,
  cycle_remaining_min: count,
  computed_at: z.string(),
});

export type HosAlert = {
  driverId: string;
  driverName: string;
  driverCode: string;
  alertLevel: "warning" | "out_of_hours" | "violation";
  limitingFactor: string | null;
  driveRemainingMin: number;
  shiftRemainingMin: number;
  breakRemainingMin: number;
  cycleRemainingMin: number;
  computedAt: string;
};

const ALERT_ORDER = { violation: 0, out_of_hours: 1, warning: 2 } as const;

/**
 * Current engine snapshots (≤ 30 min, refreshed first) with a non-OK alert.
 * Without any snapshot this returns `engineActive: false` and the UI shows an
 * honest empty state (never a number).
 */
export async function getHosAlerts(
  requested: DashboardScope = "all",
  limit = 6,
): Promise<{ engineActive: boolean; alerts: HosAlert[] }> {
  const staff = await requireStaff();
  const scope = effectiveScope(staff, requested);
  await refreshHosSnapshots();
  const supabase = await createClient();

  const { count: snapshotCount, error: countError } = await supabase
    .from("v_driver_hos_latest")
    .select("driver_id", { count: "exact", head: true });
  if (countError) throw new Error(`v_driver_hos_latest: ${countError.message}`);
  if (!snapshotCount) return { engineActive: false, alerts: [] };

  const { data, error } = await supabase
    .from("v_driver_hos_latest")
    .select(
      "driver_id, alert_level, limiting_factor, drive_remaining_min, shift_remaining_min, break_remaining_min, cycle_remaining_min, computed_at",
    )
    .neq("alert_level", "ok")
    // Same freshness rule as get_dashboard_stats.hos_warnings: only current snapshots.
    .gt("computed_at", new Date(Date.now() - HOS_SNAPSHOT_CURRENT_MS).toISOString());
  if (error) throw new Error(`v_driver_hos_latest: ${error.message}`);
  const rows = z.array(hosAlertRowSchema).parse(data ?? []);
  if (!rows.length) return { engineActive: true, alerts: [] };

  let driversQuery = supabase
    .from("v_driver_current_status")
    .select("driver_id, driver_code, full_name, dispatcher_id, employment_status")
    .in(
      "driver_id",
      rows.map((r) => r.driver_id),
    )
    .eq("employment_status", "active");
  if (scope === "mine") driversQuery = driversQuery.eq("dispatcher_id", staff.userId);
  const { data: drivers, error: driversError } = await driversQuery;
  if (driversError) throw new Error(`drivers: ${driversError.message}`);
  const byId = new Map(
    z
      .array(z.object({ driver_id: z.string(), driver_code: z.string(), full_name: z.string() }))
      .parse(drivers ?? [])
      .map((d) => [d.driver_id, d]),
  );

  const alerts: HosAlert[] = [];
  for (const r of rows) {
    const d = byId.get(r.driver_id);
    if (!d || r.alert_level === "ok") continue;
    alerts.push({
      driverId: r.driver_id,
      driverName: d.full_name,
      driverCode: d.driver_code,
      alertLevel: r.alert_level,
      limitingFactor: r.limiting_factor,
      driveRemainingMin: r.drive_remaining_min,
      shiftRemainingMin: r.shift_remaining_min,
      breakRemainingMin: r.break_remaining_min,
      cycleRemainingMin: r.cycle_remaining_min,
      computedAt: r.computed_at,
    });
  }
  alerts.sort(
    (a, b) =>
      ALERT_ORDER[a.alertLevel] - ALERT_ORDER[b.alertLevel] ||
      Math.min(a.driveRemainingMin, a.shiftRemainingMin) -
        Math.min(b.driveRemainingMin, b.shiftRemainingMin),
  );
  return { engineActive: true, alerts: alerts.slice(0, limit) };
}

// --- v_recent_activity (§4.4) -------------------------------------------------
const activityRowSchema = z.object({
  occurred_at: z.string(),
  kind: z.string(),
  title: z.string(),
  actor_id: z.string().nullable(),
  actor_name: z.string().nullable(),
  entity_table: z.string().nullable(),
  entity_id: z.string().nullable(),
  link_path: z.string().nullable(),
});

export type ActivityItem = {
  id: string;
  occurredAt: string;
  kind: string;
  title: string;
  actorName: string | null;
  linkPath: string | null;
};

/** Latest activity plus `asOf` (server clock at read time) for relative times. */
export async function getRecentActivity(
  limit = 15,
): Promise<{ items: ActivityItem[]; asOf: string }> {
  await requireStaff();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("v_recent_activity")
    .select("occurred_at, kind, title, actor_id, actor_name, entity_table, entity_id, link_path")
    .order("occurred_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`v_recent_activity: ${error.message}`);
  const rows = z.array(activityRowSchema).parse(data ?? []);

  const items = rows.map((r, i) => ({
    id: `${r.kind}:${r.entity_id ?? i}:${r.occurred_at}`,
    occurredAt: r.occurred_at,
    kind: r.kind,
    title: r.title,
    actorName: r.actor_name,
    linkPath: r.link_path && /^\/[^/\\]/.test(r.link_path) ? r.link_path : null,
  }));
  return { items, asOf: new Date().toISOString() };
}

// --- Company context for formatting -------------------------------------------

/** Home-terminal timezone used for every dashboard timestamp (§4: day boundaries). */
export async function getDashboardTimezone(): Promise<string> {
  const settings = await getCompanySettings();
  return settings?.homeTerminalTimezone ?? "America/Chicago";
}
