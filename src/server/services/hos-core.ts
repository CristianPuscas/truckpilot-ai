/**
 * HOS service core (ARCHITECTURE_PLAN §7 PHASE 3, docs/HOS_ENGINE.md §7).
 *
 * Client-injected so it can be tested with a mocked Supabase client; the
 * production wrapper (`./hos.ts`) passes the service-role client. CALLERS MUST
 * AUTHORIZE FIRST: the service-role client bypasses RLS.
 *
 * - Reads effective events only (`v_duty_events_effective`) for the shared input
 *   window (`./hos-window.ts`: reporting days + cycle days + 1, i.e. 17 days for
 *   70/8) plus the last event before that window.
 * - Never re-implements hour arithmetic: every number comes from `computeHos`.
 * - Writes `hos_calculations` snapshots (dedupe by input_hash + ruleset), reconciles
 *   `violations` rows with source = 'hos_engine' (never touches other sources), and
 *   fans out deduped `hos_warning` / `hos_violation` notifications.
 * - Records (and notifies) a violation only once the driver's log has settled and
 *   the violation does not rest on an implausible open trailing segment
 *   (`classifyViolations`, docs/HOS_ENGINE.md §7 "Recording rule").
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

import {
  annotateHosResult,
  cycleWindowCovered,
  historyCoverageStart,
  hosInputWindowDays,
  hosInputWindowStart,
  trailingSegmentImplausible,
} from "./hos-window";

export type HosDb = SupabaseClient<Database>;

/** A snapshot with the same input hash and an `as_of` this recent is reused, not rewritten. */
export const SNAPSHOT_REUSE_MS = 60_000;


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
  /** Earliest instant with complete history when older events were cut off (else null). */
  coverageStartMs: number | null;
  /** Newest duty_status_events.created_at for the driver (manual / ELD import), or null. */
  logChangedAtMs: number | null;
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
  const [driverRes, settingsRes, changedRes] = await Promise.all([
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
    // Raw (append-only) table: the newest created_at of an entered or imported event is the
    // last time someone was still writing this driver's log. Approved corrections (and voids,
    // origin 'correction') are reviewed, deliberate changes: they apply at once.
    db
      .from("duty_status_events")
      .select("created_at")
      .eq("driver_id", driverId)
      .neq("origin", "correction")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (driverRes.error) fail("driver", driverRes.error);
  if (settingsRes.error) fail("company_settings", settingsRes.error);
  if (changedRes.error) fail("log changed at", changedRes.error);
  const d = driverRes.data;
  if (!d) return null;

  const config = hosConfigFromSettings(settingsRes.data);
  const windowStartMs = hosInputWindowStart(nowMs, config);
  const windowStart = new Date(windowStartMs).toISOString();
  const [windowRes, priorRes] = await Promise.all([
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
  if (windowRes.error) fail("events", windowRes.error);
  if (priorRes.error) fail("prior event", priorRes.error);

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
  const changedAt = (changedRes.data as { created_at: string } | null)?.created_at;
  return {
    driver,
    rows,
    coverageStartMs: historyCoverageStart(rows, windowStartMs),
    logChangedAtMs: changedAt ? Date.parse(changedAt) : null,
    input: {
      events: dutyEventsFromRows(rows as DutyEventRow[]),
      now: nowMs,
      timezone: driver.timezone,
      config,
    },
  };
}

/** computeHos + the shared window annotations (coverage, open trailing segment). */
export function computeBundle(bundle: Pick<HosInputBundle, "input" | "coverageStartMs">, input: HosInput = bundle.input): HosResult {
  return annotateHosResult(computeHos(input), {
    nowMs: input.now,
    coverageStartMs: bundle.coverageStartMs,
    config: input.config,
  });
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

/** Minutes after the last change to a driver's log before its violations are recorded. */
export const HOS_LOG_SETTLE_MIN = 15;
/** An ongoing violation row is rewritten only when it has grown by at least this much. */
export const ONGOING_UPDATE_STEP_MIN = 15;
/** details.resolution of an engine violation the engine no longer finds. */
export const SUPERSEDED_RESOLUTION = "superseded_by_recalc";
export const SUPERSEDED_NOTE =
  "Auto-resolved: after a recalculation (e.g. a log correction or completed log entry) the HOS engine no longer detects this violation. The row is kept for the record.";

const CYCLE_DB_RULES = new Set<string>(["hos_60_7_cycle", "hos_70_8_cycle"]);
const MIN_MS = 60_000;

export function violationKey(rule: string, at: string): string {
  return `${rule}|${Date.parse(at)}`;
}

/** Minutes as h:mm (e.g. 630 → "10:30"). */
export function formatHm(min: number): string {
  const m = Math.max(0, Math.round(min));
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}

export function violationDescription(v: HosViolation): string {
  const label = VIOLATION_RULE_LABELS[v.dbRule];
  const state = v.provisional ? " (provisional — a pending split-sleeper period could still cancel it)" : v.ongoing ? " (ongoing)" : "";
  return `${label}: ${formatHm(v.overByMin)} (h:mm) of driving past the limit${state}. ${v.cfr}. Detected by the HOS engine — an operational aid, not a legal compliance determination.`;
}

function asObject(j: Json): Record<string, Json | undefined> {
  return j && typeof j === "object" && !Array.isArray(j) ? (j as Record<string, Json | undefined>) : {};
}

// ---------------------------------------------------------------------------
// Recording rule (docs/HOS_ENGINE.md §7): what may be persisted / notified
// ---------------------------------------------------------------------------

export type ViolationHoldReason = "provisional" | "log_recently_changed" | "log_possibly_incomplete";

export type RecordingGate = {
  /** The driver's log has not changed for HOS_LOG_SETTLE_MIN minutes. */
  settled: boolean;
  /** The open trailing driving / on-duty segment is implausibly long (log_possibly_incomplete). */
  trailingImplausible: boolean;
};

export function recordingGate(result: HosResult, nowMs: number, logChangedAtMs: number | null): RecordingGate {
  return {
    settled: logChangedAtMs === null || nowMs - logChangedAtMs >= HOS_LOG_SETTLE_MIN * MIN_MS,
    trailingImplausible: trailingSegmentImplausible(result, nowMs),
  };
}

/** Why a computed violation is not recorded yet (null = record it). */
export function holdReason(v: HosViolation, gate: RecordingGate): ViolationHoldReason | null {
  if (v.provisional) return "provisional";
  if (!gate.settled) return "log_recently_changed";
  if (v.ongoing && gate.trailingImplausible) return "log_possibly_incomplete";
  return null;
}

export function classifyViolations(
  result: HosResult,
  gate: RecordingGate,
): { record: HosViolation[]; held: { violation: HosViolation; reason: ViolationHoldReason }[] } {
  const record: HosViolation[] = [];
  const held: { violation: HosViolation; reason: ViolationHoldReason }[] = [];
  for (const v of result.violations) {
    const reason = holdReason(v, gate);
    if (reason) held.push({ violation: v, reason });
    else record.push(v);
  }
  return { record, held };
}

/** True when a stored open row differs materially from the engine's current view. */
export function materialChange(row: Pick<ExistingViolation, "ended_at" | "over_by_min" | "severity" | "details">, v: HosViolation): boolean {
  const prev = asObject(row.details);
  if (row.severity !== v.severity) return true;
  if (prev.ongoing !== v.ongoing || prev.provisional !== v.provisional) return true;
  if (prev.superseded_by_recalc === true) return true;
  const endDiff = Math.abs(Date.parse(row.ended_at ?? "") - Date.parse(v.endedAt));
  const overDiff = row.over_by_min === null ? Number.POSITIVE_INFINITY : Math.abs(row.over_by_min - v.overByMin);
  if (!Number.isFinite(endDiff)) return true;
  // Ongoing: the end moves with `now`; only a step of ≥ 15 min is worth a write (and an audit row).
  if (v.ongoing) return overDiff >= ONGOING_UPDATE_STEP_MIN || endDiff >= ONGOING_UPDATE_STEP_MIN * MIN_MS;
  // Final (the driving ended): one write brings the row exactly in line.
  return endDiff !== 0 || overDiff !== 0;
}

function isAutoResolved(row: ExistingViolation): boolean {
  return row.status === "resolved" && asObject(row.details).resolution === SUPERSEDED_RESOLUTION;
}

export type ReconcileContext = {
  gate: RecordingGate;
  /** From the input bundle: cycle rows whose window is not covered are never auto-resolved. */
  coverageStartMs: number | null;
};

export type ReconcileOutcome = {
  inserted: { id: string; violation: HosViolation }[];
  updated: string[];
  /** Auto-resolved rows that the engine finds again (reopened). */
  reopened: { id: string; violation: HosViolation }[];
  /** Open rows the engine no longer finds: closed as resolved (superseded_by_recalc). */
  superseded: { id: string; rule: string; occurredAt: string }[];
  held: { violation: HosViolation; reason: ViolationHoldReason }[];
};

export async function reconcileViolations(
  db: HosDb,
  driverId: string,
  result: HosResult,
  snapshotId: string | null,
  nowMs: number,
  ctx: ReconcileContext = { gate: { settled: true, trailingImplausible: false }, coverageStartMs: null },
): Promise<ReconcileOutcome> {
  const { record, held } = classifyViolations(result, ctx.gate);
  const outcome: ReconcileOutcome = { inserted: [], updated: [], reopened: [], superseded: [], held };
  const lookbackStart = nowMs - VIOLATION_LOOKBACK_MIN * 60_000;
  const { data, error } = await db
    .from("violations")
    .select("id, rule, occurred_at, ended_at, over_by_min, severity, status, details")
    .eq("driver_id", driverId)
    .eq("source", "hos_engine")
    .gte("occurred_at", new Date(nowMs - (hosInputWindowDays({ cycle: result.cycle.rule }) + 1) * 86_400_000).toISOString());
  if (error) fail("violations", error);
  const existing = new Map<string, ExistingViolation>();
  for (const row of (data ?? []) as ExistingViolation[]) existing.set(violationKey(row.rule, row.occurred_at), row);

  const fields = (v: HosViolation) => ({
    ended_at: v.endedAt,
    over_by_min: v.overByMin,
    severity: v.severity,
    related_event_ids: v.eventIds,
    hos_calculation_id: snapshotId,
    hos_ruleset_version: result.rulesetVersion,
    description: violationDescription(v),
  });
  const detailsOf = (v: HosViolation) => ({
    engine_rule: v.rule,
    cfr: v.cfr,
    ongoing: v.ongoing,
    provisional: v.provisional,
    superseded_by_recalc: false,
    as_of: result.asOf,
  });

  // Every violation the engine finds now, recorded or held, keeps its row from being superseded.
  const seen = new Set(result.violations.map((v) => violationKey(v.dbRule, v.startedAt)));

  for (const v of record) {
    const key = violationKey(v.dbRule, v.startedAt);
    const row = existing.get(key);
    if (row) {
      if (isAutoResolved(row)) {
        const prev = asObject(row.details);
        const { error: upErr } = await db
          .from("violations")
          .update({
            ...fields(v),
            status: "open",
            resolution_note: null,
            details: { ...prev, ...detailsOf(v), resolution: null, reopened_at: result.asOf } as NonNullable<Json>,
          })
          .eq("id", row.id)
          .eq("source", "hos_engine");
        if (upErr) fail("violation reopen", upErr);
        outcome.reopened.push({ id: row.id, violation: v });
        continue;
      }
      if (row.status !== "open" && row.status !== "under_review") continue; // reviewed: leave alone
      if (!materialChange(row, v)) continue;
      const prev = asObject(row.details);
      const { error: upErr } = await db
        .from("violations")
        .update({ ...fields(v), details: { ...prev, ...detailsOf(v) } as NonNullable<Json> })
        .eq("id", row.id)
        .eq("source", "hos_engine");
      if (upErr) fail("violation update", upErr);
      outcome.updated.push(row.id);
      continue;
    }
    const { data: ins, error: insErr } = await db
      .from("violations")
      .insert({
        driver_id: driverId,
        rule: v.dbRule,
        status: "open",
        source: "hos_engine",
        occurred_at: v.startedAt,
        ...fields(v),
        details: detailsOf(v) as NonNullable<Json>,
      })
      .select("id")
      .single();
    if (insErr) {
      if (insErr.code === "23505") continue; // a concurrent run recorded it first
      fail("violation insert", insErr);
    }
    outcome.inserted.push({ id: ins.id, violation: v });
  }

  // Open engine violations inside the reporting window that the engine no longer finds
  // (e.g. after a correction): closed as resolved with a resolution reason — never deleted.
  // Only once the log has settled (a half-entered log must not close real violations),
  // and never for a cycle row whose window the loaded history does not cover.
  if (!ctx.gate.settled) return outcome;
  const restartEnd = result.cycle.lastRestartEndedAt ? Date.parse(result.cycle.lastRestartEndedAt) : null;
  for (const [key, row] of existing) {
    if (seen.has(key)) continue;
    if (row.status !== "open" && row.status !== "under_review") continue;
    const end = Date.parse(row.ended_at ?? row.occurred_at);
    if (!(end >= lookbackStart)) continue;
    if (
      CYCLE_DB_RULES.has(row.rule) &&
      !cycleWindowCovered(Date.parse(row.occurred_at), ctx.coverageStartMs, { cycle: result.cycle.rule }, restartEnd)
    ) {
      continue;
    }
    const prev = asObject(row.details);
    const { error: upErr } = await db
      .from("violations")
      .update({
        status: "resolved",
        resolution_note: SUPERSEDED_NOTE,
        details: {
          ...prev,
          superseded_by_recalc: true,
          resolution: SUPERSEDED_RESOLUTION,
          superseded_at: result.asOf,
        } as NonNullable<Json>,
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

const WARNING_CLOCK_LABELS = {
  drive: "Driving time",
  shift: "14-hour window",
  break: "Driving time until a 30-minute break",
  cycle: "Cycle hours",
} as const;

/** e.g. "Dec 18, 4:19 PM CST" in the driver's home-terminal timezone. */
export function localTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(iso));
}

export function warningText(w: HosResult["warnings"][number]): string {
  if (w.kind !== "threshold" || !w.clock || w.remainingMin === undefined) return w.message;
  const threshold = w.thresholdMin === undefined ? "" : ` (warning threshold ${formatHm(w.thresholdMin)})`;
  return `${WARNING_CLOCK_LABELS[w.clock]}: ${formatHm(w.remainingMin)} (h:mm) remaining${threshold}.`;
}

export function buildHosNotifications(
  driver: HosDriverContext,
  result: HosResult,
  outcome: ReconcileOutcome,
  recipients: { id: string; role: string }[],
  gate: RecordingGate = { settled: true, trailingImplausible: false },
): NotificationRow[] {
  const link = `/hos/${driver.id}`;
  const who = `${driver.fullName} (${driver.driverCode})`;
  const all = recipients.map((r) => r.id);
  const reviewers = recipients.filter((r) => r.role === "admin" || r.role === "safety").map((r) => r.id);
  const rows: NotificationRow[] = [];
  const push = (ids: string[], n: Omit<NotificationRow, "recipient_id">) => {
    for (const id of new Set(ids)) rows.push({ ...n, recipient_id: id });
  };

  // Recorded (or reopened) violations only: held ones are never notified.
  for (const { id, violation: v } of [...outcome.inserted, ...outcome.reopened]) {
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

  // Threshold warnings describe the live clocks: only for a settled, plausible log.
  if (result.alertLevel !== "ok" && gate.settled && !gate.trailingImplausible) {
    const shiftKey = result.shift.startedAt ?? result.timestamps.shiftStartedAt ?? "no-shift";
    for (const w of result.warnings) {
      if (w.kind !== "threshold") continue;
      const text = warningText(w);
      push(all, {
        type: "hos_warning",
        severity: (w.remainingMin ?? 1) <= 0 ? "critical" : "warning",
        title: `HOS warning — ${who}: ${text}`.slice(0, 200),
        body: `${text} Calculated by the HOS engine — an operational aid, not a legal compliance determination.`,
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
      title: `HOS violation auto-resolved — ${who}`.slice(0, 200),
      body: `After recalculation (e.g. a log correction) the engine no longer detects the ${
        VIOLATION_RULE_LABELS[s.rule as HosViolation["dbRule"]] ?? s.rule
      } violation that started ${localTime(s.occurredAt, driver.timezone)}. It was closed as resolved (superseded by recalculation) and kept for the record.`,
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
  violations: { inserted: number; updated: number; reopened: number; superseded: number; held: number };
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
  const result = computeBundle(bundle);
  const gate = recordingGate(result, opts.nowMs, bundle.logChangedAtMs);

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
      violations: { inserted: 0, updated: 0, reopened: 0, superseded: 0, held: 0 },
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

  const outcome = await reconcileViolations(db, driverId, result, snap.id, opts.nowMs, {
    gate,
    coverageStartMs: bundle.coverageStartMs,
  });

  let notifications = 0;
  if (opts.notify !== false) {
    const recipients = await loadRecipients(db, bundle.driver.dispatcherId);
    const rows = buildHosNotifications(bundle.driver, result, outcome, recipients, gate);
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
      reopened: outcome.reopened.length,
      superseded: outcome.superseded.length,
      held: outcome.held.length,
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
  const before = computeBundle(bundle);
  const proposedRows = applyCorrectionToRows(bundle.rows, c);
  const after = computeBundle(bundle, { ...bundle.input, events: dutyEventsFromRows(proposedRows as DutyEventRow[]) });
  const windowStart = hosInputWindowStart(nowMs, bundle.input.config);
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
