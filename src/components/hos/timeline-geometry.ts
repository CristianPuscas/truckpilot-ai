/**
 * Pure geometry and totals for the ELD-style duty timeline (DutyTimeline).
 * No React, no clock reads: callers pass the events, the carrier day and `now`.
 *
 * Segmenting mirrors the engine's input rules (docs/HOS_ENGINE.md §1, normalize.ts)
 * so a day's row totals equal the engine's recap row for the same carrier day:
 *   - order by (startedAt, id); for equal timestamps the last in that order wins;
 *   - events after `now` are ignored; the last event lasts until `now`;
 *   - personal conveyance is off duty; a yard-move flag on OFF/SB counts as ON
 *     (the more restrictive status, as the engine does);
 *   - nothing is drawn before the first known event (unknown, not assumed);
 *   - DRIVING and ON totals are ceiled, OFF and SB floored (the engine's
 *     conservative rounding), so totals match `cycle.recap` minute for minute.
 */

export type TimelineStatus = "off_duty" | "sleeper_berth" | "driving" | "on_duty_not_driving";
export type TimelineSpecial = "none" | "personal_conveyance" | "yard_move";

export type TimelineEvent = {
  id: string;
  status: TimelineStatus;
  /** Epoch ms. */
  startedAt: number;
  specialCategory?: TimelineSpecial;
  origin?: string | null;
  locationText?: string | null;
  notes?: string | null;
};

export type TimelineDay = {
  /** YYYY-MM-DD: the home-terminal date on which this carrier 24-hour period starts. */
  date: string;
  /** Epoch ms (inclusive). */
  startsAt: number;
  /** Epoch ms (exclusive). */
  endsAt: number;
};

export type TimelineSegment = {
  status: TimelineStatus;
  special: TimelineSpecial;
  /** Clipped to the day, epoch ms. */
  start: number;
  end: number;
  /** Fractions of the day length, 0..1. */
  x1: number;
  x2: number;
  /** The event that started this status (may begin before the day). */
  event: TimelineEvent;
  /** True when the segment's end is `now` (still in progress). */
  ongoing: boolean;
};

export type TimelineTotals = Record<TimelineStatus, number>;

export type DayTimeline = {
  day: TimelineDay;
  dayLengthMin: number;
  segments: TimelineSegment[];
  totals: TimelineTotals;
  /** Fraction of the day (0..1) up to which the log is known (min(now, end)). */
  coveredTo: number;
  /** Fraction of the day where the first known event starts (0 when known from the start). */
  coveredFrom: number;
};

export const TIMELINE_ROWS: readonly TimelineStatus[] = [
  "off_duty",
  "sleeper_berth",
  "driving",
  "on_duty_not_driving",
] as const;

const MS_PER_MIN = 60_000;

function compare(a: TimelineEvent, b: TimelineEvent): number {
  if (a.startedAt !== b.startedAt) return a.startedAt - b.startedAt;
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  return 0;
}

/** Status the rules use for an event (PC → off duty; YM on a rest status → on duty). */
export function effectiveStatus(e: TimelineEvent): { status: TimelineStatus; special: TimelineSpecial } {
  const special = e.specialCategory ?? "none";
  if (special === "personal_conveyance") {
    return e.status === "off_duty" ? { status: "off_duty", special } : { status: e.status, special: "none" };
  }
  if (special === "yard_move") {
    if (e.status === "off_duty" || e.status === "sleeper_berth") return { status: "on_duty_not_driving", special };
    if (e.status === "driving") return { status: "driving", special: "none" };
  }
  return { status: e.status, special };
}

/** Contiguous [start, end) pieces over the whole log, ending at `now`. */
export function buildSegments(
  events: readonly TimelineEvent[],
  now: number,
): Array<{ start: number; end: number; event: TimelineEvent }> {
  const sorted = events
    .filter((e) => Number.isFinite(e.startedAt) && e.startedAt <= now)
    .slice()
    .sort(compare);
  const byTime: TimelineEvent[] = [];
  for (const e of sorted) {
    const prev = byTime[byTime.length - 1];
    if (prev && prev.startedAt === e.startedAt) byTime[byTime.length - 1] = e;
    else byTime.push(e);
  }
  return byTime.map((event, i) => ({
    start: event.startedAt,
    end: i + 1 < byTime.length ? byTime[i + 1]!.startedAt : now,
    event,
  }));
}

/** Clips the log to one carrier day and computes per-row totals and x positions. */
export function buildDayTimeline(events: readonly TimelineEvent[], day: TimelineDay, now: number): DayTimeline {
  const length = Math.max(1, day.endsAt - day.startsAt);
  const to = Math.min(day.endsAt, now);
  const ms: TimelineTotals = { off_duty: 0, sleeper_berth: 0, driving: 0, on_duty_not_driving: 0 };
  const segments: TimelineSegment[] = [];
  const all = buildSegments(events, now);

  for (const s of all) {
    if (s.end <= day.startsAt) continue;
    if (s.start >= to) break;
    const start = Math.max(s.start, day.startsAt);
    const end = Math.min(s.end, to);
    if (end <= start) continue;
    const { status, special } = effectiveStatus(s.event);
    ms[status] += end - start;
    segments.push({
      status,
      special,
      start,
      end,
      x1: (start - day.startsAt) / length,
      x2: (end - day.startsAt) / length,
      event: s.event,
      ongoing: s.end === now && end === now,
    });
  }

  const first = all[0]?.start ?? null;
  const coveredFrom = first === null || first >= to ? 1 : Math.max(0, (first - day.startsAt) / length);

  return {
    day,
    dayLengthMin: Math.round(length / MS_PER_MIN),
    segments,
    totals: {
      off_duty: Math.floor(ms.off_duty / MS_PER_MIN),
      sleeper_berth: Math.floor(ms.sleeper_berth / MS_PER_MIN),
      driving: Math.ceil(ms.driving / MS_PER_MIN),
      on_duty_not_driving: Math.ceil(ms.on_duty_not_driving / MS_PER_MIN),
    },
    coveredTo: Math.max(0, Math.min(1, (to - day.startsAt) / length)),
    coveredFrom,
  };
}

/** Hour ticks for a day: one per elapsed hour (23/24/25 on DST days), with local-hour labels. */
export function hourTicks(day: TimelineDay, timeZone: string): Array<{ x: number; label: string; at: number }> {
  const length = Math.max(1, day.endsAt - day.startsAt);
  const hours = Math.round(length / 3_600_000);
  const fmt = new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone });
  const ticks: Array<{ x: number; label: string; at: number }> = [];
  for (let i = 0; i <= hours; i++) {
    const at = Math.min(day.startsAt + i * 3_600_000, day.endsAt);
    const h = Number(fmt.format(at)) % 24;
    const label = h === 0 ? "M" : h === 12 ? "N" : String(h > 12 ? h - 12 : h);
    ticks.push({ x: (at - day.startsAt) / length, label, at });
  }
  return ticks;
}

/** Portion of an interval that falls inside the day, as x fractions (null when outside). */
export function intervalOnDay(
  day: TimelineDay,
  start: number,
  end: number,
): { x1: number; x2: number } | null {
  const length = Math.max(1, day.endsAt - day.startsAt);
  const s = Math.max(start, day.startsAt);
  const e = Math.min(end, day.endsAt);
  if (e <= s) return null;
  return { x1: (s - day.startsAt) / length, x2: (e - day.startsAt) / length };
}

/** SVG step path ("M x y H x V y …") through the segments, in pixel space. */
export function stepPath(
  segments: readonly Pick<TimelineSegment, "status" | "x1" | "x2">[],
  width: number,
  rowY: (status: TimelineStatus) => number,
): string {
  let d = "";
  let prevX: number | null = null;
  for (const s of segments) {
    const x1 = s.x1 * width;
    const x2 = s.x2 * width;
    const y = rowY(s.status);
    if (prevX !== null && Math.abs(prevX - x1) < 0.01) d += ` V ${y.toFixed(2)} H ${x2.toFixed(2)}`;
    else d += `${d ? " " : ""}M ${x1.toFixed(2)} ${y.toFixed(2)} H ${x2.toFixed(2)}`;
    prevX = x2;
  }
  return d;
}
