/**
 * TEST-ONLY brute-force minute-grid oracle (ARCHITECTURE_PLAN §5.5 item 45).
 * Walks the log one minute at a time with the plainest possible reading of the rules
 * (no split sleeper, no adverse driving, midnight day start). Inputs must be
 * minute-aligned with strictly increasing start times.
 */
import { TZDate } from "@date-fns/tz";

import type { DutyEventInput, DutyStatus, HosCycleRule, HosViolationRule } from "../types";

const MIN = 60_000;

export interface OracleResult {
  drive: number;
  shift: number;
  brk: number;
  cycle: number;
  /** Violating driving minutes (start instants) per rule. */
  violations: Map<HosViolationRule, number[]>;
}

const isRest = (s: DutyStatus) => s === "off_duty" || s === "sleeper_berth";

export function oracle(
  events: DutyEventInput[],
  now: number,
  tz: string,
  cycle: HosCycleRule,
  restartEnabled: boolean,
): OracleResult {
  const limit = cycle === "us_60_7" ? 3600 : 4200;
  const days = cycle === "us_60_7" ? 7 : 8;
  const cycleRule: HosViolationRule = cycle === "us_60_7" ? "CYCLE_60_7" : "CYCLE_70_8";
  const violations = new Map<HosViolationRule, number[]>();
  const add = (rule: HosViolationRule, t: number) => {
    const list = violations.get(rule) ?? [];
    list.push(t);
    violations.set(rule, list);
  };
  const evs = events.filter((e) => e.startedAt <= now);
  if (evs.length === 0) return { drive: 660, shift: 840, brk: 480, cycle: limit, violations };

  const t0 = evs[0].startedAt;
  const n = Math.round((now - t0) / MIN);
  const status: DutyStatus[] = new Array(n);
  evs.forEach((e, i) => {
    const from = Math.round((e.startedAt - t0) / MIN);
    const to = i + 1 < evs.length ? Math.round((evs[i + 1].startedAt - t0) / MIN) : n;
    for (let m = from; m < to; m++) status[m] = e.status;
  });
  const pre = new Array<number>(n + 1).fill(0);
  for (let m = 0; m < n; m++) pre[m + 1] = pre[m] + (isRest(status[m]) ? 0 : 1);

  // Local midnights from 10 days before the first event to 2 days after now.
  const first = new TZDate(t0, tz);
  const bounds: number[] = [];
  for (let i = -10; ; i++) {
    const b = new TZDate(first.getFullYear(), first.getMonth(), first.getDate() + i, 0, 0, 0, 0, tz).getTime();
    bounds.push(b);
    if (b > now + 2 * 86_400_000) break;
  }
  let k = 0; // queried instants only increase, so the day pointer only moves forward
  const windowStartIdx = (t: number): number => {
    while (bounds[k + 1] <= t) k++;
    const ws = bounds[k - (days - 1)];
    return Math.max(0, Math.ceil((ws - t0) / MIN));
  };

  let restRun = Number.POSITIVE_INFINITY; // unknown history = off duty (fresh shift)
  let restKnown = 0;
  let nonDrive = Number.POSITIVE_INFINITY;
  let driveUsed = 0;
  let shiftStart: number | null = null;
  let counter = 0;
  let restartIdx = 0;

  for (let m = 0; m < n; m++) {
    const s = status[m];
    if (isRest(s)) {
      restRun++;
      restKnown++;
      if (restRun >= 600) {
        driveUsed = 0;
        shiftStart = null;
      }
      if (restartEnabled && restKnown >= 2040) restartIdx = m + 1;
    } else {
      restRun = 0;
      restKnown = 0;
      if (shiftStart === null) shiftStart = m;
    }
    if (s !== "driving") {
      nonDrive++;
      if (nonDrive >= 30) counter = 0;
    } else {
      nonDrive = 0;
      driveUsed++;
      counter++;
      const t = t0 + m * MIN;
      if (driveUsed > 660) add("DRIVE_11", t);
      if (m + 1 - (shiftStart as number) > 840) add("WINDOW_14", t);
      if (counter > 480) add("BREAK_30", t);
      const used = pre[m + 1] - pre[Math.min(m + 1, Math.max(windowStartIdx(t), restartIdx))];
      if (used > limit) add(cycleRule, t);
    }
  }

  const usedNow = pre[n] - pre[Math.min(n, Math.max(windowStartIdx(now), restartIdx))];
  return {
    drive: Math.max(0, 660 - driveUsed),
    shift: shiftStart === null ? 840 : Math.max(0, 840 - (n - shiftStart)),
    brk: Math.max(0, 480 - (nonDrive >= 30 ? 0 : counter)),
    cycle: Math.max(0, limit - usedNow),
    violations,
  };
}
