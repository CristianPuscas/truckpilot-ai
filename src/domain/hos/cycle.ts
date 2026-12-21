/**
 * Step 5 (ARCHITECTURE_PLAN §5.3): rolling 60/7 or 70/8 cycle by carrier 24-hour
 * periods in the home-terminal timezone (§395.3(b)), with the 34-hour restart
 * (§395.3(c)). Daily recap rows are ACTUAL; see projection.ts for PROJECTED rows.
 */
import { CYCLE_RULES, MS_PER_MIN } from "./constants";
import { lastRestartEndAt, timeIn, type Timeline } from "./rest-periods";
import { addDays, ceilMin, floorMin, toIso, type DayCalendar } from "./time";
import type { DailyRecapRow, HosCycleRule } from "./types";

export interface CycleContext {
  tl: Timeline;
  cal: DayCalendar;
  rule: HosCycleRule;
  limitMs: number;
  windowDays: number;
}

export function cycleContext(tl: Timeline, cal: DayCalendar, rule: HosCycleRule): CycleContext {
  const def = CYCLE_RULES[rule];
  return { tl, cal, rule, limitMs: def.limitMin * MS_PER_MIN, windowDays: def.windowDays };
}

/** Start of the rolling window that contains instant `t`. */
export function windowStartAt(ctx: CycleContext, t: number): number {
  return ctx.cal.dayStart(addDays(ctx.cal.dayOf(t), -(ctx.windowDays - 1)));
}

/** On-duty ms counted toward the cycle at instant `t` (window ∩ after the last restart). */
export function cycleUsedAt(ctx: CycleContext, t: number): number {
  const restart = lastRestartEndAt(ctx.tl, t);
  const from = Math.max(windowStartAt(ctx, t), restart ?? Number.NEGATIVE_INFINITY);
  return timeIn(ctx.tl, from, t, "on_duty");
}

/** Recap rows for the window that contains `now`, oldest first. */
export function dailyRecap(ctx: CycleContext): DailyRecapRow[] {
  const { tl, cal } = ctx;
  const now = tl.now;
  const today = cal.dayOf(now);
  const restart = lastRestartEndAt(tl, now);
  const rows: DailyRecapRow[] = [];
  for (let k = ctx.windowDays - 1; k >= 0; k--) {
    const date = addDays(today, -k);
    const ds = cal.dayStart(date);
    const de = cal.dayStart(addDays(date, 1));
    const to = Math.min(de, now);
    const ms = { driving: 0, on_duty_not_driving: 0, off_duty: 0, sleeper_berth: 0, pc: 0, ym: 0 };
    for (const seg of tl.segments) {
      if (seg.end <= ds) continue;
      if (seg.start >= to) break;
      const d = Math.min(seg.end, to) - Math.max(seg.start, ds);
      ms[seg.status] += d;
      if (seg.special === "personal_conveyance") ms.pc += d;
      if (seg.special === "yard_move") ms.ym += d;
    }
    const onDutyMs = ms.driving + ms.on_duty_not_driving;
    const counted = restart === null ? onDutyMs : timeIn(tl, Math.max(ds, restart), to, "on_duty");
    const first = tl.firstStart;
    const coverage: DailyRecapRow["coverage"] =
      first === null || first >= to ? "none" : first > ds ? "partial" : "full";
    rows.push({
      kind: "actual",
      date,
      startsAt: toIso(ds),
      endsAt: toIso(de),
      dayLengthMin: Math.round((de - ds) / MS_PER_MIN),
      driveMin: ceilMin(ms.driving),
      onDutyNotDrivingMin: ceilMin(ms.on_duty_not_driving),
      offDutyMin: floorMin(ms.off_duty),
      sleeperMin: floorMin(ms.sleeper_berth),
      personalConveyanceMin: floorMin(ms.pc),
      yardMoveMin: ceilMin(ms.ym),
      onDutyTotalMin: ceilMin(onDutyMs),
      countedOnDutyMin: ceilMin(counted),
      coverage,
      isToday: k === 0,
      isBeforeRestart: restart !== null && de <= restart,
    });
  }
  return rows;
}

/**
 * When the cycle is exhausted if the driver stays on duty continuously from `now`,
 * including hours regained at each day start. Returns `now` when already exhausted.
 */
export function cycleExhaustedAt(ctx: CycleContext): number {
  const { tl, cal } = ctx;
  const now = tl.now;
  const restart = lastRestartEndAt(tl, now) ?? Number.NEGATIVE_INFINITY;
  let a = now;
  // Continuous on duty exhausts 60 h / 70 h well within windowDays + 1 periods.
  for (let guard = 0; guard < ctx.windowDays + 2; guard++) {
    const day = cal.dayOf(a);
    const b = cal.dayStart(addDays(day, 1));
    const ws = cal.dayStart(addDays(day, -(ctx.windowDays - 1)));
    const from = Math.max(ws, restart);
    const usedA = timeIn(tl, from, now, "on_duty") + (a - Math.max(now, from));
    if (usedA >= ctx.limitMs) return a;
    if (usedA + (b - a) >= ctx.limitMs) return a + (ctx.limitMs - usedA);
    a = b;
  }
  /* v8 ignore next */
  return a;
}
