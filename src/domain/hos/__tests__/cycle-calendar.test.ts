/**
 * §5.5 items 26–30 (home-terminal calendar, DST, day start), recap/projection
 * hand-computed values, the 34 h restart tracker and cycleExhaustedAt.
 */
import { describe, expect, it } from "vitest";

import { H, TZ, at, iso, log, run } from "./fixtures";

const sumDay = (d: { driveMin: number; onDutyNotDrivingMin: number; offDutyMin: number; sleeperMin: number }) =>
  d.driveMin + d.onDutyNotDrivingMin + d.offDutyMin + d.sleeperMin;

describe("home-terminal days and DST (America/Chicago)", () => {
  it("26. DST spring-forward day (2026-03-08) is 23 h; recap totals match", () => {
    // OFF 36h from Fri 12:00 CST → Sun 00:00 CST (06:00Z). Sun: ON 00:00–01:00 CST, OFF 01:00 CST–04:00 CDT (2 h),
    // D 04:00–09:00 CDT, OFF 30m, D 09:30–12:30 CDT, OFF 13 h → Mon 01:30 CDT, D 2 h → now Mon 03:30 CDT.
    const l = log("2026-03-06T12:00", TZ, ["OFF 36h", "ON 1h", "OFF 2h", "D 5h", "OFF 30m", "D 3h", "OFF 13h", "D 2h"]);
    expect(l.end).toBe(at("2026-03-09T03:30"));
    const r = run(l);
    const sun = r.cycle.recap.find((d) => d.date === "2026-03-08");
    expect(sun).toMatchObject({
      dayLengthMin: 1380,
      startsAt: "2026-03-08T06:00:00.000Z",
      endsAt: "2026-03-09T05:00:00.000Z",
      driveMin: 480,
      onDutyNotDrivingMin: 60,
      offDutyMin: 120 + 30 + 690,
      onDutyTotalMin: 540,
      coverage: "full",
    });
    expect(sumDay(sun!)).toBe(1380);
    const mon = r.cycle.recap.find((d) => d.date === "2026-03-09");
    expect(mon).toMatchObject({ isToday: true, driveMin: 120, offDutyMin: 90, dayLengthMin: 1440 });
    const sat = r.cycle.recap.find((d) => d.date === "2026-03-07");
    expect(sat).toMatchObject({ offDutyMin: 1440, coverage: "full" });
    expect(r.cycle.recap.find((d) => d.date === "2026-03-06")?.coverage).toBe("partial");
    expect(r.cycle.recap.find((d) => d.date === "2026-03-05")?.coverage).toBe("none");
    // Projection day starts stay at local midnight across the transition.
    expect(r.cycle.projection[0].dayStartsAt).toBe(iso(at("2026-03-10T00:00")));
  });

  it("27. DST fall-back day (2026-11-01) is 25 h", () => {
    const l = log("2026-10-30T12:00", TZ, ["OFF 36h", "D 5h", "OFF 30m", "D 5h", "OFF 15h"]);
    const r = run(l);
    const sun = r.cycle.recap.find((d) => d.date === "2026-11-01")!;
    expect(sun.dayLengthMin).toBe(1500);
    expect(sun.driveMin).toBe(600);
    expect(sun.offDutyMin).toBe(900);
    expect(sumDay(sun)).toBe(1500);
    // The 10 h reset is real time, unaffected by the repeated hour.
    expect(r.clocks.driveRemainingMin).toBe(660);
  });

  it("28. a non-midnight day start (06:00) moves recap boundaries", () => {
    const l = log("2026-01-03T14:00", TZ, ["OFF 34h", "D 2h", "OFF 8h", "D 3h"]); // D 00–02 and 10–13 on Jan 5
    const midnight = run(l);
    expect(midnight.cycle.recap.find((d) => d.date === "2026-01-05")?.driveMin).toBe(300);
    const six = run(l, { config: { dayStartLocalTime: "06:00" } });
    expect(six.cycle.recap.find((d) => d.date === "2026-01-04")?.driveMin).toBe(120);
    const jan5 = six.cycle.recap.find((d) => d.date === "2026-01-05")!;
    expect(jan5.driveMin).toBe(180);
    expect(jan5.startsAt).toBe(iso(at("2026-01-05T06:00")));
    // Postgres 'HH:mm:ss' is accepted too.
    expect(run(l, { config: { dayStartLocalTime: "06:00:00" } }).cycle.recap).toEqual(six.cycle.recap);
  });

  it("28b. a day start inside the DST gap (02:30) moves to the first valid local time", () => {
    const l = log("2026-03-06T12:00", TZ, ["OFF 36h", "D 4h"]);
    const r = run(l, { config: { dayStartLocalTime: "02:30" } });
    const sat = r.cycle.recap.find((d) => d.date === "2026-03-07")!;
    expect(sat.endsAt).toBe(iso(at("2026-03-08T03:30"))); // 02:30 does not exist → 03:30 CDT
    expect(r.cycle.recap.find((d) => d.date === "2026-03-08")?.startsAt).toBe(sat.endsAt);
  });

  it("29. New York vs Los Angeles: same UTC events, different recap days", () => {
    // D 03:00Z–07:00Z on Jan 5: NY 22:00–02:00 (2 h on each day), LA 19:00–23:00 Jan 4.
    const l = log("2026-01-03T17:00", "UTC", ["OFF 34h", "D 4h", "OFF 2h"]);
    const ny = run(l, { tz: "America/New_York" });
    const la = run(l, { tz: "America/Los_Angeles" });
    expect(ny.cycle.recap.find((d) => d.date === "2026-01-04")?.driveMin).toBe(120);
    expect(ny.cycle.recap.find((d) => d.date === "2026-01-05")?.driveMin).toBe(120);
    expect(la.cycle.recap.find((d) => d.date === "2026-01-04")?.driveMin).toBe(240);
    expect(la.cycle.recap.find((d) => d.date === "2026-01-05")?.driveMin).toBe(0);
    expect(ny.timezone).toBe("America/New_York");
  });

  it("30. a segment crossing local midnight is split across recap rows", () => {
    const l = log("2026-01-03T12:00", TZ, ["OFF 34h", "D 4h", "OFF 1h"]); // D Jan 4 22:00 → Jan 5 02:00
    const r = run(l);
    expect(r.cycle.recap.find((d) => d.date === "2026-01-04")?.driveMin).toBe(120);
    expect(r.cycle.recap.find((d) => d.date === "2026-01-05")?.driveMin).toBe(120);
  });
});

describe("recap, restart tracker and projections (hand-computed)", () => {
  const START = "2026-01-03T14:00";
  // Jan 5–9: ON 1h + D 8h from 00:00 (540 min/day), OFF 15h; after Jan 9 work: OFF 34h → Jan 10 19:00; D 1h → now 20:00.
  const work = Array.from({ length: 5 }, () => ["ON 1h", "D 8h", "OFF 15h"]).flat().slice(0, -1);

  it("recap marks days before the restart and counts only hours after it", () => {
    const l = log(START, TZ, ["OFF 34h", ...work, "OFF 34h", "D 1h"]);
    const r = run(l);
    expect(r.cycle.recap.map((d) => [d.date, d.onDutyTotalMin, d.countedOnDutyMin, d.isBeforeRestart])).toEqual([
      ["2026-01-03", 0, 0, true],
      ["2026-01-04", 0, 0, true],
      ["2026-01-05", 540, 0, true],
      ["2026-01-06", 540, 0, true],
      ["2026-01-07", 540, 0, true],
      ["2026-01-08", 540, 0, true],
      ["2026-01-09", 540, 0, true],
      ["2026-01-10", 60, 60, false],
    ]);
    expect(r.cycle.recap[0].coverage).toBe("partial");
    expect(r.cycle.lastRestartEndedAt).toBe(iso(at("2026-01-10T19:00")));
    expect(r.restart34.lastCompletedAt).toBe(iso(at("2026-01-10T19:00")));
    expect(r.cycle.windowStart).toBe(iso(at("2026-01-03T00:00")));
    // Hours before the restart never "return": rows stay at 4200 − 60 until Jan 10 itself leaves the window (Jan 18).
    expect(r.cycle.projection.map((p) => [p.date, p.availableAtDayStartMin, p.hoursRegainedAtDayStartMin])).toEqual([
      ["2026-01-11", 4140, 0],
      ["2026-01-12", 4140, 0],
      ["2026-01-13", 4140, 0],
      ["2026-01-14", 4140, 0],
      ["2026-01-15", 4140, 0],
      ["2026-01-16", 4140, 0],
      ["2026-01-17", 4140, 0],
      ["2026-01-18", 4200, 60],
    ]);
    // Driving now: a restart from now completes Jan 12 06:00 → from the Jan 13 row on, 4200 with restart.
    expect(r.cycle.projection.map((p) => p.restartCompleteByDayStart)).toEqual([false, false, true, true, true, true, true, true]);
  });

  it("restart tracker while resting: progress, completion time, projection with restart", () => {
    // Eight days of 8.75 h, then off duty for 20 h (Jan 12 08:45 → Jan 13 04:45).
    const day = ["ON 45m", "D 4h", "ON 30m", "D 3.5h"];
    const items = ["OFF 34h", ...Array.from({ length: 7 }, () => [...day, "OFF 15.25h"]).flat(), ...day, "OFF 20h"];
    const l = log(START, TZ, items);
    const restStart = at("2026-01-12T08:45");
    const r = run(l);
    expect(r.restart34).toMatchObject({
      enabled: true,
      resting: true,
      restStartedAt: iso(restStart),
      restElapsedMin: 1200,
      tenHourRemainingMin: 0,
      restart34RemainingMin: 840,
      restart34At: iso(restStart + 34 * H),
    });
    expect(r.nextReset).toEqual({ kind: "34h_restart", at: iso(restStart + 34 * H) });
    // Jan 13 00:00 has passed (Jan 5 rolled off): used 61.25 h → 525 left.
    expect(r.cycle.usedMin).toBe(3675);
    expect(r.clocks.cycleRemainingMin).toBe(525);
    // Projection from Jan 14: Jan 6 rolls off (+525). The restart completes Jan 13 18:45 → Jan 14 row shows 4200.
    expect(r.cycle.projection[0]).toMatchObject({
      date: "2026-01-14",
      hoursRegainedAtDayStartMin: 525,
      availableAtDayStartMin: 1050,
      availableWithRestartMin: 4200,
      restartCompleteByDayStart: true,
    });
  });

  it("cycleExhaustedAt includes hours regained at the next day start", () => {
    // Eight days of 8.5 h (68 h), now Jan 12 23:00 off duty. On duty from 23:00: 69 h at midnight,
    // Jan 5 (8.5 h) drops → 60.5 h, then 9.5 h more → exhausted Jan 13 09:30.
    const day = ["ON 30m", "D 4h", "ON 30m", "D 3.5h"];
    const items = ["OFF 34h", ...Array.from({ length: 7 }, () => [...day, "OFF 15.5h"]).flat(), ...day, "OFF 14.5h"];
    const l = log(START, TZ, items);
    expect(l.end).toBe(at("2026-01-12T23:00"));
    const r = run(l);
    expect(r.clocks.cycleRemainingMin).toBe(120);
    expect(r.timestamps.cycleExhaustedAt).toBe(iso(at("2026-01-13T09:30")));
    expect(r.untilMin.cycleExhausted).toBe(630);
    expect(r.alertLevel).toBe("warning"); // 120 min left = the default cycle threshold (inclusive)
  });
});
