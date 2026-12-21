/**
 * HOS service core (ARCHITECTURE_PLAN §7 PHASE 3, docs/HOS_ENGINE.md §7).
 *
 * Client-injected so it can be tested with a mocked Supabase client; the
 * production wrapper (`./hos.ts`) passes the service-role client. CALLERS MUST
 * AUTHORIZE FIRST: the service-role client bypasses RLS.
 *
 * - Reads effective events only (`v_duty_events_effective`): now − 9 days plus
 *   the last event before that window.
 * - Never re-implements hour arithmetic: every number comes from `computeHos`.
 * - Writes `hos_calculations` snapshots (dedupe by input_hash + ruleset), reconciles
 *   `violations` rows with source = 'hos_engine' (never touches other sources), and
 *   fans out deduped `hos_warning` / `hos_violation` notifications.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  computeHos,
  dutyEventsFromRows,
  hosConfigFromSettings,
  VIOLATION_LOOKBACK_MIN,
  type DutyEventRow,
  type HosInput,
  type HosResult,
  type HosViolation,
} from "@/domain/hos";
import type { Database, Json } from "@/lib/supabase/database.types";

export type HosDb = SupabaseClient<Database>;

/** The engine needs ≥ 8 days; the plan loads 9 (plus the last event before). */
export const HOS_INPUT_WINDOW_DAYS = 9;
/** A snapshot with the same input hash and an `as_of` this recent is reused, not rewritten. */
export const SNAPSHOT_REUSE_MS = 60_000;

const DAY_MS = 86_400_000;

export const VIOLATION_RULE_LABELS: Record<HosViolation["dbRule"], string> = {
  hos_11_hour_driving: "11-hour driving limit",
  hos_14_hour_window: "14-hour window",
  hos_30_min_break: "30-minute break",
  hos_60_7_cycle: "60-hour/7-day cycle",
  hos_70_8_cycle: "70-hour/8-day cycle",
};

export type EffectiveEventRow = {
  id: string;
  driver_id: string;
  status: Database["public"]["Enums"]["duty_status"] | null;
  started_at: string;
  special_category: Database["public"]["Enums"]["special_driving_category"];
  adverse_driving: boolean;
  origin: Database["public"]["Enums"]["duty_event_origin"];
  location_text: string | null;
  notes: string | null;
};

export type HosDriverContext = {
  id: string;
  fullName: string;
  driverCode: string;
  timezone: string;
  dispatcherId: string | null;
  employmentStatus: string;
};

export type HosInputBundle = {
  driver: HosDriverContext;
  /** Effective rows fed to the engine (ascending by start). */
  rows: EffectiveEventRow[];
  input: HosInput;
};

const EVENT_COLUMNS = "id, driver_id, status, started_at, special_category, adverse_driving, origin, location_text, notes";

function fail(what: string, error: { message: string } | null | undefined): never {
  throw new Error(`[hos] ${what}: ${error?.message ?? "unknown error"}`);
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

function validTz(tz: string | null | undefined): tz is string {
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function resolveTimezone(driverTz: string | null | undefined, homeTerminalTz: string | null | undefined): string {
  if (validTz(driverTz)) return driverTz;
  if (validTz(homeTerminalTz)) return homeTerminalTz;
  return "America/Chicago";
}

export async function loadHosInput(db: HosDb, driverId: string, nowMs: number): Promise<HosInputBundle | null> {
  const windowStart = new Date(nowMs - HOS_INPUT_WINDOW_DAYS * DAY_MS).toISOString();

  const [driverRes, settingsRes, windowRes, priorRes] = await Promise.all([
    db
      .from("drivers")
      .select("id, full_name, driver_code, timezone, dispatcher_id, employment_status")
      .eq("id", driverId)
      .maybeSingle(),
    db
      .from("company_settings")
      .select(
        "home_terminal_timezone, hos_cycle_rule, hos_day_start_time, hos_split_sleeper_enabled, hos_restart_34_enabled, hos_adverse_driving_enabled, hos_short_haul_enabled, hos_big_day_16h_enabled, hos_warn_drive_min, hos_warn_shift_min, hos_warn_break_min, hos_warn_cycle_min",
      )
      .eq("id", 1)
      .maybeSingle(),
    db
      .from("v_duty_events_effective")
      .select(EVENT_COLUMNS)
      .eq("driver_id", driverId)
      .gte("started_at", windowStart)
      .order("started_at", { ascending: true })
      .limit(5000),
    db
      .from("v_duty_events_effective")
      .select(EVENT_COLUMNS)
      .eq("driver_id", driverId)
      .lt("started_at", windowStart)
      .order("started_at", { ascending: false })
      .limit(1),
  ]);
  if (driverRes.error) fail("driver", driverRes.error);
  if (settingsRes.error) fail("company_settings", settingsRes.error);
  if (windowRes.error) fail("events", windowRes.error);
  if (priorRes.error) fail("prior event", priorRes.error);
  const d = driverRes.data;
  if (!d) return null;

  const rows = [...((priorRes.data ?? []) as EffectiveEventRow[]), ...((windowRes.data ?? []) as EffectiveEventRow[])];
  const driver: HosDriverContext = {
    id: d.id,
    fullName: d.full_name,
    driverCode: d.driver_code,
    // Same rule as the HOS pages (src/server/queries/hos.ts): the driver's home-terminal
    // timezone, or the company home terminal when the driver's is missing/invalid.
    timezone: resolveTimezone(d.timezone, settingsRes.data?.home_terminal_timezone),
    dispatcherId: d.dispatcher_id,
    employmentStatus: d.employment_status,
  };
  return {
    driver,
    rows,
    input: {
      events: dutyEventsFromRows(rows as DutyEventRow[]),
      now: nowMs,
      timezone: driver.timezone,
      config: hosConfigFromSettings(settingsRes.data),
    },
  };
}

// ---------------------------------------------------------------------------
// Snapshot
// ---------------------------------------------------------------------------

const nonNeg = (n: number) => Math.max(0, Math.floor(Number.isFinite(n) ? n : 0));

export function snapshotRow(driverId: string, r: HosResult): Database["public"]["Tables"]["hos_calculations"]["Insert"] {
  return {
    driver_id: driverId,
    as_of: r.asOf,
    ruleset_version: r.rulesetVersion,
    input_hash: r.inputHash,
    current_status: r.currentStatus,
    current_status_since: r.currentStatusSince,
    can_drive: r.canDrive,
    limiting_factor: r.limitingFactor,
    alert_level: r.alertLevel,
    drive_remaining_min: nonNeg(r.clocks.driveRemainingMin),
    shift_remaining_min: nonNeg(r.clocks.shiftRemainingMin),
    break_remaining_min: nonNeg(r.clocks.breakRemainingMin),
    cycle_remaining_min: nonNeg(r.clocks.cycleRemainingMin),
    cycle_used_min: nonNeg(r.cycle.usedMin),
    shift_started_at: r.timestamps.shiftStartedAt,
    shift_ends_at: r.timestamps.shiftEndsAt,
    next_reset_at: r.timestamps.tenHourResetAt,
    restart_34_at: r.timestamps.restart34At,
    violation_count: r.violations.length,
    result: r as unknown as NonNullable<Json>,
  };
}

// ---------------------------------------------------------------------------
// Violations reconcile
// ---------------------------------------------------------------------------

type ExistingViolation = {
  id: string;
  rule: Database["public"]["Enums"]["violation_rule"];
  occurred_at: string;
  ended_at: string | null;
  over_by_min: number | null;
  severity: Database["public"]["Enums"]["violation_severity"];
  status: Database["public"]["Enums"]["violation_status"];
  details: Json;
};

export function violationKey(rule: string, at: string): string {
  return `${rule}|${Date.parse(at)}`;
}

export function violationDescription(v: HosViolation): string {
  const label = VIOLATION_RULE_LABELS[v.dbRule];
  const state = v.provisional ? " (provisional — a pending split-sleeper period could still cancel it)" : v.ongoing ? " (ongoing)" : "";
  return `${label}: ${v.overByMin} min of driving past the limit${state}. ${v.cfr}. Detected by the HOS engine — an operational aid, not a legal compliance determination.`;
}

function asObject(j: Json): Record<string, Json | undefined> {
  return j && typeof j === "object" && !Array.isArray(j) ? (j as Record<string, Json | undefined>) : {};
}

export type ReconcileOutcome = {
  inserted: { id: string; violation: HosViolation }[];
  updated: string[];
  superseded: { id: string; rule: string; occurredAt: string }[];
};

export async function reconcileViolations(
  db: HosDb,
  driverId: string,
  result: HosResult,
  snapshotId: string | null,
  nowMs: number,
): Promise<ReconcileOutcome> {
  const outcome: ReconcileOutcome = { inserted: [], updated: [], superseded: [] };
  const lookbackStart = nowMs - VIOLATION_LOOKBACK_MIN * 60_000;
  const { data, error } = await db
    .from("violations")
    .select("id, rule, occurred_at, ended_at, over_by_min, severity, status, details")
    .eq("driver_id", driverId)
    .eq("source", "hos_engine")
    .gte("occurred_at", new Date(nowMs - (HOS_INPUT_WINDOW_DAYS + 7) * DAY_MS).toISOString());
  if (error) fail("violations", error);
  const existing = new Map<string, ExistingViolation>();
  for (const row of (data ?? []) as ExistingViolation[]) existing.set(violationKey(row.rule, row.occurred_at), row);

  const seen = new Set<string>();
  for (const v of result.violations) {
    const key = violationKey(v.dbRule, v.startedAt);
    seen.add(key);
    const details = {
      engine_rule: v.rule,
      cfr: v.cfr,
      ongoing: v.ongoing,
      provisional: v.provisional,
      superseded_by_recalc: false,
      as_of: result.asOf,
    };
    const row = existing.get(key);
    if (row) {
      if (row.status !== "open" && row.status !== "under_review") continue; // reviewed: leave alone
      const prev = asObject(row.details);
      const changed =
        Date.parse(row.ended_at ?? "") !== Date.parse(v.endedAt) ||
        row.over_by_min !== v.overByMin ||
        row.severity !== v.severity ||
        prev.ongoing !== v.ongoing ||
        prev.provisional !== v.provisional ||
        prev.superseded_by_recalc === true;
      if (!changed) continue;
      const { error: upErr } = await db
        .from("violations")
        .update({
          ended_at: v.endedAt,
          over_by_min: v.overByMin,
          severity: v.severity,
          related_event_ids: v.eventIds,
          hos_calculation_id: snapshotId,
          hos_ruleset_version: result.rulesetVersion,
          description: violationDescription(v),
          details: { ...prev, ...details } as NonNullable<Json>,
        })
        .eq("id", row.id)
        .eq("source", "hos_engine");
      if (upErr) fail("violation update", upErr);
      outcome.updated.push(row.id);
      continue;
    }
    // Provisional WINDOW_14 intervals can vanish when a split pair completes: they stay
    // in the snapshot only and are recorded once confirmed.
    if (v.provisional) continue;
    const { data: ins, error: insErr } = await db
      .from("violations")
      .insert({
        driver_id: driverId,
        rule: v.dbRule,
        severity: v.severity,
        status: "open",
        source: "hos_engine",
        occurred_at: v.startedAt,
        ended_at: v.endedAt,
        over_by_min: v.overByMin,
        hos_ruleset_version: result.rulesetVersion,
        hos_calculation_id: snapshotId,
        related_event_ids: v.eventIds,
        description: violationDescription(v),
        details: details as NonNullable<Json>,
      })
      .select("id")
      .single();
    if (insErr) {
      if (insErr.code === "23505") continue; // a concurrent run recorded it first
      fail("violation insert", insErr);
    }
    outcome.inserted.push({ id: ins.id, violation: v });
  }

  // Open engine violations inside the engine's reporting window that the engine no
  // longer finds (e.g. after a correction): never deleted — flagged for Safety.
  for (const [key, row] of existing) {
    if (seen.has(key)) continue;
    if (row.status !== "open" && row.status !== "under_review") continue;
    const end = Date.parse(row.ended_at ?? row.occurred_at);
    if (!(end >= lookbackStart)) continue;
    const prev = asObject(row.details);
    if (prev.superseded_by_recalc === true) continue;
    const { error: upErr } = await db
      .from("violations")
      .update({
        details: { ...prev, superseded_by_recalc: true, superseded_at: result.asOf } as NonNullable<Json>,
        hos_calculation_id: snapshotId,
      })
      .eq("id", row.id)
      .eq("source", "hos_engine");
    if (upErr) fail("violation supersede", upErr);
    outcome.superseded.push({ id: row.id, rule: row.rule, occurredAt: row.occurred_at });
  }
  return outcome;
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

export type NotificationRow = {
  recipient_id: string;
  type: "hos_warning" | "hos_violation";
  severity: "info" | "warning" | "critical";
  title: string;
  body: string | null;
  link_path: string;
  entity_table: string | null;
  entity_id: string | null;
  dedupe_key: string;
};

export function buildHosNotifications(
  driver: HosDriverContext,
  result: HosResult,
  outcome: ReconcileOutcome,
  recipients: { id: string; role: string }[],
): NotificationRow[] {
  const link = `/hos/${driver.id}`;
  const who = `${driver.fullName} (${driver.driverCode})`;
  const all = recipients.map((r) => r.id);
  const reviewers = recipients.filter((r) => r.role === "admin" || r.role === "safety").map((r) => r.id);
  const rows: NotificationRow[] = [];
  const push = (ids: string[], n: Omit<NotificationRow, "recipient_id">) => {
    for (const id of new Set(ids)) rows.push({ ...n, recipient_id: id });
  };

  for (const { id, violation: v } of outcome.inserted) {
    push(all, {
      type: "hos_violation",
      severity: v.severity === "high" || v.severity === "critical" ? "critical" : "warning",
      title: `HOS violation — ${who}: ${VIOLATION_RULE_LABELS[v.dbRule]}`.slice(0, 200),
      body: violationDescription(v),
      link_path: link,
      entity_table: "violations",
      entity_id: id,
      dedupe_key: `hos_violation:${driver.id}:${v.dbRule}:${Date.parse(v.startedAt)}`,
    });
  }

  if (result.alertLevel !== "ok") {
    const shiftKey = result.shift.startedAt ?? result.timestamps.shiftStartedAt ?? "no-shift";
    for (const w of result.warnings) {
      if (w.kind !== "threshold") continue;
      push(all, {
        type: "hos_warning",
        severity: (w.remainingMin ?? 1) <= 0 ? "critical" : "warning",
        title: `HOS warning — ${who}: ${w.message}`.slice(0, 200),
        body: `${w.message} Calculated by the HOS engine — an operational aid, not a legal compliance determination.`,
        link_path: link,
        entity_table: "drivers",
        entity_id: driver.id,
        dedupe_key: `hos_warning:${driver.id}:${shiftKey}:${w.code}`,
      });
    }
  }

  for (const s of outcome.superseded) {
    push(reviewers, {
      type: "hos_violation",
      severity: "info",
      title: `HOS violation no longer detected — ${who}`.slice(0, 200),
      body: `After recalculation (e.g. a log correction) the engine no longer finds the ${
        VIOLATION_RULE_LABELS[s.rule as HosViolation["dbRule"]] ?? s.rule
      } violation that started ${s.occurredAt}. It was not deleted: review and dismiss it with a note.`,
      link_path: link,
      entity_table: "violations",
      entity_id: s.id,
      dedupe_key: `hos_violation_cleared:${s.id}`,
    });
  }
  return rows;
}

async function loadRecipients(db: HosDb, dispatcherId: string | null): Promise<{ id: string; role: string }[]> {
  const { data, error } = await db
    .from("profiles")
    .select("id, role, is_active")
    .eq("is_active", true)
    .in("role", ["admin", "safety", "dispatcher"]);
  if (error) fail("profiles", error);
  return (data ?? [])
    .filter((p) => p.role === "admin" || p.role === "safety" || (dispatcherId !== null && p.id === dispatcherId))
    .map((p) => ({ id: p.id, role: p.role }));
}

// ---------------------------------------------------------------------------
// computeForDriver / ensureFreshSnapshots
// ---------------------------------------------------------------------------

export type ComputeOutcome = {
  driverId: string;
  snapshotId: string | null;
  /** false when an identical recent snapshot was reused. */
  written: boolean;
  alertLevel: HosResult["alertLevel"];
  violations: { inserted: number; updated: number; superseded: number };
  notifications: number;
  result: HosResult;
};

export async function computeForDriver(
  db: HosDb,
  driverId: string,
  opts: { nowMs: number; notify?: boolean },
): Promise<ComputeOutcome | null> {
  const bundle = await loadHosInput(db, driverId, opts.nowMs);
  if (!bundle) return null;
  const result = computeHos(bundle.input);

  const { data: latest, error: latestErr } = await db
    .from("hos_calculations")
    .select("id, input_hash, ruleset_version, as_of")
    .eq("driver_id", driverId)
    .order("computed_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latestErr) fail("latest snapshot", latestErr);

  if (
    latest &&
    latest.input_hash === result.inputHash &&
    latest.ruleset_version === result.rulesetVersion &&
    Math.abs(opts.nowMs - Date.parse(latest.as_of)) < SNAPSHOT_REUSE_MS
  ) {
    return {
      driverId,
      snapshotId: latest.id,
      written: false,
      alertLevel: result.alertLevel,
      violations: { inserted: 0, updated: 0, superseded: 0 },
      notifications: 0,
      result,
    };
  }

  const { data: snap, error: snapErr } = await db
    .from("hos_calculations")
    .upsert(snapshotRow(driverId, result), { onConflict: "driver_id,input_hash,as_of" })
    .select("id")
    .single();
  if (snapErr) fail("snapshot", snapErr);

  const outcome = await reconcileViolations(db, driverId, result, snap.id, opts.nowMs);

  let notifications = 0;
  if (opts.notify !== false) {
    const recipients = await loadRecipients(db, bundle.driver.dispatcherId);
    const rows = buildHosNotifications(bundle.driver, result, outcome, recipients);
    if (rows.length) {
      const { data: n, error: nErr } = await db.rpc("hos_insert_notifications", { p_rows: rows as unknown as Json });
      if (nErr) fail("notifications", nErr);
      notifications = typeof n === "number" ? n : 0;
    }
  }

  return {
    driverId,
    snapshotId: snap.id,
    written: true,
    alertLevel: result.alertLevel,
    violations: {
      inserted: outcome.inserted.length,
      updated: outcome.updated.length,
      superseded: outcome.superseded.length,
    },
    notifications,
    result,
  };
}

export type EnsureFreshOutcome = {
  stale: number;
  computed: number;
  failed: { driverId: string; error: string }[];
};

export async function ensureFreshSnapshots(
  db: HosDb,
  opts: { driverIds?: string[]; maxAgeMinutes: number; nowMs: number; limit?: number; concurrency?: number },
): Promise<EnsureFreshOutcome> {
  const { data, error } = await db.rpc("hos_stale_drivers", {
    p_driver_ids: opts.driverIds && opts.driverIds.length ? opts.driverIds : undefined,
    p_max_age_minutes: opts.maxAgeMinutes,
    p_limit: opts.limit ?? 100,
  });
  if (error) fail("hos_stale_drivers", error);
  const ids = (data ?? []).map((r) => r.driver_id);
  const outcome: EnsureFreshOutcome = { stale: ids.length, computed: 0, failed: [] };
  const queue = [...ids];
  const workers = Array.from({ length: Math.max(1, Math.min(opts.concurrency ?? 4, queue.length)) }, async () => {
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      try {
        const r = await computeForDriver(db, id, { nowMs: opts.nowMs });
        if (r) outcome.computed += 1;
      } catch (err) {
        outcome.failed.push({ driverId: id, error: err instanceof Error ? err.message : String(err) });
      }
    }
  });
  await Promise.all(workers);
  return outcome;
}

// ---------------------------------------------------------------------------
// Correction dry run (before vs after)
// ---------------------------------------------------------------------------

export type CorrectionLike = {
  id: string;
  kind: Database["public"]["Enums"]["correction_kind"];
  driver_id: string;
  target_event_id: string | null;
  proposed_status: Database["public"]["Enums"]["duty_status"] | null;
  proposed_started_at: string | null;
  proposed_special_category: Database["public"]["Enums"]["special_driving_category"] | null;
  proposed_adverse_driving: boolean | null;
};

export const PROPOSED_EVENT_PREFIX = "proposed:";

/** Effective rows → the rows the effective view would contain after approval. Pure. */
export function applyCorrectionToRows(rows: readonly EffectiveEventRow[], c: CorrectionLike): EffectiveEventRow[] {
  const target = c.target_event_id ? rows.find((r) => r.id === c.target_event_id) : undefined;
  const without = c.target_event_id ? rows.filter((r) => r.id !== c.target_event_id) : [...rows];
  if (c.kind === "void") return without;
  if (!c.proposed_status || !c.proposed_started_at) return [...rows];
  const proposed: EffectiveEventRow = {
    id: `${PROPOSED_EVENT_PREFIX}${c.id}`,
    driver_id: c.driver_id,
    status: c.proposed_status,
    started_at: c.proposed_started_at,
    special_category: c.proposed_special_category ?? "none",
    adverse_driving: (c.proposed_adverse_driving ?? false) && c.proposed_status === "driving",
    origin: "correction",
    location_text: target?.location_text ?? null,
    notes: target?.notes ?? null,
  };
  return [...without, proposed].sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at));
}

export type HosSummary = {
  alertLevel: HosResult["alertLevel"];
  canDrive: boolean;
  limitingFactor: HosResult["limitingFactor"];
  currentStatus: HosResult["currentStatus"];
  headline: string;
  clocks: HosResult["clocks"];
  cycleUsedMin: number;
  violations: {
    rule: HosViolation["rule"];
    dbRule: HosViolation["dbRule"];
    label: string;
    severity: HosViolation["severity"];
    startedAt: string;
    endedAt: string;
    overByMin: number;
    provisional: boolean;
    ongoing: boolean;
  }[];
  dataQuality: { code: string; severity: string; message: string }[];
};

export function summarizeHos(r: HosResult): HosSummary {
  return {
    alertLevel: r.alertLevel,
    canDrive: r.canDrive,
    limitingFactor: r.limitingFactor,
    currentStatus: r.currentStatus,
    headline: r.explain.headline,
    clocks: r.clocks,
    cycleUsedMin: r.cycle.usedMin,
    violations: r.violations.map((v) => ({
      rule: v.rule,
      dbRule: v.dbRule,
      label: VIOLATION_RULE_LABELS[v.dbRule],
      severity: v.severity,
      startedAt: v.startedAt,
      endedAt: v.endedAt,
      overByMin: v.overByMin,
      provisional: v.provisional,
      ongoing: v.ongoing,
    })),
    dataQuality: r.dataQuality.map((d) => ({ code: d.code, severity: d.severity, message: d.message })),
  };
}

export type DryRunTimelineEvent = {
  id: string;
  status: NonNullable<EffectiveEventRow["status"]>;
  startedAt: number;
  specialCategory: EffectiveEventRow["special_category"];
  origin: string;
  locationText: string | null;
  notes: string | null;
};

export type CorrectionDryRun = {
  /** Carrier days (engine recap rows, DST-aware) + original and proposed logs for a timeline overlay. */
  timeline: {
    days: { date: string; startsAt: number; endsAt: number }[];
    now: number;
    original: DryRunTimelineEvent[];
    proposed: DryRunTimelineEvent[];
    /** The carrier day the change falls on (when inside the window). */
    focusDate: string | null;
  };
  timezone: string;
  asOf: string;
  rulesetVersion: string;
  before: HosSummary;
  after: HosSummary;
  /** False when the change lies outside the engine's input window (no effect on current clocks). */
  withinWindow: boolean;
};

export async function dryRunCorrection(db: HosDb, c: CorrectionLike, nowMs: number): Promise<CorrectionDryRun | null> {
  const bundle = await loadHosInput(db, c.driver_id, nowMs);
  if (!bundle) return null;
  const before = computeHos(bundle.input);
  const proposedRows = applyCorrectionToRows(bundle.rows, c);
  const after = computeHos({ ...bundle.input, events: dutyEventsFromRows(proposedRows as DutyEventRow[]) });
  const windowStart = nowMs - HOS_INPUT_WINDOW_DAYS * DAY_MS;
  const touched = [
    c.proposed_started_at ? Date.parse(c.proposed_started_at) : Number.NaN,
    ...bundle.rows.filter((r) => r.id === c.target_event_id).map((r) => Date.parse(r.started_at)),
  ].filter(Number.isFinite);
  const toTimeline = (rows: readonly EffectiveEventRow[]): DryRunTimelineEvent[] =>
    rows
      .filter((r): r is EffectiveEventRow & { status: NonNullable<EffectiveEventRow["status"]> } => r.status !== null)
      .map((r) => ({
        id: r.id,
        status: r.status,
        startedAt: Date.parse(r.started_at),
        specialCategory: r.special_category,
        origin: r.origin,
        locationText: r.location_text,
        notes: r.notes,
      }));
  const days = before.cycle.recap.map((r) => ({ date: r.date, startsAt: Date.parse(r.startsAt), endsAt: Date.parse(r.endsAt) }));
  const focus = touched.length ? Math.min(...touched) : Number.NaN;
  return {
    timeline: {
      days,
      now: nowMs,
      original: toTimeline(bundle.rows),
      proposed: toTimeline(proposedRows),
      focusDate: days.find((d) => focus >= d.startsAt && focus < d.endsAt)?.date ?? null,
    },
    timezone: bundle.driver.timezone,
    asOf: before.asOf,
    rulesetVersion: before.rulesetVersion,
    before: summarizeHos(before),
    after: summarizeHos(after),
    withinWindow: touched.some((t) => t >= windowStart) || (c.kind === "void" && touched.length > 0),
  };
}
