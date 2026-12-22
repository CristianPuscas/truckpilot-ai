import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { computeHos, DEFAULT_HOS_CONFIG, type DutyStatus } from "@/domain/hos";

import {
  buildDayTimeline,
  buildSegments,
  effectiveStatus,
  hourTicks,
  intervalOnDay,
  stepPath,
  type TimelineDay,
  type TimelineEvent,
} from "./timeline-geometry";

const H = 3_600_000;
const M = 60_000;
// 2026-12-14 00:00 America/Chicago (CST, UTC-6)
const DAY0 = Date.parse("2026-12-14T06:00:00Z");
const day = (offset = 0): TimelineDay => ({
  date: `2026-12-${String(14 + offset).padStart(2, "0")}`,
  startsAt: DAY0 + offset * 24 * H,
  endsAt: DAY0 + (offset + 1) * 24 * H,
});
const ev = (id: string, status: DutyStatus, at: number, extra: Partial<TimelineEvent> = {}): TimelineEvent => ({
  id,
  status,
  startedAt: at,
  ...extra,
});

describe("buildDayTimeline", () => {
  it("splits a simple day into rows with totals that add up to the day", () => {
    const events = [
      ev("a", "off_duty", DAY0 - 5 * H),
      ev("b", "on_duty_not_driving", DAY0 + 6 * H),
      ev("c", "driving", DAY0 + 6 * H + 30 * M),
      ev("d", "off_duty", DAY0 + 11 * H),
      ev("e", "driving", DAY0 + 11 * H + 30 * M),
      ev("f", "sleeper_berth", DAY0 + 16 * H),
    ];
    const t = buildDayTimeline(events, day(), DAY0 + 48 * H);
    expect(t.dayLengthMin).toBe(1440);
    expect(t.totals).toEqual({ off_duty: 390, sleeper_berth: 480, driving: 540, on_duty_not_driving: 30 });
    expect(Object.values(t.totals).reduce((a, b) => a + b, 0)).toBe(1440);
    expect(t.segments.map((s) => s.status)).toEqual([
      "off_duty",
      "on_duty_not_driving",
      "driving",
      "off_duty",
      "driving",
      "sleeper_berth",
    ]);
    expect(t.segments[0]!.x1).toBe(0);
    expect(t.segments[0]!.x2).toBeCloseTo(0.25);
    expect(t.segments.at(-1)!.x2).toBe(1);
    expect(t.coveredFrom).toBe(0);
    expect(t.coveredTo).toBe(1);
  });

  it("stops at now and marks the last segment as ongoing", () => {
    const now = DAY0 + 10 * H + 20 * M + 30_000; // 10:20:30
    const t = buildDayTimeline([ev("a", "off_duty", DAY0 - H), ev("b", "driving", DAY0 + 8 * H)], day(), now);
    expect(t.totals.off_duty).toBe(480);
    expect(t.totals.driving).toBe(141); // 2h 20m 30s → ceiled
    expect(t.segments.at(-1)!.ongoing).toBe(true);
    expect(t.coveredTo).toBeCloseTo((now - DAY0) / (24 * H));
  });

  it("leaves time before the first known event uncovered", () => {
    const t = buildDayTimeline([ev("a", "driving", DAY0 + 12 * H)], day(), DAY0 + 30 * H);
    expect(t.coveredFrom).toBeCloseTo(0.5);
    expect(t.totals).toEqual({ off_duty: 0, sleeper_berth: 0, driving: 720, on_duty_not_driving: 0 });
  });

  it("ignores future events and resolves equal timestamps by id (last wins)", () => {
    const now = DAY0 + 12 * H;
    const t = buildDayTimeline(
      [
        ev("b", "driving", DAY0),
        ev("a", "on_duty_not_driving", DAY0),
        ev("z", "sleeper_berth", now + M),
      ],
      day(),
      now,
    );
    expect(t.segments).toHaveLength(1);
    expect(t.segments[0]!.status).toBe("driving");
    expect(t.totals.driving).toBe(720);
  });

  it("maps personal conveyance to OFF and yard move on rest to ON", () => {
    expect(effectiveStatus(ev("a", "off_duty", 0, { specialCategory: "personal_conveyance" }))).toEqual({
      status: "off_duty",
      special: "personal_conveyance",
    });
    expect(effectiveStatus(ev("a", "sleeper_berth", 0, { specialCategory: "yard_move" })).status).toBe(
      "on_duty_not_driving",
    );
    expect(effectiveStatus(ev("a", "driving", 0, { specialCategory: "yard_move" }))).toEqual({
      status: "driving",
      special: "none",
    });
  });

  it("handles a 25-hour DST fall-back day", () => {
    // 2026-11-01 00:00 CDT (UTC-5) → 2026-11-02 00:00 CST (UTC-6)
    const d: TimelineDay = {
      date: "2026-11-01",
      startsAt: Date.parse("2026-11-01T05:00:00Z"),
      endsAt: Date.parse("2026-11-02T06:00:00Z"),
    };
    const t = buildDayTimeline([ev("a", "off_duty", d.startsAt - H)], d, d.endsAt + H);
    expect(t.dayLengthMin).toBe(1500);
    expect(t.totals.off_duty).toBe(1500);
    const ticks = hourTicks(d, "America/Chicago");
    expect(ticks).toHaveLength(26);
    expect(ticks.map((x) => x.label).slice(0, 4)).toEqual(["M", "1", "1", "2"]);
    expect(ticks.at(-1)!.x).toBe(1);
  });
});

describe("helpers", () => {
  it("hourTicks labels midnight and noon", () => {
    const labels = hourTicks(day(), "America/Chicago").map((t) => t.label);
    expect(labels).toHaveLength(25);
    expect(labels[0]).toBe("M");
    expect(labels[12]).toBe("N");
    expect(labels[13]).toBe("1");
    expect(labels[24]).toBe("M");
  });

  it("intervalOnDay clips and rejects intervals outside the day", () => {
    expect(intervalOnDay(day(), DAY0 - H, DAY0 + 6 * H)).toEqual({ x1: 0, x2: 0.25 });
    expect(intervalOnDay(day(), DAY0 - 2 * H, DAY0 - H)).toBeNull();
  });

  it("stepPath draws horizontal runs joined by vertical steps", () => {
    const rowY = (s: DutyStatus) => ({ off_duty: 10, sleeper_berth: 30, driving: 50, on_duty_not_driving: 70 })[s];
    const d = stepPath(
      [
        { status: "off_duty", x1: 0, x2: 0.5 },
        { status: "driving", x1: 0.5, x2: 1 },
      ],
      100,
      rowY,
    );
    expect(d).toBe("M 0.00 10.00 H 50.00 V 50.00 H 100.00");
    expect(stepPath([], 100, rowY)).toBe("");
  });

  it("buildSegments ends the last event at now", () => {
    expect(buildSegments([ev("a", "off_duty", 0), ev("b", "driving", 10)], 25)).toEqual([
      { start: 0, end: 10, event: expect.objectContaining({ id: "a" }) },
      { start: 10, end: 25, event: expect.objectContaining({ id: "b" }) },
    ]);
  });
});

describe("agreement with the engine recap", () => {
  const statuses: DutyStatus[] = ["off_duty", "sleeper_berth", "driving", "on_duty_not_driving"];
  const specials = ["none", "personal_conveyance", "yard_move"] as const;

  it("row totals equal cycle.recap for every carrier day (random logs)", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            gapMin: fc.integer({ min: 1, max: 900 }),
            secs: fc.integer({ min: 0, max: 59 }),
            status: fc.constantFrom(...statuses),
            special: fc.constantFrom(...specials),
          }),
          { minLength: 1, maxLength: 40 },
        ),
        fc.integer({ min: 0, max: 86_399 }),
        fc.constantFrom("America/Chicago", "America/New_York", "America/Denver"),
        (steps, nowOffsetSec, tz) => {
          const base = Date.parse("2026-12-10T12:00:00Z");
          let t = base;
          const events: TimelineEvent[] = steps.map((s, i) => {
            t += s.gapMin * M + s.secs * 1000;
            return { id: `e${String(i).padStart(3, "0")}`, status: s.status, startedAt: t, specialCategory: s.special };
          });
          const now = t + nowOffsetSec * 1000;
          const result = computeHos({
            events: events.map((e) => ({ id: e.id, status: e.status, startedAt: e.startedAt, specialCategory: e.specialCategory })),
            now,
            timezone: tz,
            config: DEFAULT_HOS_CONFIG,
          });
          for (const row of result.cycle.recap) {
            const tl = buildDayTimeline(
              events,
              { date: row.date, startsAt: Date.parse(row.startsAt), endsAt: Date.parse(row.endsAt) },
              now,
            );
            expect(tl.totals).toEqual({
              off_duty: row.offDutyMin,
              sleeper_berth: row.sleeperMin,
              driving: row.driveMin,
              on_duty_not_driving: row.onDutyNotDrivingMin,
            });
            expect(tl.dayLengthMin).toBe(row.dayLengthMin);
          }
        },
      ),
      { numRuns: 150 },
    );
  });
});
