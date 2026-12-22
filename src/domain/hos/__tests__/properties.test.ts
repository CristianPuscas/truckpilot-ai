/**
 * Property-based tests (fast-check), ARCHITECTURE_PLAN §5.5 items 44–45:
 *   - the engine agrees with a brute-force minute-grid oracle on clocks and on every
 *     violating driving minute (split sleeper and adverse driving off);
 *   - remaining values are never negative and never exceed their limits;
 *   - availableDrivingNowMin ≤ every clock;
 *   - drive/shift/break remaining never increase while driving continues;
 *   - input order never changes the result (determinism);
 *   - recap rows of complete days add up to the day length.
 */
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { computeHos } from "../compute";
import { US_PROPERTY_LIMITS } from "../constants";
import { cycleContext } from "../cycle";
import { normalizeEvents } from "../normalize";
import { buildTimeline } from "../rest-periods";
import { makeCalendar } from "../time";
import type { DutyEventInput, DutyStatus, HosCycleRule, HosViolationRule } from "../types";
import { violationIntervals } from "../violations";
import { MIN, at, cfg, shuffle } from "./fixtures";
import { oracle } from "./oracle";

const statusArb = fc.constantFrom<DutyStatus>("off_duty", "sleeper_berth", "driving", "driving", "on_duty_not_driving");
const durArb = fc.oneof(
  { weight: 3, arbitrary: fc.integer({ min: 1, max: 90 }) },
  { weight: 3, arbitrary: fc.integer({ min: 90, max: 720 }) },
  {
    weight: 2,
    arbitrary: fc.constantFrom(29, 30, 31, 119, 120, 419, 420, 479, 480, 481, 599, 600, 601, 659, 660, 661, 839, 840, 841, 2039, 2040, 2041),
  },
  { weight: 1, arbitrary: fc.integer({ min: 600, max: 2100 }) },
);

// "Heavy" logs: many on-duty hours over 8–12 days so cycle limits and roll-offs are exercised.
const heavyStatusArb = fc.constantFrom<DutyStatus>("driving", "driving", "driving", "on_duty_not_driving", "on_duty_not_driving", "off_duty", "sleeper_berth");
const heavyDurArb = fc.oneof(
  { weight: 4, arbitrary: fc.integer({ min: 20, max: 300 }) },
  { weight: 2, arbitrary: fc.constantFrom(29, 30, 31, 479, 480, 481, 599, 600, 601) },
  { weight: 1, arbitrary: fc.integer({ min: 600, max: 900 }) },
  { weight: 1, arbitrary: fc.constantFrom(2039, 2040, 2041) },
);
const itemsArb = fc.oneof(
  fc.array(fc.tuple(statusArb, durArb, fc.boolean()), { minLength: 1, maxLength: 40 }),
  fc.array(fc.tuple(heavyStatusArb, heavyDurArb, fc.boolean()), { minLength: 60, maxLength: 120 }),
);

const scenarioArb = fc.record({
  base: fc.constantFrom(at("2026-01-05T00:00"), at("2026-03-04T07:00"), at("2026-10-28T13:00")),
  items: itemsArb,
  tail: fc.double({ min: 0, max: 1, noNaN: true }),
  cycle: fc.constantFrom<HosCycleRule>("us_70_8", "us_60_7"),
  restart: fc.boolean(),
  split: fc.boolean(),
  adverse: fc.boolean(),
  tz: fc.constantFrom("America/Chicago", "America/New_York", "America/Los_Angeles", "UTC"),
});

type Scenario = typeof scenarioArb extends fc.Arbitrary<infer T> ? T : never;

function build(s: Scenario): { events: DutyEventInput[]; now: number } {
  let t = s.base;
  const events: DutyEventInput[] = [];
  let lastDur = 0;
  s.items.forEach(([status, dur, adverse], i) => {
    events.push({ id: `p${String(i).padStart(3, "0")}`, status, startedAt: t, adverseDriving: status === "driving" && adverse });
    t += dur * MIN;
    lastDur = dur;
  });
  const lastStart = events[events.length - 1].startedAt;
  return { events, now: lastStart + Math.floor(s.tail * lastDur) * MIN };
}

function engine(s: Scenario, events: DutyEventInput[], now: number, overrides: { split?: boolean; adverse?: boolean } = {}) {
  return computeHos({
    events,
    now,
    timezone: s.tz,
    config: cfg({
      cycle: s.cycle,
      restart34Enabled: s.restart,
      splitSleeperEnabled: overrides.split ?? s.split,
      adverseDrivingEnabled: overrides.adverse ?? s.adverse,
    }),
  });
}

function engineMinutes(s: Scenario, events: DutyEventInput[], now: number): Map<HosViolationRule, number[]> {
  const log = normalizeEvents(events, now);
  const tl = buildTimeline(log.segments, now, US_PROPERTY_LIMITS, { splitSleeperEnabled: false, restart34Enabled: s.restart });
  const out = new Map<HosViolationRule, number[]>();
  for (const iv of violationIntervals(tl, cycleContext(tl, makeCalendar(s.tz, 0), s.cycle), false)) {
    const list = out.get(iv.rule) ?? [];
    for (let t = iv.start; t < iv.end; t += MIN) list.push(t);
    out.set(iv.rule, list);
  }
  for (const list of out.values()) list.sort((a, b) => a - b);
  return out;
}

const RUNS = { numRuns: 300, seed: 20261221 };

describe("HOS engine properties", () => {
  it("45. agrees with the minute-grid oracle (split sleeper and adverse off)", async () => {
    await fc.assert(
      fc.property(scenarioArb, (s) => {
        const { events, now } = build(s);
        const r = engine(s, events, now, { split: false, adverse: false });
        const o = oracle(events, now, s.tz, s.cycle, s.restart);
        expect([r.clocks.driveRemainingMin, r.clocks.shiftRemainingMin, r.clocks.breakRemainingMin, r.clocks.cycleRemainingMin]).toEqual([
          o.drive,
          o.shift,
          o.brk,
          o.cycle,
        ]);
        const mine = engineMinutes(s, events, now);
        const rules = new Set([...mine.keys(), ...o.violations.keys()]);
        for (const rule of rules) {
          expect({ rule, minutes: mine.get(rule) ?? [] }).toEqual({ rule, minutes: o.violations.get(rule) ?? [] });
        }
      }),
      RUNS,
    );
  }, 60_000);

  it("44. clocks are within [0, limit] and availableDrivingNowMin ≤ every clock", async () => {
    await fc.assert(
      fc.property(scenarioArb, (s) => {
        const { events, now } = build(s);
        const r = engine(s, events, now);
        const c = r.clocks;
        const ext = r.shift.adverseDrivingApplied ? 120 : 0;
        for (const v of Object.values(c)) expect(v).toBeGreaterThanOrEqual(0);
        expect(c.driveRemainingMin).toBeLessThanOrEqual(660 + ext);
        expect(c.shiftRemainingMin).toBeLessThanOrEqual(840 + ext);
        expect(c.breakRemainingMin).toBeLessThanOrEqual(480);
        expect(c.cycleRemainingMin).toBeLessThanOrEqual(r.cycle.limitMin);
        expect(c.availableDrivingNowMin).toBeLessThanOrEqual(Math.min(c.driveRemainingMin, c.shiftRemainingMin, c.cycleRemainingMin));
        expect(c.availableBeforeBreakMin).toBeLessThanOrEqual(Math.min(c.availableDrivingNowMin, c.breakRemainingMin));
        expect(r.canDrive).toBe(c.availableBeforeBreakMin > 0);
        expect(r.cycle.usedMin + r.cycle.remainingMin).toBeGreaterThanOrEqual(r.cycle.limitMin - 1);
        for (const v of r.violations) {
          expect(v.overByMin).toBeGreaterThan(0);
          expect(Date.parse(v.endedAt)).toBeGreaterThan(Date.parse(v.startedAt));
          expect(Date.parse(v.endedAt)).toBeLessThanOrEqual(now);
        }
        for (const p of r.cycle.projection) {
          expect(p.availableAtDayStartMin).toBeGreaterThanOrEqual(c.cycleRemainingMin);
          expect(p.availableWithRestartMin).toBeGreaterThanOrEqual(p.availableAtDayStartMin);
        }
        if (!r.canDrive) expect(Date.parse(r.timestamps.earliestDriveAt as string)).toBeGreaterThanOrEqual(now);
        else expect(r.timestamps.earliestDriveAt).toBeNull();
      }),
      RUNS,
    );
  }, 60_000);

  it("drive, shift and break remaining never increase while driving continues", async () => {
    await fc.assert(
      fc.property(scenarioArb, fc.array(fc.integer({ min: 1, max: 240 }), { minLength: 1, maxLength: 6 }), (s, steps) => {
        const { events, now } = build(s);
        const withDriving = [...events.filter((e) => e.startedAt <= now), { id: "zz-drive", status: "driving" as const, startedAt: now }];
        let prev = engine(s, withDriving, now);
        let t = now;
        for (const step of steps) {
          t += step * MIN;
          const next = engine(s, withDriving, t);
          expect(next.clocks.driveRemainingMin).toBeLessThanOrEqual(prev.clocks.driveRemainingMin);
          expect(next.clocks.shiftRemainingMin).toBeLessThanOrEqual(prev.clocks.shiftRemainingMin);
          expect(next.clocks.breakRemainingMin).toBeLessThanOrEqual(prev.clocks.breakRemainingMin);
          if (!prev.clocks.availableBeforeBreakMin && prev.blockers.some((b) => b !== "cycle")) {
            expect(next.canDrive).toBe(false);
          }
          prev = next;
        }
      }),
      { numRuns: 60, seed: 7 },
    );
  }, 60_000);

  it("35/43. input order never changes the result (byte-identical JSON)", async () => {
    await fc.assert(
      fc.property(scenarioArb, fc.integer({ min: 1, max: 1_000_000 }), (s, seed) => {
        const { events, now } = build(s);
        expect(JSON.stringify(engine(s, shuffle(events, seed), now))).toBe(JSON.stringify(engine(s, events, now)));
      }),
      { numRuns: 60, seed: 11 },
    );
  }, 60_000);

  it("recap: complete days add up to their length; used ≈ Σ counted", async () => {
    await fc.assert(
      fc.property(scenarioArb, (s) => {
        const { events, now } = build(s);
        const r = engine(s, events, now);
        for (const d of r.cycle.recap) {
          if (d.coverage === "full" && !d.isToday) {
            const sum = d.driveMin + d.onDutyNotDrivingMin + d.offDutyMin + d.sleeperMin;
            expect(Math.abs(sum - d.dayLengthMin)).toBeLessThanOrEqual(0);
          }
        }
        const counted = r.cycle.recap.reduce((a, d) => a + d.countedOnDutyMin, 0);
        expect(Math.abs(counted - r.cycle.usedMin)).toBeLessThanOrEqual(r.cycle.windowDays);
      }),
      RUNS,
    );
  }, 60_000);
});
