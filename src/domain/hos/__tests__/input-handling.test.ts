/**
 * Input validation and normalisation: invalid/duplicate/future events, gaps before
 * the first event, special-category sanitising, configuration fallbacks, adapters
 * and the input hash.
 */
import { describe, expect, it } from "vitest";

import { computeHos } from "../compute";
import { HOS_RULESET_VERSION } from "../constants";
import { dutyEventFromRow, dutyEventsFromRows, hosConfigFromSettings } from "../adapters";
import { canonicalHosInput, hashHosInput } from "../hash";
import type { DutyEventInput } from "../types";
import { H, MIN, TZ, at, cfg, iso, log, run, shuffle } from "./fixtures";

const START = "2026-01-03T14:00";
const T0 = at("2026-01-05T00:00");

const codes = (r: ReturnType<typeof run>) => r.dataQuality.map((d) => d.code);

describe("event validation", () => {
  it("drops invalid events and reports them", () => {
    const events = [
      { id: "a", status: "off_duty", startedAt: T0 - 34 * H },
      { id: "b", status: "driving", startedAt: T0 },
      { id: "", status: "driving", startedAt: T0 + H },
      { id: "c", status: "flying", startedAt: T0 + H },
      { id: "d", status: "driving", startedAt: Number.NaN },
      { id: "e", status: "driving", startedAt: T0 + H, specialCategory: "teleport" },
      null,
      { status: "driving", startedAt: T0 + H },
    ] as unknown as DutyEventInput[];
    const r = computeHos({ events, now: T0 + 2 * H, timezone: TZ, config: cfg() });
    const issue = r.dataQuality.find((d) => d.code === "invalid_event");
    expect(issue?.severity).toBe("error");
    expect(issue?.eventIds).toEqual(["", "?", "?", "c", "d", "e"]);
    expect(r.shift.drivenMin).toBe(120);
    expect(r.explain.reasons.some((x) => x.code === "DATA_QUALITY")).toBe(true);
  });

  it("exact duplicate ids are ignored; conflicting duplicates keep the earliest version", () => {
    const l = log(START, TZ, ["OFF 34h", "D 2h", "ON 1h"]);
    const dup = run({ events: [...l.events, { ...l.events[1] }], end: l.end });
    expect(codes(dup)).toContain("duplicate_event_id");
    expect(dup.shift.drivenMin).toBe(120);
    // Same id "e002" re-sent with a later time: the earlier version wins, regardless of input order.
    const conflict = [...l.events, { ...l.events[2], startedAt: l.events[2].startedAt + H }];
    const a = run({ events: conflict, end: l.end });
    const b = run({ events: shuffle(conflict, 7), end: l.end });
    expect(codes(a)).toContain("conflicting_duplicate_id");
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.currentStatusSince).toBe(iso(l.marks[2]));
  });

  it("events sharing a timestamp: the last in (time, id) order wins", () => {
    const l = log(START, TZ, ["OFF 34h", "D 2h"]);
    const extra: DutyEventInput = { id: "z-on", status: "on_duty_not_driving", startedAt: l.marks[1] };
    const r = run({ events: [...l.events, extra], end: l.end });
    expect(r.currentStatus).toBe("on_duty_not_driving");
    expect(r.dataQuality.find((d) => d.code === "duplicate_timestamp")?.eventIds).toEqual(["e001"]);
  });

  it("sanitises special categories and adverse flags (conservatively)", () => {
    const l = log(START, TZ, ["OFF 34h", "D 1h", "ON 1h", "D 1h", "OFF 1h"]);
    const ev = l.events.map((e) => ({ ...e }));
    ev[1].specialCategory = "personal_conveyance"; // PC on driving → ignored, still driving
    ev[2].specialCategory = "yard_move"; // fine
    ev[3].specialCategory = "yard_move"; // YM on driving → stays driving
    ev[4].specialCategory = "yard_move"; // YM on off duty → on duty
    ev[4].adverseDriving = true; // adverse on non-driving → ignored
    const r = run({ events: ev, end: l.end });
    const inc = r.dataQuality.find((d) => d.code === "inconsistent_special_category");
    expect(inc?.eventIds).toEqual(["e001", "e003", "e004"]);
    expect(codes(r)).toContain("adverse_flag_on_non_driving");
    expect(r.shift.drivenMin).toBe(120);
    expect(r.cycle.usedMin).toBe(240); // the "off duty" yard move counts as on duty
    expect(r.currentStatus).toBe("on_duty_not_driving");
    expect(r.currentSpecialCategory).toBe("yard_move");
  });

  it("gap before the first event: unknown status treated as off duty; the first event starts a shift", () => {
    const first = at("2026-01-10T06:00");
    const events: DutyEventInput[] = [
      { id: "1", status: "on_duty_not_driving", startedAt: first },
      { id: "2", status: "driving", startedAt: first + H },
    ];
    const r = computeHos({ events, now: first + 3 * H, timezone: TZ, config: cfg() });
    expect(r.shift.startedAt).toBe(iso(first));
    expect(r.clocks.shiftRemainingMin).toBe(840 - 180);
    expect(r.clocks.breakRemainingMin).toBe(480 - 120);
    expect(codes(r)).toEqual(["unknown_initial_status", "insufficient_history"]);
    expect(r.cycle.lastRestartEndedAt).toBeNull();
    // A leading off-duty block, even a short one, is treated as part of an assumed rest (fresh shift).
    const shortOff = computeHos({
      events: [
        { id: "1", status: "off_duty", startedAt: first },
        { id: "2", status: "driving", startedAt: first + H },
      ],
      now: first + 2 * H,
      timezone: TZ,
      config: cfg(),
    });
    expect(shortOff.clocks.shiftRemainingMin).toBe(780);
    expect(shortOff.shift.startedAt).toBe(iso(first + H));
  });

  it("only a leading off-duty event (no work yet): fresh clocks, current rest tracked", () => {
    const first = at("2026-01-10T06:00");
    const r = computeHos({ events: [{ id: "1", status: "sleeper_berth", startedAt: first }], now: first + 2 * H, timezone: TZ, config: cfg() });
    expect(r.clocks.driveRemainingMin).toBe(660);
    expect(r.restart34.resting).toBe(true);
    expect(r.restart34.restElapsedMin).toBe(120);
    expect(r.explain.reasons.map((x) => x.code)).toContain("RESTING");
  });

  it("throws only for a non-finite now", () => {
    expect(() => computeHos({ events: [], now: Number.NaN, timezone: TZ, config: cfg() })).toThrow(RangeError);
  });
});

describe("configuration", () => {
  const l = log(START, TZ, ["OFF 34h", "D 5h"]);

  it("invalid timezone → UTC with an error issue", () => {
    const r = run(l, { tz: "Mars/Olympus_Mons" });
    expect(r.timezone).toBe("UTC");
    expect(codes(r)).toContain("invalid_timezone");
    expect(run(l, { tz: "" }).timezone).toBe("UTC");
  });

  it("invalid day start → midnight with an error issue", () => {
    const r = run(l, { config: { dayStartLocalTime: "25:00" } });
    expect(codes(r)).toContain("invalid_day_start");
    expect(r.cycle.recap).toEqual(run(l).cycle.recap);
  });

  it("unknown cycle value and partial thresholds fall back to defaults", () => {
    const r = computeHos({
      events: l.events,
      now: l.end,
      timezone: TZ,
      config: { ...cfg(), cycle: "us_80_8" as never, warnThresholdsMin: { drive: 10 } as never },
    });
    expect(r.cycle.rule).toBe("us_70_8");
    expect(r.cycle.limitMin).toBe(4200);
  });

  it("limitsOverride changes the limits and marks the ruleset version", () => {
    const r = run(l, { config: { limitsOverride: { driveMin: 300 } } });
    expect(r.rulesetVersion).toBe(`${HOS_RULESET_VERSION}+custom`);
    expect(r.clocks.driveRemainingMin).toBe(0);
    expect(run(l).rulesetVersion).toBe(HOS_RULESET_VERSION);
    expect(run(l, { config: { limitsOverride: {} } }).rulesetVersion).toBe(HOS_RULESET_VERSION);
  });
});

describe("adapters", () => {
  it("maps effective-view rows", () => {
    expect(
      dutyEventFromRow({ id: "x", status: "driving", started_at: "2026-01-05T06:00:00+00:00", special_category: null, adverse_driving: true }),
    ).toEqual({ id: "x", status: "driving", startedAt: Date.parse("2026-01-05T06:00:00Z"), specialCategory: "none", adverseDriving: true });
    expect(dutyEventFromRow({ id: "v", status: null, started_at: "2026-01-05T06:00:00Z" })).toBeNull();
    expect(
      dutyEventsFromRows([
        { id: "v", status: null, started_at: "2026-01-05T06:00:00Z" },
        { id: "y", status: "off_duty", started_at: "2026-01-05T06:00:00Z", special_category: "personal_conveyance" },
      ]),
    ).toEqual([{ id: "y", status: "off_duty", startedAt: Date.parse("2026-01-05T06:00:00Z"), specialCategory: "personal_conveyance", adverseDriving: false }]);
  });

  it("maps company_settings rows", () => {
    const c = hosConfigFromSettings({
      hos_cycle_rule: "us_60_7",
      hos_day_start_time: "06:00:00",
      hos_split_sleeper_enabled: false,
      hos_restart_34_enabled: true,
      hos_adverse_driving_enabled: true,
      hos_short_haul_enabled: false,
      hos_big_day_16h_enabled: true,
      hos_warn_drive_min: 30,
      hos_warn_shift_min: 45,
      hos_warn_break_min: 15,
      hos_warn_cycle_min: 90,
    });
    expect(c).toEqual({
      cycle: "us_60_7",
      dayStartLocalTime: "06:00",
      splitSleeperEnabled: false,
      restart34Enabled: true,
      adverseDrivingEnabled: true,
      shortHaulEnabled: false,
      bigDay16hEnabled: true,
      warnThresholdsMin: { drive: 30, shift: 45, break: 15, cycle: 90 },
    });
    expect(hosConfigFromSettings(null)).toEqual(cfg());
  });
});

describe("input hash", () => {
  it("is order-independent, ignores now and undefined keys, and changes with content", () => {
    const l = log(START, TZ, ["OFF 34h", "D 5h", "OFF 1h"]);
    const base = { events: l.events, timezone: TZ, config: cfg() };
    expect(hashHosInput({ ...base, events: shuffle(l.events, 3) })).toBe(hashHosInput(base));
    expect(hashHosInput({ ...base, config: { ...cfg(), limitsOverride: undefined } })).toBe(hashHosInput(base));
    expect(hashHosInput({ ...base, timezone: "America/Denver" })).not.toBe(hashHosInput(base));
    const moved = l.events.map((e, i) => (i === 2 ? { ...e, startedAt: e.startedAt + MIN } : e));
    expect(hashHosInput({ ...base, events: moved })).not.toBe(hashHosInput(base));
    expect(JSON.parse(canonicalHosInput(base)).events).toHaveLength(3);
  });
});
