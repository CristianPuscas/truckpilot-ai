/**
 * ARCHITECTURE_PLAN §5.5 unit-test catalogue, items 1–11 and 19–25, 31–43.
 * (Split sleeper 12–18: split-sleeper.test.ts; calendar 26–30: cycle-calendar.test.ts;
 * properties 44–45: properties.test.ts; 46 is a service integration test.)
 *
 * Hand-computed expectations are in the comments. Unless stated, logs start with
 * a 34 h off-duty block (a known restart) in America/Chicago in January (no DST).
 */
import { describe, expect, it } from "vitest";

import { H, MIN, TZ, at, iso, log, run, shuffle } from "./fixtures";

const START = "2026-01-03T14:00"; // + 34 h = Mon 2026-01-05 00:00 CST

describe("§5.5 catalogue — 11/14/break", () => {
  it("1. fresh driver after a 34 h restart: 660/840/480, cycle full", () => {
    // ON 2h then 34h off (ongoing at now). Cycle hours before the restart do not count.
    const l = log(START, TZ, ["ON 2h", "OFF 34h"]);
    const r = run(l);
    expect(r.clocks).toEqual({
      driveRemainingMin: 660,
      shiftRemainingMin: 840,
      breakRemainingMin: 480,
      cycleRemainingMin: 4200,
      availableDrivingNowMin: 660,
      availableBeforeBreakMin: 480,
    });
    expect(r.canDrive).toBe(true);
    expect(r.alertLevel).toBe("ok");
    expect(r.cycle.usedMin).toBe(0);
    expect(r.cycle.lastRestartEndedAt).toBe(iso(l.end)); // in progress → start + 34 h = now
    expect(r.restart34.restart34RemainingMin).toBe(0);
    expect(r.shift.startedAt).toBeNull();
    expect(r.timestamps.shiftEndsAt).toBeNull();
    expect(r.nextReset).toBeNull();
    expect(r.limitingFactor).toBe("break");
  });

  it("2. drive 11 h straight: drive=0, break violation from hour 8, limiting factor drive", () => {
    const l = log(START, TZ, ["OFF 34h", "D 11h"]);
    const r = run(l);
    const s = l.marks[1];
    expect(r.clocks.driveRemainingMin).toBe(0);
    expect(r.clocks.shiftRemainingMin).toBe(180); // 840 − 660
    expect(r.clocks.breakRemainingMin).toBe(0);
    expect(r.clocks.cycleRemainingMin).toBe(4200 - 660);
    expect(r.limitingFactor).toBe("drive");
    expect(r.blockers).toEqual(["drive", "break"]);
    // Exactly 11:00 driven is not a DRIVE_11 violation; the break rule is violated 8h→11h.
    expect(r.violations.map((v) => v.rule)).toEqual(["BREAK_30"]);
    expect(r.violations[0]).toMatchObject({
      startedAt: iso(s + 8 * H),
      endedAt: iso(s + 11 * H),
      overByMin: 180,
      severity: "high",
      dbRule: "hos_30_min_break",
      ongoing: true,
      provisional: false,
      eventIds: ["e001"],
    });
    expect(r.alertLevel).toBe("violation");
    // Driving now → 10 h reset from now; that also clears the break.
    expect(r.timestamps.earliestDriveAt).toBe(iso(l.end + 10 * H));
    expect(r.timestamps.tenHourResetAt).toBe(iso(l.end + 10 * H));
  });

  it("2b. 11:01 of driving (with a break) → DRIVE_11 of 1 min", () => {
    const l = log(START, TZ, ["OFF 34h", "D 6h", "OFF 30m", "D 5h1m"]);
    const r = run(l);
    expect(r.violations.map((v) => [v.rule, v.overByMin])).toEqual([["DRIVE_11", 1]]);
    expect(r.violations[0].startedAt).toBe(iso(l.end - MIN));
    expect(r.violations[0].severity).toBe("low");
  });

  it("3. ON 2.5h, D 8h, OFF 0.5h, D 3h: legal, window exactly used (840 − 14 h = 0)", () => {
    // The plan's 'ON 3h' variant totals 14.5 h and is NOT legal (see 3b).
    const r = run(log(START, TZ, ["OFF 34h", "ON 2.5h", "D 8h", "OFF 0.5h", "D 3h"]));
    expect(r.violations).toEqual([]);
    expect(r.clocks.shiftRemainingMin).toBe(0);
    expect(r.clocks.driveRemainingMin).toBe(0);
    expect(r.clocks.breakRemainingMin).toBe(300); // 480 − 180 since the 30-min break
    expect(r.shift.elapsedMin).toBe(840);
    expect(r.canDrive).toBe(false);
  });

  it("3b. ON 3h, D 8h, OFF 0.5h, D 3h: the last 30 min are past the 14-hour window", () => {
    const l = log(START, TZ, ["OFF 34h", "ON 3h", "D 8h", "OFF 0.5h", "D 3h"]);
    const r = run(l);
    expect(r.violations.map((v) => [v.rule, v.overByMin])).toEqual([["WINDOW_14", 30]]);
    expect(r.violations[0].startedAt).toBe(iso(l.marks[1] + 14 * H));
  });

  it("4. driving at 14:01 after the shift start → WINDOW_14 of 1 min; 14:00 exactly is legal", () => {
    const bad = run(log(START, TZ, ["OFF 34h", "ON 4h", "D 5h", "OFF 1h", "ON 4h", "D 1m"]));
    expect(bad.violations.map((v) => [v.rule, v.overByMin])).toEqual([["WINDOW_14", 1]]);
    const ok = run(log(START, TZ, ["OFF 34h", "ON 4h", "D 5h", "OFF 1h", "ON 3h59m", "D 1m"]));
    expect(ok.violations).toEqual([]);
    expect(ok.clocks.shiftRemainingMin).toBe(0);
  });

  it("5. an off-duty break mid-shift does not extend the 14-hour window", () => {
    // D 5h, OFF 1h, D 5h: elapsed 11 h → window 180; driven 10 h → drive 60.
    const r = run(log(START, TZ, ["OFF 34h", "D 5h", "OFF 1h", "D 5h"]));
    expect(r.clocks.shiftRemainingMin).toBe(180);
    expect(r.clocks.driveRemainingMin).toBe(60);
    expect(r.shift.excludedMin).toBe(0);
  });

  it("6. 8 h driving then 30 min on duty (not driving) satisfies the break (2020 rule)", () => {
    const r = run(log(START, TZ, ["OFF 34h", "D 8h", "ON 30m", "D 1h"]));
    expect(r.violations).toEqual([]);
    expect(r.clocks.breakRemainingMin).toBe(420);
  });

  it("7. 8 h driving then a 29 min break, then driving → BREAK_30", () => {
    const l = log(START, TZ, ["OFF 34h", "D 8h", "OFF 29m", "D 1h"]);
    const r = run(l);
    expect(r.violations.map((v) => [v.rule, v.overByMin, v.startedAt])).toEqual([["BREAK_30", 60, iso(l.marks[3])]]);
    expect(r.clocks.breakRemainingMin).toBe(0);
  });

  it("7b. exactly 30 min off duty after 8 h driving is a valid break", () => {
    const r = run(log(START, TZ, ["OFF 34h", "D 8h", "OFF 30m", "D 1h"]));
    expect(r.violations).toEqual([]);
    expect(r.clocks.breakRemainingMin).toBe(420);
  });

  it("8. breaks split 15 + 15 min do not count; a consecutive 15 OFF + 15 ON does", () => {
    // 7.5 h + 0.25 h + 0.5 h = 8.25 h of driving without a 30-min interruption.
    const split = run(log(START, TZ, ["OFF 34h", "D 7.5h", "OFF 15m", "D 15m", "OFF 15m", "D 30m"]));
    expect(split.violations.map((v) => [v.rule, v.overByMin])).toEqual([["BREAK_30", 15]]);
    const combo = run(log(START, TZ, ["OFF 34h", "D 8h", "OFF 15m", "ON 15m", "D 1h"]));
    expect(combo.violations).toEqual([]);
  });

  it("9. 9 h 59 m off then driving → no reset", () => {
    const l = log(START, TZ, ["OFF 34h", "D 6h", "OFF 9h59m", "D 1h"]);
    const r = run(l, { config: { splitSleeperEnabled: false } });
    // Shift continues: driven 7 h → 240 left; window ended at 14 h → the whole last hour is past it.
    expect(r.clocks.driveRemainingMin).toBe(240);
    expect(r.clocks.shiftRemainingMin).toBe(0);
    expect(r.violations.map((v) => [v.rule, v.overByMin])).toEqual([["WINDOW_14", 60]]);
    expect(r.shift.startedAt).toBe(iso(l.marks[1]));
  });

  it("10. exactly 10 h 00 m off → reset (inclusive)", () => {
    const l = log(START, TZ, ["OFF 34h", "D 6h", "OFF 10h", "D 1h"]);
    const r = run(l);
    expect(r.clocks.driveRemainingMin).toBe(600);
    expect(r.clocks.shiftRemainingMin).toBe(780);
    expect(r.violations).toEqual([]);
    expect(r.shift.startedAt).toBe(iso(l.marks[3]));
  });

  it("11. 10 h made of OFF 4 h + SB 6 h consecutive → reset", () => {
    const r = run(log(START, TZ, ["OFF 34h", "D 6h", "OFF 4h", "SB 6h", "D 1h"]));
    expect(r.clocks.driveRemainingMin).toBe(600);
    expect(r.clocks.shiftRemainingMin).toBe(780);
  });
});

describe("§5.5 catalogue — cycle", () => {
  // Jan 5..12: each day ON 45m, D 4h, ON 30m, D 3.5h = 8.75 h on duty (7.5 h driving), OFF 15.25h.
  const day = ["ON 45m", "D 4h", "ON 30m", "D 3.5h"];
  const eightDays = ["OFF 34h", ...Array.from({ length: 7 }, () => [...day, "OFF 15.25h"]).flat(), ...day];

  it("19. 70/8: eight days of exactly 8.75 h → used 70 h, cannot drive; recap per day", () => {
    const l = log(START, TZ, eightDays);
    const r = run(l);
    expect(r.cycle.usedMin).toBe(4200);
    expect(r.clocks.cycleRemainingMin).toBe(0);
    expect(r.canDrive).toBe(false);
    expect(r.limitingFactor).toBe("cycle");
    expect(r.blockers).toEqual(["cycle"]);
    expect(r.violations).toEqual([]); // reaching 70:00 exactly is not "after having been on duty 70 hours"
    expect(r.cycle.recap.map((d) => d.date)).toEqual([
      "2026-01-05",
      "2026-01-06",
      "2026-01-07",
      "2026-01-08",
      "2026-01-09",
      "2026-01-10",
      "2026-01-11",
      "2026-01-12",
    ]);
    for (const row of r.cycle.recap) {
      expect(row).toMatchObject({ kind: "actual", onDutyTotalMin: 525, driveMin: 450, onDutyNotDrivingMin: 75, countedOnDutyMin: 525 });
    }
    expect(r.cycle.recap[7].isToday).toBe(true);
    expect(r.cycle.recap[7].offDutyMin).toBe(0); // today runs 00:00 → 08:45 all on duty
    expect(r.cycle.recap[0].offDutyMin).toBe(1440 - 525);
    // 21. Projection: Jan 13 00:00 regains Jan 5 (525) → 525 available; Jan 14 regains Jan 6 → 1050.
    expect(r.cycle.projection[0]).toMatchObject({
      kind: "projected",
      date: "2026-01-13",
      dayStartsAt: iso(at("2026-01-13T00:00")),
      hoursRegainedAtDayStartMin: 525,
      availableAtDayStartMin: 525,
    });
    expect(r.cycle.projection[1].availableAtDayStartMin).toBe(1050);
    expect(r.cycle.projection[7].availableAtDayStartMin).toBe(4200);
    expect(r.cycle.projection).toHaveLength(8);
    // 41 (cycle blocker): earliest = min(next day start, now + 34 h) = Jan 13 00:00.
    expect(r.timestamps.earliestDriveAt).toBe(iso(at("2026-01-13T00:00")));
    expect(r.timestamps.cycleExhaustedAt).toBe(iso(l.end));
    expect(r.alertLevel).toBe("out_of_hours");
  });

  it("24. driving after 70 h → CYCLE_70_8 interval", () => {
    const l = log(START, TZ, [...eightDays, "D 1h"]);
    const r = run(l);
    expect(r.violations.map((v) => [v.rule, v.overByMin, v.dbRule])).toEqual([["CYCLE_70_8", 60, "hos_70_8_cycle"]]);
    expect(r.violations[0].startedAt).toBe(iso(l.marks[l.marks.length - 1]));
  });

  it("20. 60/7 vs 70/8 on the same log give different remaining values", () => {
    // Seven days × 8 h on duty = 56 h.
    const items = ["OFF 34h", ...Array.from({ length: 6 }, () => ["ON 1h", "D 7h", "OFF 16h"]).flat(), "ON 1h", "D 7h"];
    const l = log(START, TZ, items);
    expect(run(l, { config: { cycle: "us_70_8" } }).clocks.cycleRemainingMin).toBe(4200 - 3360);
    const r60 = run(l, { config: { cycle: "us_60_7" } });
    expect(r60.clocks.cycleRemainingMin).toBe(3600 - 3360);
    expect(r60.cycle.recap).toHaveLength(7);
    expect(r60.cycle.projection).toHaveLength(7);
    expect(r60.cycle.windowDays).toBe(7);
    expect(r60.cycle.limitMin).toBe(3600);
  });

  it("20b. 60/7 cycle violations name CYCLE_60_7", () => {
    const l = log(START, TZ, eightDays);
    const r = run(l, { config: { cycle: "us_60_7" } });
    // Jan 11 and Jan 12 windows each hold 7 × 8.75 = 61.25 h: the last 1.25 h of driving each day is past 60 h.
    expect(r.violations.map((v) => [v.rule, v.overByMin])).toEqual([
      ["CYCLE_60_7", 75],
      ["CYCLE_60_7", 75],
    ]);
  });

  it("22. a 34 h restart resets the cycle; 33 h 59 m does not", () => {
    const work = Array.from({ length: 5 }, () => ["ON 1h", "D 8h", "OFF 15h"]).flat().slice(0, -1); // 45 h on duty
    const restart = run(log(START, TZ, ["OFF 34h", ...work, "OFF 34h", "D 1h"]));
    expect(restart.cycle.usedMin).toBe(60);
    expect(restart.cycle.lastRestartEndedAt).not.toBeNull();
    const short = run(log(START, TZ, ["OFF 34h", ...work, "OFF 33h59m", "D 1h"]));
    expect(short.cycle.usedMin).toBe(46 * 60);
    expect(short.clocks.cycleRemainingMin).toBe(4200 - 46 * 60);
  });

  it("23. restart disabled in config → no cycle reset, no restart timestamp", () => {
    const work = Array.from({ length: 5 }, () => ["ON 1h", "D 8h", "OFF 15h"]).flat().slice(0, -1);
    const r = run(log(START, TZ, ["OFF 34h", ...work, "OFF 34h", "D 1h"]), { config: { restart34Enabled: false } });
    expect(r.cycle.usedMin).toBe(46 * 60);
    expect(r.timestamps.restart34At).toBeNull();
    expect(r.restart34.restart34RemainingMin).toBeNull();
    expect(r.cycle.projection.every((p) => !p.restartCompleteByDayStart)).toBe(true);
  });

  it("25. on duty (not driving) past 14 h → no violation, but cannot drive", () => {
    const r = run(log(START, TZ, ["OFF 34h", "D 4h", "ON 1h", "D 4h", "ON 6h"]));
    expect(r.violations).toEqual([]);
    expect(r.canDrive).toBe(false);
    expect(r.blockers).toEqual(["shift"]);
    expect(r.alertLevel).toBe("out_of_hours");
  });
});

describe("§5.5 catalogue — special categories, toggles, input handling", () => {
  it("31. personal conveyance counts as off duty (part of the 10 h reset, no driving)", () => {
    const r = run(log(START, TZ, ["OFF 34h", "D 5h", "OFF 4h", "PC 1h", "OFF 5h", "D 1h"]));
    expect(r.clocks.driveRemainingMin).toBe(600);
    expect(r.shift.drivenMin).toBe(60);
    expect(r.warnings.map((w) => w.code)).toContain("PERSONAL_CONVEYANCE_USED");
    const today = r.cycle.recap[r.cycle.recap.length - 1];
    expect(today.personalConveyanceMin).toBe(60);
  });

  it("32. a yard move counts as on duty not driving (breaks the rest, no driving)", () => {
    const r = run(log(START, TZ, ["OFF 34h", "D 5h", "OFF 5h", "YM 1h", "OFF 5h", "D 1h"]), {
      config: { splitSleeperEnabled: false },
    });
    expect(r.shift.drivenMin).toBe(360); // no reset
    expect(r.cycle.usedMin).toBe(420); // 6 h driving + 1 h yard move
    expect(r.warnings.map((w) => w.code)).toContain("YARD_MOVE_USED");
    expect(r.cycle.recap.reduce((s, d) => s + d.yardMoveMin, 0)).toBe(60);
  });

  it("33. adverse driving: toggle on + flagged event → 13 h drive / 16 h window; off → ignored and warned", () => {
    const l = log(START, TZ, ["OFF 34h", "D! 6h", "OFF 30m", "D 6h"]);
    const on = run(l, { config: { adverseDrivingEnabled: true } });
    expect(on.shift.driveLimitMin).toBe(780);
    expect(on.shift.windowLimitMin).toBe(960);
    expect(on.clocks.driveRemainingMin).toBe(60);
    expect(on.clocks.shiftRemainingMin).toBe(960 - 750);
    expect(on.violations).toEqual([]);
    expect(on.warnings.map((w) => w.code)).toContain("ADVERSE_DRIVING_APPLIED");
    expect(on.explain.reasons.map((x) => x.code)).toContain("ADVERSE_APPLIED");
    const off = run(l, { config: { adverseDrivingEnabled: false } });
    expect(off.shift.driveLimitMin).toBe(660);
    expect(off.violations.map((v) => [v.rule, v.overByMin])).toEqual([["DRIVE_11", 60]]);
    expect(off.warnings.map((w) => w.code)).toContain("ADVERSE_FLAG_IGNORED");
    expect(off.explain.reasons.map((x) => x.code)).toContain("ADVERSE_IGNORED");
  });

  it("33b. the adverse extension applies only to the shift with the flagged event", () => {
    const l = log(START, TZ, ["OFF 34h", "D! 5h", "OFF 10h", "D 6h", "OFF 30m", "D 5h1m"]);
    const r = run(l, { config: { adverseDrivingEnabled: true } });
    expect(r.shift.adverseDrivingApplied).toBe(false);
    expect(r.violations.map((v) => v.rule)).toEqual(["DRIVE_11"]);
  });

  it("34. short-haul / big-day enabled → listed in notApplied, no behaviour change", () => {
    const l = log(START, TZ, ["OFF 34h", "D 5h", "OFF 1h", "D 5h"]);
    const base = run(l);
    const sh = run(l, { config: { shortHaulEnabled: true, bigDay16hEnabled: true } });
    expect(sh.notApplied).toEqual(["short_haul_150_air_mile", "big_day_16h"]);
    expect(base.notApplied).toEqual([]);
    expect(sh.clocks).toEqual(base.clocks);
    expect(sh.violations).toEqual(base.violations);
    expect(sh.explain.reasons.filter((x) => x.code === "NOT_APPLIED")).toHaveLength(2);
  });

  it("35. unsorted input gives the same output as sorted input", () => {
    const l = log(START, TZ, ["OFF 34h", "D 5h", "SB 8h", "D 3h", "OFF 2h", "D 2h", "ON 1h"]);
    const sorted = JSON.stringify(run(l));
    for (const seed of [1, 2, 3, 42]) {
      expect(JSON.stringify(run({ events: shuffle(l.events, seed), end: l.end }))).toBe(sorted);
    }
  });

  it("36. duplicate consecutive statuses are collapsed", () => {
    const l = log(START, TZ, ["OFF 34h", "D 2h", "D 2h", "D 2h"]);
    const r = run(l);
    expect(r.shift.drivenMin).toBe(360);
    expect(r.currentStatusSince).toBe(iso(l.marks[1]));
    expect(r.dataQuality.find((d) => d.code === "collapsed_duplicate_status")?.eventIds).toEqual(["e002", "e003"]);
  });

  it("37. future events are ignored and flagged", () => {
    const l = log(START, TZ, ["OFF 34h", "D 2h", "ON 5h"]);
    const now = l.marks[2] - 30 * MIN; // 1.5 h into driving; the ON event is in the future
    const r = run(l, { now });
    expect(r.currentStatus).toBe("driving");
    expect(r.shift.drivenMin).toBe(90);
    expect(r.dataQuality.find((d) => d.code === "future_event")?.eventIds).toEqual(["e002"]);
  });

  it("38. empty events → insufficient_history, clocks assume rest, alert ok", () => {
    const r = run({ events: [], end: at("2026-01-05T12:00") });
    expect(r.clocks).toMatchObject({ driveRemainingMin: 660, shiftRemainingMin: 840, breakRemainingMin: 480, cycleRemainingMin: 4200 });
    expect(r.alertLevel).toBe("ok");
    expect(r.canDrive).toBe(true);
    expect(r.currentStatus).toBeNull();
    expect(r.limitingFactor).toBeNull();
    expect(r.dataQuality.map((d) => d.code)).toEqual(["unknown_initial_status", "insufficient_history"]);
    expect(r.timestamps.tenHourResetAt).toBeNull();
    expect(r.nextReset).toBeNull();
    expect(r.explain.reasons[0].code).toBe("NO_DATA");
    expect(r.explain.headline).toMatch(/No duty data/);
    expect(r.cycle.recap.every((d) => d.coverage === "none")).toBe(true);
  });

  it("39. less than 8 days of history (no restart on record) → insufficient_history", () => {
    const r = run(log("2026-01-05T06:00", TZ, ["ON 1h", "D 5h", "OFF 10h", "D 2h"]));
    expect(r.dataQuality.map((d) => d.code)).toContain("insufficient_history");
    expect(r.warnings.map((w) => w.code)).toContain("CYCLE_UNVERIFIED");
    expect(r.cycle.usedMin).toBe(8 * 60);
    // A short log that starts with a ≥ 34 h rest is a known restart: no insufficient_history.
    const ok = run(log(START, TZ, ["OFF 34h", "D 2h"]));
    expect(ok.dataQuality.map((d) => d.code)).toEqual(["unknown_initial_status"]);
  });

  it("40. now inside an ongoing 10 h rest → tenHourResetAt = rest start + 10 h", () => {
    const l = log(START, TZ, ["OFF 34h", "D 6h", "SB 4h"]);
    const r = run(l);
    const restStart = l.marks[2];
    expect(r.timestamps.tenHourResetAt).toBe(iso(restStart + 10 * H));
    expect(r.timestamps.restart34At).toBe(iso(restStart + 34 * H));
    expect(r.nextReset).toEqual({ kind: "10h_reset", at: iso(restStart + 10 * H) });
    expect(r.restart34).toMatchObject({ resting: true, restElapsedMin: 240, tenHourRemainingMin: 360, restart34RemainingMin: 1800 });
    // After 10 h of rest the next milestone is the 34 h restart, and the shift clocks are fresh.
    const later = run(l, { now: restStart + 12 * H });
    expect(later.nextReset).toEqual({ kind: "34h_restart", at: iso(restStart + 34 * H) });
    expect(later.clocks.shiftRemainingMin).toBe(840);
    expect(later.shift.startedAt).toBeNull();
    expect(later.explain.reasons.map((x) => x.code)).toContain("RESET_COMPLETE");
  });

  it("41. earliestDriveAt for each blocker", () => {
    // drive: 11 h driven (with breaks), now off for 1 h → rest start + 10 h.
    const d = log(START, TZ, ["OFF 34h", "D 6h", "OFF 30m", "D 5h", "OFF 1h"]);
    expect(run(d).timestamps.earliestDriveAt).toBe(iso(d.marks[4] + 10 * H));
    // shift: window over while on duty → now + 10 h.
    const s = log(START, TZ, ["OFF 34h", "ON 14h"]);
    expect(run(s).timestamps.earliestDriveAt).toBe(iso(s.end + 10 * H));
    // break: 8 h driven, now 10 min on duty → break ends 30 min after the non-driving run started.
    const b = log(START, TZ, ["OFF 34h", "D 8h", "ON 10m"]);
    const rb = run(b);
    expect(rb.blockers).toEqual(["break"]);
    expect(rb.timestamps.earliestDriveAt).toBe(iso(b.marks[2] + 30 * MIN));
    expect(rb.untilMin.earliestDrive).toBe(20);
    // break while still driving → now + 30 min.
    const b2 = log(START, TZ, ["OFF 34h", "D 8h"]);
    const rb2 = run(b2);
    expect(rb2.blockers).toEqual(["break"]);
    expect(rb2.timestamps.earliestDriveAt).toBe(iso(b2.end + 30 * MIN));
    expect(rb2.nextReset).toEqual({ kind: "10h_reset", at: iso(b2.end + 10 * H) });
    // Several blockers → the latest of them.
    const all = log(START, TZ, ["OFF 34h", "D 6h", "OFF 30m", "D 8h"]);
    const rall = run(all, { config: { splitSleeperEnabled: false } });
    expect(rall.blockers).toEqual(["drive", "shift", "break"]);
    expect(rall.timestamps.earliestDriveAt).toBe(iso(all.end + 10 * H));
  });

  it("42. warning thresholds produce 'warning' at exactly the threshold, not one minute above", () => {
    // Drive 10 h with a break: drive remaining 60 = threshold 60.
    const at60 = run(log(START, TZ, ["OFF 34h", "D 5h", "OFF 30m", "D 5h"]));
    expect(at60.clocks.driveRemainingMin).toBe(60);
    expect(at60.alertLevel).toBe("warning");
    expect(at60.warnings.find((w) => w.code === "DRIVE_LOW")).toMatchObject({ remainingMin: 60, thresholdMin: 60, clock: "drive" });
    const at61 = run(log(START, TZ, ["OFF 34h", "D 5h", "OFF 30m", "D 4h59m"]));
    expect(at61.clocks.driveRemainingMin).toBe(61);
    expect(at61.alertLevel).toBe("ok");
    // Custom thresholds come from settings.
    const custom = run(log(START, TZ, ["OFF 34h", "D 5h", "OFF 30m", "D 4h59m"]), {
      config: { warnThresholdsMin: { drive: 61, shift: 0, break: 0, cycle: 0 } },
    });
    expect(custom.alertLevel).toBe("warning");
    expect(custom.explain.reasons.map((x) => x.code)).toContain("CLOCK_LOW");
  });

  it("43. same input → same inputHash and byte-identical result", () => {
    const l = log(START, TZ, ["OFF 34h", "D 5h", "SB 7h", "D 5h", "OFF 3h", "D 1h"]);
    const a = run(l);
    const b = run({ events: l.events.map((e) => ({ ...e })), end: l.end });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.inputHash).toMatch(/^hos1-[0-9a-f]{28}$/);
    // The hash ignores `now` but changes with the events or config.
    expect(run(l, { now: l.end + H }).inputHash).toBe(a.inputHash);
    expect(run(l, { config: { cycle: "us_60_7" } }).inputHash).not.toBe(a.inputHash);
    expect(run({ events: l.events.slice(0, -1), end: l.end }).inputHash).not.toBe(a.inputHash);
  });
});
