import "server-only";

import { TZDate } from "@date-fns/tz";
import { cache } from "react";

import type {
  DriverHos,
  HosBoardRow,
  HosDriver,
  HosDriverOption,
  HosEvent,
  TimelineDayRef,
} from "@/components/hos/types";
import { parseTableParams, type SortState } from "@/components/shared/data-table/search-params";
import {
  dutyEventsFromRows,
  hosConfigFromSettings,
  type DutyEventInput,
  type HosAlertLevel,
  type HosResult,
  type HosRulesetConfig,
  type HosSettingsRow,
  US_PROPERTY_LIMITS,
} from "@/domain/hos";
import { isValidTimeZone } from "@/domain/format";
import { requireStaff, type StaffSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/database.types";
import { uuidSchema } from "@/lib/validation/common";
import { computeHosForWindow, hosInputWindowStart } from "@/server/services/hos-window";

/**
 * HOS reads for the fleet board, the driver HOS page and the cycle calculator
 * (ARCHITECTURE_PLAN §7 PHASE 3). Every number shown comes from `computeHos`:
 *   effective events (v_duty_events_effective, user JWT → RLS) for the shared
 *   input window (services/hos-window.ts: 8 reporting days + cycle days + 1)
 *   plus the last event before that window, the company HOS settings
 *   (`hosConfigFromSettings`) and the driver's timezone (falls back to the
 *   home-terminal timezone when the driver has none or it is invalid).
 * The engine runs live with `now`, so the result is always at least as fresh
 * as any stored snapshot (hos_calculations); nothing here writes.
 */

/** §395.3(a)(3)(ii): driving minutes before the 30-minute break (engine constant). */
const BREAK_AFTER_DRIVING_MIN = US_PROPERTY_LIMITS.breakAfterDrivingMin;
/** PostgREST `max_rows`; larger reads are paged. */
const PAGE = 1000;

export type { DriverHos, HosBoardRow, HosDriver, HosDriverOption, HosEvent, TimelineDayRef };

type EffectiveRow = Database["public"]["Views"]["v_duty_events_effective"]["Row"];

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
export type HosSettings = {
  config: HosRulesetConfig;
  homeTerminalTimezone: string;
};

const HOS_SETTINGS_COLUMNS =
  "home_terminal_timezone, hos_cycle_rule, hos_day_start_time, hos_split_sleeper_enabled, hos_restart_34_enabled, hos_adverse_driving_enabled, hos_short_haul_enabled, hos_big_day_16h_enabled, hos_warn_drive_min, hos_warn_shift_min, hos_warn_break_min, hos_warn_cycle_min";

export const getHosSettings = cache(async (): Promise<HosSettings> => {
  await requireStaff();
  const supabase = await createClient();
  const { data, error } = await supabase.from("company_settings").select(HOS_SETTINGS_COLUMNS).maybeSingle();
  if (error) throw new Error(`company_settings: ${error.message}`);
  const row = data as (HosSettingsRow & { home_terminal_timezone: string }) | null;
  return {
    config: hosConfigFromSettings(row),
    homeTerminalTimezone: row?.home_terminal_timezone ?? "America/Chicago",
  };
});

function driverTimezone(tz: string | null | undefined, fallback: string): string {
  return tz && isValidTimeZone(tz) ? tz : fallback;
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------
const EVENT_COLUMNS =
  "id, driver_id, status, started_at, special_category, adverse_driving, origin, location_text, notes, source_ref, created_at, correction_id, supersedes_event_id";

type EventRow = Pick<
  EffectiveRow,
  | "id"
  | "driver_id"
  | "status"
  | "started_at"
  | "special_category"
  | "adverse_driving"
  | "origin"
  | "location_text"
  | "notes"
  | "source_ref"
  | "created_at"
  | "correction_id"
  | "supersedes_event_id"
>;

function mapEvent(r: EventRow): HosEvent | null {
  if (!r.status) return null;
  return {
    id: r.id,
    status: r.status,
    startedAt: r.started_at,
    specialCategory: r.special_category ?? "none",
    adverseDriving: r.adverse_driving === true,
    origin: r.origin,
    locationText: r.location_text,
    notes: r.notes,
    sourceRef: r.source_ref,
    createdAt: r.created_at,
    correctionId: r.correction_id,
    supersedesEventId: r.supersedes_event_id,
  };
}

/** Effective events with started_at ≥ `fromIso` for the given drivers (paged past max_rows). */
async function loadWindowEvents(driverIds: string[], fromIso: string): Promise<EventRow[]> {
  if (driverIds.length === 0) return [];
  const supabase = await createClient();
  const out: EventRow[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await supabase
      .from("v_duty_events_effective")
      .select(EVENT_COLUMNS)
      .in("driver_id", driverIds)
      .gte("started_at", fromIso)
      .order("started_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + PAGE - 1);
    if (error) throw new Error(`duty events: ${error.message}`);
    out.push(...(data as EventRow[]));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

/** The last effective event before the window (sets the status at the window start). */
async function loadPriorEvent(driverId: string, beforeIso: string): Promise<EventRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("v_duty_events_effective")
    .select(EVENT_COLUMNS)
    .eq("driver_id", driverId)
    .lt("started_at", beforeIso)
    .order("started_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`prior duty event: ${error.message}`);
  return (data as EventRow | null) ?? null;
}

async function loadEventsByDriver(
  driverIds: string[],
  now: number,
  config: HosRulesetConfig,
): Promise<Map<string, EventRow[]>> {
  const fromIso = new Date(hosInputWindowStart(now, config)).toISOString();
  const [rows, priors] = await Promise.all([
    loadWindowEvents(driverIds, fromIso),
    Promise.all(driverIds.map((id) => loadPriorEvent(id, fromIso))),
  ]);
  const map = new Map<string, EventRow[]>(driverIds.map((id) => [id, []]));
  driverIds.forEach((id, i) => {
    const prior = priors[i];
    if (prior) map.get(id)!.push(prior);
  });
  for (const r of rows) map.get(r.driver_id)?.push(r);
  return map;
}

function engineEvents(rows: readonly EventRow[]): DutyEventInput[] {
  return dutyEventsFromRows(
    rows.map((r) => ({
      id: r.id,
      status: r.status,
      started_at: r.started_at,
      special_category: r.special_category,
      adverse_driving: r.adverse_driving,
    })),
  );
}

// ---------------------------------------------------------------------------
// Board
// ---------------------------------------------------------------------------
export const ALERT_LEVELS = ["violation", "out_of_hours", "warning", "ok"] as const satisfies readonly HosAlertLevel[];
const ALERT_RANK: Record<HosAlertLevel, number> = { violation: 0, out_of_hours: 1, warning: 2, ok: 3 };
/** Board-only filter value: drivers without any effective duty event. */
export const BOARD_ALERT_FILTERS = [...ALERT_LEVELS, "no_data"] as const;

const BOARD_SORT = ["name", "alert", "status", "drive", "shift", "break", "cycle", "last_event"] as const;
export type HosBoardSortId = (typeof BOARD_SORT)[number];

export type HosBoardParams = {
  q: string;
  page: number;
  pageSize: number;
  sort: SortState;
  scope: "all" | "mine";
  alert: string[];
  canDrive: string[];
};

type RawSearchParams = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function parseHosBoardParams(raw: RawSearchParams, role: StaffSession["role"]): HosBoardParams {
  const base = parseTableParams(raw, {
    sortable: BOARD_SORT,
    defaultSort: { id: "alert", desc: false },
    filters: { alert: BOARD_ALERT_FILTERS, can_drive: ["yes", "no"] as const },
  });
  return {
    q: base.q,
    page: base.page,
    pageSize: base.pageSize,
    sort: base.sort ?? { id: "alert", desc: false },
    scope: role === "dispatcher" && first(raw.scope) !== "all" ? "mine" : "all",
    alert: base.filters.alert,
    canDrive: base.filters.can_drive,
  };
}

export type HosBoard = {
  rows: HosBoardRow[];
  total: number;
  /** Counts over the scoped fleet before alert/can-drive/search filters. */
  summary: Record<HosAlertLevel | "no_data" | "can_drive" | "drivers", number>;
  asOf: string;
  config: HosRulesetConfig;
  homeTerminalTimezone: string;
};

type BoardDriver = {
  id: string;
  full_name: string;
  driver_code: string;
  timezone: string | null;
  dispatcher_id: string | null;
  dispatcher_name: string | null;
  employment_status: string;
};

export async function getHosBoard(params: HosBoardParams): Promise<HosBoard> {
  const staff = await requireStaff();
  const settings = await getHosSettings();
  const supabase = await createClient();
  let query = supabase
    .from("v_drivers_list")
    .select("id, full_name, driver_code, timezone, dispatcher_id, dispatcher_name, employment_status")
    // The board is "every active driver": on-leave / inactive / terminated drivers are not counted.
    .eq("employment_status", "active")
    .order("full_name");
  if (params.scope === "mine") query = query.eq("dispatcher_id", staff.userId);
  const { data, error } = await query;
  if (error) throw new Error(`drivers: ${error.message}`);
  const drivers = (data ?? []) as BoardDriver[];

  const now = Date.now();
  const events = await loadEventsByDriver(
    drivers.map((d) => d.id),
    now,
    settings.config,
  );

  const all: HosBoardRow[] = drivers.map((d) => {
    const rows = events.get(d.id) ?? [];
    const tz = driverTimezone(d.timezone, settings.homeTerminalTimezone);
    const r = computeHosForWindow({ events: engineEvents(rows), now, timezone: tz, config: settings.config }, rows);
    const last = rows.length ? rows.reduce((a, b) => (b.started_at > a.started_at ? b : a)) : null;
    return {
      driverId: d.id,
      fullName: d.full_name,
      driverCode: d.driver_code,
      timezone: tz,
      dispatcherName: d.dispatcher_name,
      employmentStatus: d.employment_status,
      hasData: r.currentStatus !== null,
      lastEvent: last?.status ? { status: last.status, startedAt: last.started_at, origin: last.origin } : null,
      result: {
        currentStatus: r.currentStatus,
        currentStatusSince: r.currentStatusSince,
        currentSpecialCategory: r.currentSpecialCategory,
        canDrive: r.canDrive,
        limitingFactor: r.limitingFactor,
        alertLevel: r.alertLevel,
        clocks: r.clocks,
        timestamps: r.timestamps,
        blockers: r.blockers,
        nextReset: r.nextReset,
        inputHash: r.inputHash,
        asOf: r.asOf,
        limits: {
          driveMin: r.shift.driveLimitMin,
          windowMin: r.shift.windowLimitMin,
          breakAfterDrivingMin: BREAK_AFTER_DRIVING_MIN,
          cycleMin: r.cycle.limitMin,
        },
        violationCount: r.violations.length,
        dataIssueCount: r.dataQuality.filter((i) => i.severity !== "info").length,
        headline: r.explain.headline,
      },
    };
  });

  const summary: HosBoard["summary"] = {
    drivers: all.length,
    ok: 0,
    warning: 0,
    out_of_hours: 0,
    violation: 0,
    no_data: 0,
    can_drive: 0,
  };
  for (const row of all) {
    if (!row.hasData) summary.no_data++;
    else {
      summary[row.result.alertLevel]++;
      if (row.result.canDrive) summary.can_drive++;
    }
  }

  const q = params.q.trim().toLowerCase();
  const filtered = all.filter((row) => {
    if (q && !row.fullName.toLowerCase().includes(q) && !row.driverCode.toLowerCase().includes(q)) return false;
    if (params.alert.length) {
      const key = row.hasData ? row.result.alertLevel : "no_data";
      if (!params.alert.includes(key)) return false;
    }
    if (params.canDrive.length) {
      const key = row.hasData && row.result.canDrive ? "yes" : "no";
      if (!params.canDrive.includes(key)) return false;
    }
    return true;
  });

  const dir = params.sort.desc ? -1 : 1;
  const byName = (a: HosBoardRow, b: HosBoardRow) => a.fullName.localeCompare(b.fullName);
  // Drivers without data always sort last for numeric columns.
  const num = (pick: (r: HosBoardRow) => number) => (a: HosBoardRow, b: HosBoardRow) => {
    if (a.hasData !== b.hasData) return a.hasData ? -1 : 1;
    return dir * (pick(a) - pick(b)) || byName(a, b);
  };
  const comparators: Record<HosBoardSortId, (a: HosBoardRow, b: HosBoardRow) => number> = {
    name: (a, b) => dir * byName(a, b),
    alert: (a, b) => {
      const ra = a.hasData ? ALERT_RANK[a.result.alertLevel] : 4;
      const rb = b.hasData ? ALERT_RANK[b.result.alertLevel] : 4;
      return dir * (ra - rb) || a.result.clocks.availableBeforeBreakMin - b.result.clocks.availableBeforeBreakMin || byName(a, b);
    },
    status: (a, b) => dir * (a.result.currentStatus ?? "~").localeCompare(b.result.currentStatus ?? "~") || byName(a, b),
    drive: num((r) => r.result.clocks.driveRemainingMin),
    shift: num((r) => r.result.clocks.shiftRemainingMin),
    break: num((r) => r.result.clocks.breakRemainingMin),
    cycle: num((r) => r.result.clocks.cycleRemainingMin),
    last_event: (a, b) =>
      dir * (a.lastEvent?.startedAt ?? "").localeCompare(b.lastEvent?.startedAt ?? "") || byName(a, b),
  };
  const sortId = (BOARD_SORT as readonly string[]).includes(params.sort.id) ? (params.sort.id as HosBoardSortId) : "alert";
  filtered.sort(comparators[sortId]);

  const start = (params.page - 1) * params.pageSize;
  return {
    rows: filtered.slice(start, start + params.pageSize),
    total: filtered.length,
    summary,
    asOf: new Date(now).toISOString(),
    config: settings.config,
    homeTerminalTimezone: settings.homeTerminalTimezone,
  };
}

// ---------------------------------------------------------------------------
// One driver (detail page, cycle calculator, driver HOS tab, what-if)
// ---------------------------------------------------------------------------
/** Raw engine input for one driver (also used by the read-only what-if action). */
export type DriverHosInput = {
  driver: HosDriver;
  now: number;
  settings: HosSettings;
  rows: EventRow[];
  events: DutyEventInput[];
};

export const loadDriverHosInput = cache(async (driverId: string): Promise<DriverHosInput | null> => {
  await requireStaff();
  if (!uuidSchema.safeParse(driverId).success) return null;
  const settings = await getHosSettings();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("v_drivers_list")
    .select("id, full_name, driver_code, timezone, dispatcher_id, dispatcher_name, employment_status")
    .eq("id", driverId)
    .maybeSingle();
  if (error) throw new Error(`driver: ${error.message}`);
  if (!data) return null;
  const d = data as BoardDriver;
  const tz = driverTimezone(d.timezone, settings.homeTerminalTimezone);
  const now = Date.now();
  const rows = (await loadEventsByDriver([d.id], now, settings.config)).get(d.id) ?? [];
  return {
    driver: {
      id: d.id,
      fullName: d.full_name,
      driverCode: d.driver_code,
      timezone: tz,
      timezoneFallback: tz !== d.timezone,
      dispatcherId: d.dispatcher_id,
      dispatcherName: d.dispatcher_name,
      employmentStatus: d.employment_status,
    },
    now,
    settings,
    rows,
    events: engineEvents(rows),
  };
});

export const getDriverHos = cache(async (driverId: string): Promise<DriverHos | null> => {
  const input = await loadDriverHosInput(driverId);
  if (!input) return null;
  const { driver, now, settings, rows, events } = input;
  const result = computeHosForWindow({ events, now, timezone: driver.timezone, config: settings.config }, rows);
  return {
    driver,
    now,
    config: settings.config,
    homeTerminalTimezone: settings.homeTerminalTimezone,
    result,
    events: rows.map(mapEvent).filter((e): e is HosEvent => e !== null),
    days: timelineDays(result, driver.timezone, settings.config.dayStartLocalTime, 8),
  };
});

/**
 * The carrier days for the timeline: the engine's recap rows (authoritative
 * boundaries, DST-aware), extended backwards when the cycle window is shorter
 * than `count` (60/7 → 7 rows) using the same local day-start time.
 */
export function timelineDays(result: HosResult, timeZone: string, dayStart: string, count: number): TimelineDayRef[] {
  const days: TimelineDayRef[] = result.cycle.recap.map((r) => ({
    date: r.date,
    startsAt: Date.parse(r.startsAt),
    endsAt: Date.parse(r.endsAt),
  }));
  const [hh, mm] = dayStart.split(":").map(Number);
  while (days.length > 0 && days.length < count) {
    const firstDay = days[0]!;
    const [y, m, d] = firstDay.date.split("-").map(Number);
    const prev = new TZDate(y!, m! - 1, d! - 1, hh ?? 0, mm ?? 0, timeZone);
    const date = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}-${String(prev.getDate()).padStart(2, "0")}`;
    days.unshift({ date, startsAt: prev.getTime(), endsAt: firstDay.startsAt });
  }
  return days.slice(-count);
}

// ---------------------------------------------------------------------------
// Driver picker (cycle calculator)
// ---------------------------------------------------------------------------
export const listHosDriverOptions = cache(async (): Promise<HosDriverOption[]> => {
  const staff = await requireStaff();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("v_drivers_list")
    .select("id, full_name, driver_code, dispatcher_id")
    .neq("employment_status", "terminated")
    .order("full_name");
  if (error) throw new Error(`drivers: ${error.message}`);
  return (data ?? []).map((d) => ({
    id: d.id,
    fullName: d.full_name,
    driverCode: d.driver_code,
    mine: d.dispatcher_id === staff.userId,
  }));
});
