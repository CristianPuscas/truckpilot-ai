/**
 * PROJECTED cycle availability (ARCHITECTURE_PLAN §5.3 step 5): one row per
 * upcoming day start, assuming no further on-duty time after `now`. Hours return
 * as whole days leave the rolling window; a 34-hour restart completed by the day
 * start (if the driver stays off duty) is reported separately.
 */
import { MS_PER_MIN } from "./constants";
import type { CycleContext } from "./cycle";
import { lastRestartEndAt, timeIn } from "./rest-periods";
import { addDays, ceilMin, floorMin, toIso } from "./time";
import type { CycleProjectionRow } from "./types";

export function cycleProjection(
  ctx: CycleContext,
  options: { restartEnabled: boolean; restStart: number },
): CycleProjectionRow[] {
  const { tl, cal } = ctx;
  const now = tl.now;
  const today = cal.dayOf(now);
  const restart = lastRestartEndAt(tl, now) ?? Number.NEGATIVE_INFINITY;
  const restartAt = options.restStart + tl.limits.restartMin * MS_PER_MIN;
  const rows: CycleProjectionRow[] = [];
  for (let k = 1; k <= ctx.windowDays; k++) {
    const date = addDays(today, k);
    const dayStartMs = cal.dayStart(date);
    const ws = cal.dayStart(addDays(date, -(ctx.windowDays - 1)));
    const leavingStart = cal.dayStart(addDays(date, -ctx.windowDays));
    const usedMs = timeIn(tl, Math.max(ws, restart), now, "on_duty");
    const regainedMs = timeIn(tl, Math.max(leavingStart, restart), Math.min(ws, now), "on_duty");
    const available = Math.max(0, ctx.limitMs - ceilMin(usedMs) * MS_PER_MIN);
    const restartDone = options.restartEnabled && restartAt <= dayStartMs;
    rows.push({
      kind: "projected",
      assumes: "no_further_on_duty",
      date,
      dayStartsAt: toIso(dayStartMs),
      hoursRegainedAtDayStartMin: ceilMin(regainedMs),
      availableAtDayStartMin: floorMin(available),
      availableWithRestartMin: restartDone ? floorMin(ctx.limitMs) : floorMin(available),
      restartCompleteByDayStart: restartDone,
    });
  }
  return rows;
}

/** First projected day start at which cycle time is available again (roll-off or restart). */
export function firstCycleAvailableAt(rows: CycleProjectionRow[]): number | null {
  const row = rows.find((r) => r.availableAtDayStartMin > 0);
  return row ? Date.parse(row.dayStartsAt) : null;
}
