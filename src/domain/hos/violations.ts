/**
 * Step 6 (ARCHITECTURE_PLAN §5.3): replay every driving segment and emit the
 * intervals where driving happened past a limit. Only DRIVING past a limit is a
 * violation (on-duty work after the 14th hour is not).
 *
 * Within one driving segment the anchor, exclusions and limits are constant, so
 * each check is linear in time and solved exactly (ms precision). The cycle check
 * is split at day boundaries, where old hours leave the window.
 */
import { CYCLE_RULES, MS_PER_MIN, VIOLATION_CFR, VIOLATION_LOOKBACK_MIN, VIOLATION_RULE_DB, severityFor } from "./constants";
import { cycleUsedAt, type CycleContext } from "./cycle";
import type { Timeline } from "./rest-periods";
import { breakAt, shiftAt } from "./shift";
import { addDays, ceilMin, toIso } from "./time";
import type { HosViolation, HosViolationRule } from "./types";

export interface RawViolationInterval {
  rule: HosViolationRule;
  /** Merge key: the shift start (one violation per rule per shift), or the break-counter origin for BREAK_30. */
  group: string;
  start: number;
  end: number;
  eventIds: string[];
}

export interface ViolationOptions {
  adverseEnabled: boolean;
  /** Pending split period at `now` (end ms): WINDOW_14 driving after it is provisional. */
  pendingSplitEnd: number | null;
  /** Start of the current shift at `now`. */
  currentShiftStart: number | null;
}

/** Unmerged violating driving intervals (exact, ms precision), in replay order. */
export function violationIntervals(tl: Timeline, cycle: CycleContext, adverseEnabled: boolean): RawViolationInterval[] {
  const raw: RawViolationInterval[] = [];
  const cycleRule = CYCLE_RULES[cycle.rule].violation;
  const breakAfterMs = tl.limits.breakAfterDrivingMin * MS_PER_MIN;

  const push = (rule: HosViolationRule, group: string, from: number, s: number, e: number, ids: string[]) => {
    const start = Math.max(from, s);
    if (start < e) raw.push({ rule, group, start, end: e, eventIds: ids });
  };

  for (const seg of tl.segments) {
    if (seg.status !== "driving" || seg.end <= seg.start) continue;
    const s = seg.start;
    const e = seg.end;
    const st = shiftAt(tl, s, adverseEnabled);
    const shiftKey = `shift:${st.start}`;
    const anchor = st.anchor as number;

    push("DRIVE_11", shiftKey, s + (st.driveLimitMs - st.drivenMs), s, e, seg.eventIds);
    push("WINDOW_14", shiftKey, anchor + st.excludedMs + st.windowLimitMs, s, e, seg.eventIds);

    const br = breakAt(tl, s);
    push("BREAK_30", `break:${br.origin}`, s + (breakAfterMs - br.counterMs), s, e, seg.eventIds);

    // Cycle: piecewise per carrier day.
    let a = s;
    while (a < e) {
      const b = Math.min(e, cycle.cal.dayStart(addDays(cycle.cal.dayOf(a), 1)));
      const used = cycleUsedAt(cycle, a);
      push(cycleRule, shiftKey, a + (cycle.limitMs - used), a, b, seg.eventIds);
      a = b;
    }
  }
  return raw;
}

export function replayViolations(tl: Timeline, cycle: CycleContext, options: ViolationOptions): HosViolation[] {
  const raw = violationIntervals(tl, cycle, options.adverseEnabled);

  // Merge per rule and group (one violation per rule per shift; per break period for BREAK_30).
  const merged = new Map<string, RawViolationInterval & { totalMs: number }>();
  for (const r of raw) {
    const key = `${r.rule}|${r.group}`;
    const m = merged.get(key);
    if (!m) {
      merged.set(key, { ...r, eventIds: [...r.eventIds], totalMs: r.end - r.start });
    } else {
      m.end = Math.max(m.end, r.end);
      m.totalMs += r.end - r.start;
      for (const id of r.eventIds) if (!m.eventIds.includes(id)) m.eventIds.push(id);
    }
  }

  const lookbackStart = tl.now - VIOLATION_LOOKBACK_MIN * MS_PER_MIN;
  const lastSeg = tl.segments[tl.segments.length - 1];
  const drivingNow = lastSeg?.status === "driving";
  const out: HosViolation[] = [];
  for (const m of merged.values()) {
    if (m.end <= lookbackStart) continue;
    const overByMin = ceilMin(m.totalMs);
    out.push({
      rule: m.rule,
      dbRule: VIOLATION_RULE_DB[m.rule],
      cfr: VIOLATION_CFR[m.rule],
      severity: severityFor(overByMin),
      startedAt: toIso(m.start),
      endedAt: toIso(m.end),
      overByMin,
      eventIds: m.eventIds,
      ongoing: drivingNow && m.end === tl.now,
      provisional:
        m.rule === "WINDOW_14" &&
        options.pendingSplitEnd !== null &&
        options.currentShiftStart !== null &&
        m.start >= options.pendingSplitEnd &&
        m.start >= options.currentShiftStart,
    });
  }
  const order: HosViolationRule[] = ["DRIVE_11", "WINDOW_14", "BREAK_30", "CYCLE_60_7", "CYCLE_70_8"];
  out.sort((x, y) =>
    x.startedAt !== y.startedAt ? (x.startedAt < y.startedAt ? -1 : 1) : order.indexOf(x.rule) - order.indexOf(y.rule),
  );
  return out;
}
