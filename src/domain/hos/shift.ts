/**
 * Steps 3–4 (ARCHITECTURE_PLAN §5.3): the 11/14-hour state and the 30-minute
 * break counter at an instant `t`, using the pairs known up to `now`.
 *
 * Split sleeper (§395.1(g)(1)(ii)):
 *   - The latest pair whose second period has ended by `t` sets the anchor to the
 *     end of its first period (recalculation point).
 *   - Window elapsed = t − anchor − (qualifying split periods between anchor and t).
 *     A period counts as excluded when it is the second period of that latest pair,
 *     or the first period of a valid pair with the next candidate (known by `now`).
 *   - A period that has no partner yet is NOT excluded (conservative pending state).
 */
import { MS_PER_MIN } from "./constants";
import { timeIn, type Interval, type RestBlock, type Shift, type SplitPair, type Timeline } from "./rest-periods";

export interface ShiftState {
  shift: Shift | null;
  /** Shift start (first on-duty moment after the last reset). */
  start: number | null;
  anchor: number | null;
  excludedMs: number;
  elapsedMs: number;
  drivenMs: number;
  latestPair: SplitPair | null;
  /** Last candidate that is not the second period of the latest pair. */
  pending: RestBlock | null;
  adverse: boolean;
  driveLimitMs: number;
  windowLimitMs: number;
}

export function shiftAt(tl: Timeline, t: number, adverseEnabled: boolean): ShiftState {
  const L = tl.limits;
  let shift: Shift | null = null;
  for (const s of tl.shifts) {
    if (s.start <= t) shift = s;
    else break;
  }
  if (!shift) {
    return {
      shift: null,
      start: null,
      anchor: null,
      excludedMs: 0,
      elapsedMs: 0,
      drivenMs: 0,
      latestPair: null,
      pending: null,
      adverse: false,
      driveLimitMs: L.driveMin * MS_PER_MIN,
      windowLimitMs: L.windowMin * MS_PER_MIN,
    };
  }

  const cands = shift.candidates.filter((c) => c.start < t);
  let latestPair: SplitPair | null = null;
  for (const p of shift.pairs) {
    if (p && p.secondIdx < cands.length && p.second.end <= t) latestPair = p;
  }
  const anchor = latestPair ? latestPair.first.end : shift.start;

  let excludedMs = 0;
  cands.forEach((_, j) => {
    let iv: Interval | null = null;
    if (latestPair && j === latestPair.secondIdx) iv = latestPair.second;
    else if (shift.pairs[j]) iv = (shift.pairs[j] as SplitPair).first;
    if (iv && iv.start >= anchor && iv.end <= t) excludedMs += iv.end - iv.start;
  });

  const last = cands[cands.length - 1];
  const pending = last && !(latestPair && latestPair.secondIdx === cands.length - 1) ? last : null;

  const shiftStart = shift.start;
  const adverse =
    adverseEnabled && tl.segments.some((s) => s.adverse && s.status === "driving" && s.start >= shiftStart && s.start <= t);
  const ext = adverse ? L.adverseExtensionMin * MS_PER_MIN : 0;

  return {
    shift,
    start: shift.start,
    anchor,
    excludedMs,
    elapsedMs: Math.max(0, t - anchor - excludedMs),
    drivenMs: timeIn(tl, anchor, t, "driving"),
    latestPair,
    pending,
    adverse,
    driveLimitMs: L.driveMin * MS_PER_MIN + ext,
    windowLimitMs: L.windowMin * MS_PER_MIN + ext,
  };
}

export interface BreakState {
  /** Driving since the last qualifying (≥ 30 min) non-driving interruption. */
  counterMs: number;
  /** Where the counter started (end of the qualifying interruption, or the first event). */
  origin: number;
}

export function breakAt(tl: Timeline, t: number): BreakState {
  const breakMs = tl.limits.breakMin * MS_PER_MIN;
  let origin = tl.firstStart ?? t;
  for (const run of tl.nonDrivingRuns) {
    if (run.start >= t) break;
    const end = Math.min(run.end, t);
    if (run.leading || end - run.start >= breakMs) origin = end;
  }
  return { counterMs: timeIn(tl, origin, t, "driving"), origin };
}
