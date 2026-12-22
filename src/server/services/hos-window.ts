/**
 * HOS input window and service-level annotations shared by the service
 * (`./hos-core.ts`, writes) and the read paths (`src/server/queries/hos.ts`,
 * board / driver page / cycle calculator / what-if). Pure: no I/O, no clock.
 *
 * docs/HOS_ENGINE.md §7 "Service notes" documents the rules implemented here:
 *
 * 1. Input window. Violations are reported for driving that ended in the last
 *    8 days (VIOLATION_LOOKBACK_MIN); the cycle check for driving at an instant
 *    needs the whole cycle window (7/8 carrier days) before it. So the services
 *    load `reporting days + cycle days + 1` days of effective events (17 days
 *    for 70/8, 16 for 60/7) plus the last event before that window.
 * 2. History coverage. When older events were cut off (there is an event
 *    before the window), hours before the earliest loaded event are unknown
 *    and the engine counts them as zero. A cycle violation whose cycle window
 *    reaches before that point is undercounted and would drift as `now`
 *    advances: it is not reported (removed from `violations`) and an
 *    `insufficient_history` data-quality issue says so.
 * 3. Open trailing segment. The latest event is assumed to continue until
 *    `now`. A trailing driving / on-duty segment longer than
 *    TRAILING_SEGMENT_PLAUSIBLE_MIN is flagged `log_possibly_incomplete`
 *    (e.g. a log being back-filled event by event); the service does not
 *    record violations that depend on it (see hos-core `classifyViolations`).
 */
import {
  computeHos,
  explainHos,
  CYCLE_RULES,
  US_PROPERTY_LIMITS,
  VIOLATION_LOOKBACK_MIN,
  type DataQualityIssue,
  type HosInput,
  type HosResult,
  type HosRulesetConfig,
  type HosViolation,
} from "@/domain/hos";

const MIN_MS = 60_000;
const DAY_MS = 86_400_000;

/** Days of driving the engine reports violations for (8). */
export const HOS_REPORTING_DAYS = VIOLATION_LOOKBACK_MIN / 1440;

/** A trailing D/ON segment longer than the 14-hour window is not a plausible live log. */
export const TRAILING_SEGMENT_PLAUSIBLE_MIN = US_PROPERTY_LIMITS.windowMin;

/** One carrier day can be 25 h long (DST fall-back): slack when bounding a cycle window. */
const CYCLE_WINDOW_SLACK_MS = 60 * MIN_MS;

const CYCLE_VIOLATIONS = new Set<HosViolation["rule"]>(["CYCLE_60_7", "CYCLE_70_8"]);

function cycleDays(config: Pick<HosRulesetConfig, "cycle">): number {
  return (CYCLE_RULES[config.cycle] ?? CYCLE_RULES.us_70_8).windowDays;
}

/** Days of effective events to load before `now`: reporting window + cycle window + 1 day. */
export function hosInputWindowDays(config: Pick<HosRulesetConfig, "cycle">): number {
  return HOS_REPORTING_DAYS + cycleDays(config) + 1;
}

/** Start of the input window (epoch ms). The last event before it is loaded too. */
export function hosInputWindowStart(nowMs: number, config: Pick<HosRulesetConfig, "cycle">): number {
  return nowMs - hosInputWindowDays(config) * DAY_MS;
}

/**
 * Where the loaded history becomes complete: the start of the earliest loaded
 * event when events before the window were cut off (`rows[0]` is then the
 * prior event), otherwise null (the driver's whole log was loaded).
 */
export function historyCoverageStart(
  rows: readonly { started_at: string }[],
  windowStartMs: number,
): number | null {
  let first = Number.POSITIVE_INFINITY;
  for (const r of rows) first = Math.min(first, Date.parse(r.started_at));
  return Number.isFinite(first) && first < windowStartMs ? first : null;
}

/** True when the cycle window of driving at `startedAtMs` lies inside the loaded history. */
export function cycleWindowCovered(
  startedAtMs: number,
  coverageStartMs: number | null,
  config: Pick<HosRulesetConfig, "cycle">,
  lastRestartEndedAtMs: number | null,
): boolean {
  if (coverageStartMs === null) return true;
  // A 34-hour restart found in the loaded data before the violation zeroes everything earlier.
  if (lastRestartEndedAtMs !== null && lastRestartEndedAtMs >= coverageStartMs && lastRestartEndedAtMs <= startedAtMs) {
    return true;
  }
  return startedAtMs - cycleDays(config) * DAY_MS - CYCLE_WINDOW_SLACK_MS >= coverageStartMs;
}

/** Minutes the open trailing segment has run when it is driving / on duty, else null. */
export function trailingWorkSegmentMin(result: Pick<HosResult, "currentStatus" | "currentStatusSince">, nowMs: number): number | null {
  if (result.currentStatus !== "driving" && result.currentStatus !== "on_duty_not_driving") return null;
  if (!result.currentStatusSince) return null;
  return Math.max(0, Math.floor((nowMs - Date.parse(result.currentStatusSince)) / MIN_MS));
}

export function trailingSegmentImplausible(result: Pick<HosResult, "currentStatus" | "currentStatusSince">, nowMs: number): boolean {
  const min = trailingWorkSegmentMin(result, nowMs);
  return min !== null && min > TRAILING_SEGMENT_PLAUSIBLE_MIN;
}

function hm(min: number): string {
  return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, "0")}m`;
}

/**
 * Applies rules 2 and 3 to an engine result. Never changes hour arithmetic:
 * it only withholds undercounted cycle violations and adds data-quality issues.
 */
export function annotateHosResult(
  result: HosResult,
  opts: { nowMs: number; coverageStartMs: number | null; config: Pick<HosRulesetConfig, "cycle"> },
): HosResult {
  const restartEnd = result.cycle.lastRestartEndedAt ? Date.parse(result.cycle.lastRestartEndedAt) : null;
  const kept: HosViolation[] = [];
  const dropped: HosViolation[] = [];
  for (const v of result.violations) {
    const covered =
      !CYCLE_VIOLATIONS.has(v.rule) ||
      cycleWindowCovered(Date.parse(v.startedAt), opts.coverageStartMs, opts.config, restartEnd);
    (covered ? kept : dropped).push(v);
  }
  const extra: DataQualityIssue[] = [];
  if (dropped.length) {
    extra.push({
      code: "insufficient_history",
      severity: "warning",
      message: `The cycle check for driving that started ${dropped
        .map((v) => v.startedAt)
        .join(", ")} needs history before the loaded window (from ${new Date(opts.coverageStartMs as number).toISOString()}); it is not reported here.`,
      eventIds: [...new Set(dropped.flatMap((v) => v.eventIds))],
    });
  }
  const trailing = trailingWorkSegmentMin(result, opts.nowMs);
  if (trailing !== null && trailing > TRAILING_SEGMENT_PLAUSIBLE_MIN) {
    extra.push({
      code: "log_possibly_incomplete",
      severity: "warning",
      message: `The latest status (${result.currentStatus === "driving" ? "driving" : "on duty"}) has had no later event for ${hm(
        trailing,
      )}. The log may be incomplete; violations that depend on this open segment are shown but not recorded until the log is completed.`,
      eventIds: [],
    });
  }
  if (!dropped.length && !extra.length) return result;

  let alertLevel = result.alertLevel;
  if (dropped.length && alertLevel === "violation" && kept.length === 0) {
    alertLevel = !result.canDrive ? "out_of_hours" : result.warnings.some((w) => w.kind === "threshold") ? "warning" : "ok";
  }
  // The explanation is regenerated from the annotated result so its headline and reasons agree.
  const { explain: _explain, ...rest } = { ...result, violations: kept, alertLevel, dataQuality: [...result.dataQuality, ...extra] };
  void _explain;
  return { ...rest, explain: explainHos(rest) };
}

/** computeHos + annotateHosResult for rows loaded with `hosInputWindowStart`. */
export function computeHosForWindow(
  input: HosInput,
  rows: readonly { started_at: string }[],
): HosResult {
  const windowStart = hosInputWindowStart(input.now, input.config);
  return annotateHosResult(computeHos(input), {
    nowMs: input.now,
    coverageStartMs: historyCoverageStart(rows, windowStart),
    config: input.config,
  });
}
