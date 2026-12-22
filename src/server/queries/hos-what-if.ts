/**
 * Read-only "What-if" for the cycle calculator (ARCHITECTURE_PLAN §7 PHASE 3,
 * HOS_ENGINE.md §7): clone the driver's effective events, add a hypothetical
 * block, and run `computeHos` again. Pure: no I/O, no clock reads — the caller
 * passes the loaded events and `now`. Nothing here is persisted.
 */
import { TZDate } from "@date-fns/tz";

import type { TimelineDayRef, WhatIfResult, WhatIfSide, WhatIfTimelineEvent } from "@/components/hos/types";
import { computeHos, type DutyEventInput, type HosInput, type HosResult, type HosRulesetConfig } from "@/domain/hos";
import { annotateHosResult, historyCoverageStart, hosInputWindowStart } from "@/server/services/hos-window";

const MS_PER_MIN = 60_000;
const MS_PER_DAY = 86_400_000;
/** How far back / ahead a hypothetical block may start (the engine window is 8 days). */
export const WHAT_IF_PAST_DAYS = 7;
export const WHAT_IF_FUTURE_DAYS = 8;

export type WhatIfBlock = {
  /** YYYY-MM-DD in the driver's timezone. */
  date: string;
  /** HH:mm in the driver's timezone. */
  startTime: string;
  hours: number;
  status: "on_duty_not_driving" | "driving";
};

export type WhatIfContext = {
  events: readonly DutyEventInput[];
  now: number;
  timezone: string;
  config: HosRulesetConfig;
};

/** Local wall time in `timeZone` → epoch ms. */
export function localToEpoch(date: string, time: string, timeZone: string): number {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  return new TZDate(y!, m! - 1, d!, hh!, mm!, timeZone).getTime();
}

const isOnDuty = (s: DutyEventInput["status"]) => s === "driving" || s === "on_duty_not_driving";

function statusAt(events: readonly DutyEventInput[], t: number): DutyEventInput | null {
  let found: DutyEventInput | null = null;
  for (const e of events) {
    if (e.startedAt > t) continue;
    if (!found || e.startedAt > found.startedAt || (e.startedAt === found.startedAt && e.id > found.id)) found = e;
  }
  return found;
}

export type WhatIfEvents = {
  start: number;
  end: number;
  evalAt: number;
  baseline: DutyEventInput[];
  projected: DutyEventInput[];
  assumptions: string[];
};

/**
 * Builds the baseline and the hypothetical event lists.
 * - The block replaces whatever the real log has in [start, end).
 * - At `end` the log returns to the real status in effect then; after `now`
 *   (unknown future) it assumes OFF duty.
 * - A block in the future assumes the driver goes OFF duty at `now` when they
 *   are on duty now (the same assumption the engine's projection makes); the
 *   baseline gets the same assumption so the comparison isolates the block.
 * - Both are evaluated at max(now, end).
 */
export function buildWhatIfEvents(ctx: WhatIfContext, block: WhatIfBlock): WhatIfEvents {
  const start = localToEpoch(block.date, block.startTime, ctx.timezone);
  const end = start + Math.round(block.hours * 60) * MS_PER_MIN;
  const evalAt = Math.max(ctx.now, end);
  const assumptions: string[] = [];
  const real = ctx.events.filter((e) => e.startedAt <= ctx.now);

  const baseline = real.slice();
  const current = statusAt(real, ctx.now);
  if (evalAt > ctx.now && current && isOnDuty(current.status)) {
    baseline.push({ id: "whatif-off-now", status: "off_duty", startedAt: ctx.now });
    assumptions.push("The driver goes off duty now (they are on duty at the time of the calculation).");
  } else if (evalAt > ctx.now) {
    assumptions.push("The driver's current rest continues until the hypothetical block.");
  }

  const projected = baseline.filter((e) => !(e.startedAt >= start && e.startedAt < end));
  projected.push({ id: "whatif-start", status: block.status, startedAt: start });
  if (end <= ctx.now) {
    const back = statusAt(baseline, end);
    projected.push({
      id: "whatif-end",
      status: back?.status ?? "off_duty",
      startedAt: end,
      specialCategory: back?.specialCategory,
      adverseDriving: back?.adverseDriving,
    });
    assumptions.push("After the block the log returns to the status actually recorded at that time.");
  } else {
    projected.push({ id: "whatif-end", status: "off_duty", startedAt: end });
    assumptions.push("After the block the driver is off duty; no other on-duty time is added.");
  }
  if (start < ctx.now && real.some((e) => e.startedAt >= start && e.startedAt < end)) {
    assumptions.push("Recorded events inside the block are replaced by the hypothetical status (only in this projection).");
  }
  assumptions.push(
    `Results are evaluated at the end of the block or now, whichever is later. Nothing is saved; recorded duty events are unchanged.`,
  );
  return { start, end, evalAt, baseline, projected, assumptions };
}

function side(r: HosResult): WhatIfSide {
  return {
    evaluatedAt: r.asOf,
    canDrive: r.canDrive,
    alertLevel: r.alertLevel,
    clocks: r.clocks,
    cycleUsedMin: r.cycle.usedMin,
    cycleLimitMin: r.cycle.limitMin,
    earliestDriveAt: r.timestamps.earliestDriveAt,
    headline: r.explain.headline,
    projection: r.cycle.projection,
    violations: r.violations,
  };
}

const toTimeline = (events: readonly DutyEventInput[]): WhatIfTimelineEvent[] =>
  events.map((e) => ({
    id: e.id,
    status: e.status,
    startedAt: e.startedAt,
    specialCategory: e.specialCategory,
    origin: e.id.startsWith("whatif-") ? "what-if" : null,
  }));

export type WhatIfBounds = { earliest: number; latest: number };

export function whatIfBounds(now: number): WhatIfBounds {
  return { earliest: now - WHAT_IF_PAST_DAYS * MS_PER_DAY, latest: now + WHAT_IF_FUTURE_DAYS * MS_PER_DAY };
}

/** Runs both engine calls. `days` builds the timeline days from a result (shared with the page). */
export function runWhatIf(
  ctx: WhatIfContext,
  block: WhatIfBlock,
  days: (r: HosResult) => TimelineDayRef[],
): WhatIfResult {
  const built = buildWhatIfEvents(ctx, block);
  // Same coverage rule as the HOS pages: the loaded window starts at hosInputWindowStart(now).
  const coverageStartMs = historyCoverageStart(
    ctx.events.map((e) => ({ started_at: new Date(e.startedAt).toISOString() })),
    hosInputWindowStart(ctx.now, ctx.config),
  );
  const run = (events: HosInput["events"]) =>
    annotateHosResult(computeHos({ events, now: built.evalAt, timezone: ctx.timezone, config: ctx.config }), {
      nowMs: built.evalAt,
      coverageStartMs,
      config: ctx.config,
    });
  const base = run(built.baseline);
  const proj = run(built.projected);
  const key = (v: HosResult["violations"][number]) => `${v.rule}|${v.startedAt}|${v.overByMin}`;
  const baseKeys = new Set(base.violations.map(key));
  const timelineDays = days(proj);
  const blockDay = timelineDays.find((d) => d.startsAt <= built.start && built.start < d.endsAt);
  return {
    timezone: ctx.timezone,
    block: {
      startsAt: new Date(built.start).toISOString(),
      endsAt: new Date(built.end).toISOString(),
      status: block.status,
      hours: block.hours,
    },
    assumptions: built.assumptions,
    baseline: side(base),
    projected: side(proj),
    newViolations: proj.violations.filter((v) => !baseKeys.has(key(v))),
    timeline: {
      events: toTimeline(built.projected),
      baseEvents: toTimeline(built.baseline),
      days: timelineDays,
      initialDate: blockDay?.date ?? timelineDays.at(-1)?.date ?? block.date,
      now: built.evalAt,
    },
  };
}
