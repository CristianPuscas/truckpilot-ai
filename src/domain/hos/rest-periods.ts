/**
 * Step 2 (ARCHITECTURE_PLAN §5.3): rest blocks (maximal OFF/SB runs), non-driving
 * runs (for the 30-minute break), 10-hour resets, 34-hour restarts, shifts, and
 * split-sleeper candidates and pairs.
 *
 * Everything here is computed with knowledge up to `now` (the end of the last
 * segment). Durations of a block still in progress are counted up to `now`.
 */
import { MS_PER_MIN } from "./constants";
import { isRest, type Segment } from "./normalize";
import type { HosLimits } from "./types";

export interface Interval {
  start: number;
  end: number;
}

export interface RestBlock extends Interval {
  durationMs: number;
  /** Still in progress at `now`. */
  ongoing: boolean;
  /** Starts at the first known event: preceded by the assumed-off-duty unknown history. */
  leading: boolean;
  /** Longest consecutive sleeper-berth run inside the block (earliest on ties). */
  sbRun: Interval | null;
  isReset: boolean;
  isRestart: boolean;
}

/** A valid split-sleeper pair of adjacent candidates (indices into Shift.candidates). */
export interface SplitPair {
  firstIdx: number;
  secondIdx: number;
  /** The qualifying part of each period (the long one counts only its consecutive SB run). */
  first: Interval;
  second: Interval;
}

export interface Shift {
  /** First on-duty moment after the reset (= end of the reset block, or the first event). */
  start: number;
  reset: RestBlock | null;
  /** Rest blocks of ≥ 2 h inside this shift (empty when split sleeper is disabled). */
  candidates: RestBlock[];
  /** pairs[k] pairs candidates k and k+1, or null when they do not qualify. */
  pairs: Array<SplitPair | null>;
}

export interface Timeline {
  segments: Segment[];
  now: number;
  firstStart: number | null;
  limits: HosLimits;
  restBlocks: RestBlock[];
  nonDrivingRuns: Array<Interval & { leading: boolean }>;
  shifts: Shift[];
  restarts: RestBlock[];
}

const minutes = (m: number) => m * MS_PER_MIN;

export function pairCandidates(a: RestBlock, b: RestBlock, limits: HosLimits): Omit<SplitPair, "firstIdx" | "secondIdx"> | null {
  const longMs = minutes(limits.splitLongSleeperMin);
  const shortMs = minutes(limits.splitShortMin);
  const totalMs = minutes(limits.splitTotalMin);
  const len = (iv: Interval) => iv.end - iv.start;
  const attempt = (longP: Interval | null, shortP: Interval | null, longFirst: boolean) => {
    if (!longP || !shortP) return null;
    if (len(longP) < longMs || len(shortP) < shortMs || len(longP) + len(shortP) < totalMs) return null;
    const first = longFirst ? longP : shortP;
    const second = longFirst ? shortP : longP;
    return { first: { start: first.start, end: first.end }, second: { start: second.start, end: second.end } };
  };
  // Long sleeper period first (e.g. 7/3), else the short period first (e.g. 2/8).
  return attempt(a.sbRun, b, true) ?? attempt(b.sbRun, a, false);
}

export function buildTimeline(
  segments: Segment[],
  now: number,
  limits: HosLimits,
  options: { splitSleeperEnabled: boolean; restart34Enabled: boolean },
): Timeline {
  const firstStart = segments.length > 0 ? segments[0].start : null;
  const restBlocks: RestBlock[] = [];
  const nonDrivingRuns: Array<Interval & { leading: boolean }> = [];

  let i = 0;
  while (i < segments.length) {
    const seg = segments[i];
    if (!isRest(seg.status)) {
      i++;
      continue;
    }
    let j = i;
    let sbRun: Interval | null = null;
    let run: Interval | null = null;
    while (j < segments.length && isRest(segments[j].status)) {
      const s = segments[j];
      if (s.status === "sleeper_berth") {
        run = run ? { start: run.start, end: s.end } : { start: s.start, end: s.end };
        if (!sbRun || run.end - run.start > sbRun.end - sbRun.start) sbRun = run;
      } else {
        run = null;
      }
      j++;
    }
    const start = seg.start;
    const end = segments[j - 1].end;
    const durationMs = end - start;
    const leading = i === 0;
    restBlocks.push({
      start,
      end,
      durationMs,
      ongoing: j === segments.length,
      leading,
      sbRun,
      isReset: leading || durationMs >= minutes(limits.resetMin),
      isRestart: options.restart34Enabled && durationMs >= minutes(limits.restartMin),
    });
    i = j;
  }

  i = 0;
  while (i < segments.length) {
    if (segments[i].status === "driving") {
      i++;
      continue;
    }
    let j = i;
    while (j < segments.length && segments[j].status !== "driving") j++;
    nonDrivingRuns.push({ start: segments[i].start, end: segments[j - 1].end, leading: i === 0 });
    i = j;
  }

  // Shifts: one after each reset, plus a virtual one when the log starts on duty.
  const resets = restBlocks.filter((b) => b.isReset);
  const shiftStarts: Array<{ start: number; reset: RestBlock | null }> = [];
  if (firstStart !== null && !isRest(segments[0].status)) shiftStarts.push({ start: firstStart, reset: null });
  for (const r of resets) shiftStarts.push({ start: r.end, reset: r });

  const shortMs = minutes(limits.splitShortMin);
  const shifts: Shift[] = shiftStarts.map((s, k) => {
    const next = shiftStarts[k + 1];
    const limit = next ? (next.reset as RestBlock).start : Number.POSITIVE_INFINITY;
    const candidates = options.splitSleeperEnabled
      ? restBlocks.filter((b) => !b.isReset && b.start > s.start && b.start < limit && b.durationMs >= shortMs)
      : [];
    const pairs: Array<SplitPair | null> = [];
    for (let k2 = 0; k2 + 1 < candidates.length; k2++) {
      const p = pairCandidates(candidates[k2], candidates[k2 + 1], limits);
      pairs.push(p ? { ...p, firstIdx: k2, secondIdx: k2 + 1 } : null);
    }
    return { start: s.start, reset: s.reset, candidates, pairs };
  });

  return {
    segments,
    now,
    firstStart,
    limits,
    restBlocks,
    nonDrivingRuns,
    shifts,
    restarts: restBlocks.filter((b) => b.isRestart),
  };
}

/** Milliseconds of `status` (or on duty, when `status` is 'on_duty') overlapping [a, b). */
export function timeIn(tl: Timeline, a: number, b: number, which: "driving" | "on_duty"): number {
  if (b <= a) return 0;
  let total = 0;
  for (const seg of tl.segments) {
    if (seg.end <= a) continue;
    if (seg.start >= b) break;
    const match = which === "driving" ? seg.status === "driving" : seg.status === "driving" || seg.status === "on_duty_not_driving";
    if (match) total += Math.min(seg.end, b) - Math.max(seg.start, a);
  }
  return total;
}

/** The latest 34-hour restart completed by instant `t` (its end, clipped to `t`), or null. */
export function lastRestartEndAt(tl: Timeline, t: number): number | null {
  let result: number | null = null;
  for (const r of tl.restarts) {
    if (r.start + minutes(tl.limits.restartMin) <= t) result = Math.min(r.end, t);
  }
  return result;
}
