/**
 * §5.5 items 12–18 plus team-driver patterns. Hours in comments are measured from
 * the shift start S (end of the leading 34 h rest).
 */
import { describe, expect, it } from "vitest";

import { H, TZ, iso, log, run } from "./fixtures";

const START = "2026-01-03T14:00";

describe("split sleeper berth (395.1(g)(1)(ii))", () => {
  it("12. 7/3 (SB 7 then OFF 3): recalculated from the end of the first period; both periods excluded", () => {
    // D 0–5, SB 5–12, D 12–17, OFF 17–20, D 20–23 (now).
    // Pair ends 20 → anchor 12; excluded OFF 3 h → elapsed 23−12−3 = 8 h → 360 left.
    // Driven since 12: 5 + 3 = 8 h → 180 left. Break counter since 20: 3 h → 300.
    // In hindsight, D 12–17 is checked from S with SB 7 excluded: window 17−7 = 10 h, drive 10 h → legal.
    const l = log(START, TZ, ["OFF 34h", "D 5h", "SB 7h", "D 5h", "OFF 3h", "D 3h"]);
    const S = l.marks[1];
    const r = run(l);
    expect(r.violations).toEqual([]);
    expect(r.clocks).toMatchObject({ driveRemainingMin: 180, shiftRemainingMin: 360, breakRemainingMin: 300, cycleRemainingMin: 4200 - 780 });
    expect(r.shift).toMatchObject({ anchorAt: iso(S + 12 * H), startedAt: iso(S), excludedMin: 180, elapsedMin: 480, drivenMin: 480 });
    expect(r.shift.splitSleeper.state).toBe("paired");
    expect(r.shift.splitSleeper.firstPeriod).toMatchObject({ startedAt: iso(S + 5 * H), endedAt: iso(S + 12 * H), durationMin: 420 });
    expect(r.shift.splitSleeper.secondPeriod).toMatchObject({ startedAt: iso(S + 17 * H), durationMin: 180, ongoing: false });
    expect(r.timestamps.shiftEndsAt).toBe(iso(S + 12 * H + 3 * H + 14 * H));
    expect(r.explain.reasons.map((x) => x.code)).toContain("SPLIT_PAIRED");

    // Same log with split sleeper disabled: window counted from S → 6 h past 14 h, 2 h past 11 h driving.
    const off = run(l, { config: { splitSleeperEnabled: false } });
    expect(off.violations.map((v) => [v.rule, v.overByMin])).toEqual([
      ["WINDOW_14", 360],
      ["DRIVE_11", 120],
    ]);
    expect(off.shift.splitSleeper.state).toBe("none");
  });

  it("13. 8/2 with the 2 h period first, then SB 8 (11:00 of driving before the SB is exactly legal)", () => {
    // D 0–6, OFF 6–8, D 8–13, SB 13–21, D 21–24.
    // Before SB: drive 6+5 = 11 h, window 13−2 = 11 h (OFF 2 excluded in hindsight) → legal.
    // Now: anchor 8, excluded SB 8 → elapsed 24−8−8 = 8 h → 360; driven since 8: 5+3 = 8 h → 180.
    const l = log(START, TZ, ["OFF 34h", "D 6h", "OFF 2h", "D 5h", "SB 8h", "D 3h"]);
    const S = l.marks[1];
    const r = run(l);
    expect(r.violations).toEqual([]);
    expect(r.clocks.shiftRemainingMin).toBe(360);
    expect(r.clocks.driveRemainingMin).toBe(180);
    expect(r.shift.anchorAt).toBe(iso(S + 8 * H));
    expect(r.shift.splitSleeper.firstPeriod?.durationMin).toBe(120);
    expect(r.shift.splitSleeper.secondPeriod?.durationMin).toBe(480);
    // One more minute of driving before the SB would be a DRIVE_11 violation.
    const over = run(log(START, TZ, ["OFF 34h", "D 6h", "OFF 2h", "D 5h1m", "SB 8h", "D 3h"]));
    expect(over.violations.map((v) => [v.rule, v.overByMin])).toEqual([["DRIVE_11", 1]]);
  });

  it("14. 7.5/2.5", () => {
    // D 0–4, SB 4–11.5, D 11.5–17.5, OFF 17.5–20, D 20–22. Anchor 11.5, excluded 2.5 → elapsed 8 h.
    const r = run(log(START, TZ, ["OFF 34h", "D 4h", "SB 7.5h", "D 6h", "OFF 2.5h", "D 2h"]));
    expect(r.violations).toEqual([]);
    expect(r.clocks.shiftRemainingMin).toBe(360);
    expect(r.clocks.driveRemainingMin).toBe(180);
    expect(r.shift.splitSleeper.state).toBe("paired");
  });

  it("15. invalid 7/2 (9 h total) → no pairing", () => {
    // D 0–5, SB 5–12, D 12–16, OFF 16–18, D 18–19: window from S → past 14 h for 2 h + 1 h.
    const l = log(START, TZ, ["OFF 34h", "D 5h", "SB 7h", "D 4h", "OFF 2h", "D 1h"]);
    const r = run(l);
    expect(r.shift.splitSleeper.lastPair).toBeNull();
    expect(r.shift.splitSleeper.state).toBe("first_qualified"); // the OFF 2 h could still pair with a later SB ≥ 8 h
    expect(r.shift.splitSleeper.pendingRequirement).toEqual({ anyRestMin: null, sleeperMin: 480 });
    expect(r.violations.map((v) => [v.rule, v.overByMin, v.provisional])).toEqual([["WINDOW_14", 180, false]]);
    expect(r.clocks.shiftRemainingMin).toBe(0);
  });

  it("16. invalid: 7 h OFF (not sleeper) + 3 h → no pairing", () => {
    const r = run(log(START, TZ, ["OFF 34h", "D 5h", "OFF 7h", "D 4h", "OFF 3h", "D 1h"]));
    expect(r.shift.splitSleeper.lastPair).toBeNull();
    expect(r.shift.excludedMin).toBe(0);
    expect(r.violations.map((v) => v.rule)).toEqual(["WINDOW_14"]);
  });

  it("16b. invalid 6/4 (SB 6 + OFF 4) → no pairing; SB split by OFF is not consecutive", () => {
    const six = run(log(START, TZ, ["OFF 34h", "D 5h", "SB 6h", "D 3h", "OFF 4h", "D 1h"]));
    expect(six.shift.splitSleeper.lastPair).toBeNull();
    const broken = run(log(START, TZ, ["OFF 34h", "D 5h", "SB 4h", "OFF 1h", "SB 4h", "D 3h", "OFF 3h", "D 1h"]));
    expect(broken.shift.splitSleeper.lastPair).toBeNull();
  });

  it("16c. the long period counts only its consecutive SB part (OFF 1 + SB 7 then OFF 2 → no pair)", () => {
    // Block OFF1+SB7 = 8 h but the SB part is 7 h; 7 + 2 = 9 < 10. With OFF 3 it pairs (7 + 3).
    const nine = run(log(START, TZ, ["OFF 34h", "D 4h", "OFF 1h", "SB 7h", "D 3h", "OFF 2h", "D 1h"]));
    expect(nine.shift.splitSleeper.lastPair).toBeNull();
    const l = log(START, TZ, ["OFF 34h", "D 4h", "OFF 1h", "SB 7h", "D 3h", "OFF 3h", "D 1h"]);
    const ten = run(l);
    expect(ten.shift.splitSleeper.state).toBe("paired");
    // First period = the SB run (5–12), not the whole block (4–12).
    expect(ten.shift.splitSleeper.firstPeriod?.startedAt).toBe(iso(l.marks[3]));
  });

  it("17. chained split periods across three periods", () => {
    // D 0–4, SB 4–11, D 11–15, OFF 15–18, D 18–22, SB 22–29, D 29–31.
    // Pairs (SB7, OFF3) and (OFF3, SB7). Latest: anchor 18, excluded 7 → elapsed 31−18−7 = 6 h → 480;
    // driven since 18: 4 + 2 = 6 h → 300.
    const l = log(START, TZ, ["OFF 34h", "D 4h", "SB 7h", "D 4h", "OFF 3h", "D 4h", "SB 7h", "D 2h"]);
    const S = l.marks[1];
    const r = run(l);
    expect(r.violations).toEqual([]);
    expect(r.clocks.shiftRemainingMin).toBe(480);
    expect(r.clocks.driveRemainingMin).toBe(300);
    expect(r.shift.anchorAt).toBe(iso(S + 18 * H));
    expect(r.shift.splitSleeper.firstPeriod?.durationMin).toBe(180);
    expect(r.shift.splitSleeper.secondPeriod?.durationMin).toBe(420);
  });

  it("18. first qualifying period only (pending) → conservative clocks, state first_qualified", () => {
    // D 0–3, SB 3–11, D 11–12: elapsed 12 h with nothing excluded → 120; driven 4 h → 420.
    const l = log(START, TZ, ["OFF 34h", "D 3h", "SB 8h", "D 1h"]);
    const r = run(l);
    expect(r.shift.splitSleeper.state).toBe("first_qualified");
    expect(r.shift.splitSleeper.pendingRequirement).toEqual({ anyRestMin: 120, sleeperMin: 420 });
    expect(r.clocks.shiftRemainingMin).toBe(120);
    expect(r.clocks.driveRemainingMin).toBe(420);
    expect(r.warnings.map((w) => w.code)).toContain("SPLIT_SLEEPER_PENDING");
    expect(r.explain.reasons.map((x) => x.code)).toContain("SPLIT_PENDING");
  });

  it("18b. a provisional 14-hour violation is cancelled once the pair completes", () => {
    // D 0–5, SB 5–13, D 13–15: conservatively the window ended at 14 → 1 h provisional WINDOW_14.
    const l = log(START, TZ, ["OFF 34h", "D 5h", "SB 8h", "D 2h", "OFF 2h"]);
    const S = l.marks[1];
    const pending = run(l, { now: l.marks[4] });
    expect(pending.violations.map((v) => [v.rule, v.overByMin, v.provisional, v.ongoing])).toEqual([["WINDOW_14", 60, true, false]]);
    expect(pending.explain.reasons.find((x) => x.code === "VIOLATION")?.text).toMatch(/provisional/);
    // After OFF 2 h the pair (SB 8, OFF 2) completes: W1 + W2 = 7 h → legal.
    // Anchor 13, excluded 2 h (ongoing second period) → elapsed 15−13 = 2 h at now = 17.
    const done = run(l);
    expect(done.violations).toEqual([]);
    expect(done.shift.anchorAt).toBe(iso(S + 13 * H));
    expect(done.clocks.shiftRemainingMin).toBe(720);
    expect(done.clocks.driveRemainingMin).toBe(540);
    expect(done.shift.splitSleeper.secondPeriod?.ongoing).toBe(true);
    // One hour into the OFF period it is not yet a qualifying (≥ 2 h) period → still provisional.
    const half = run(l, { now: l.marks[4] + H });
    expect(half.violations.map((v) => v.provisional)).toEqual([true]);
  });

  it("split sleeper while resting in the second period: the window is paused", () => {
    const l = log(START, TZ, ["OFF 34h", "D 5h", "SB 7h", "D 5h", "OFF 4h"]);
    const a = run(l, { now: l.marks[4] + 3 * H });
    const b = run(l, { now: l.marks[4] + 4 * H });
    expect(a.clocks.shiftRemainingMin).toBe(b.clocks.shiftRemainingMin);
    expect(a.clocks.shiftRemainingMin).toBe(840 - 300);
  });

  it("team pattern: alternating D 8 h / SB 10 h resets every rest", () => {
    const items = ["OFF 34h", ...Array.from({ length: 4 }, () => ["D 8h", "SB 10h"]).flat()];
    const l = log(START, TZ, items);
    const r = run(l);
    expect(r.violations).toEqual([]);
    expect(r.clocks).toMatchObject({ driveRemainingMin: 660, shiftRemainingMin: 840, breakRemainingMin: 480 });
    expect(r.cycle.usedMin).toBe(32 * 60);
    expect(r.shift.splitSleeper.state).toBe("none");
  });

  it("team pattern: chained 7/3 sleeper splits stay legal", () => {
    // D 0–5, SB 5–12, D 12–17, SB 17–20, D 20–25, SB 25–32, D 32–37.
    // Latest pair (SB3, SB7): anchor 20, excluded 7 → elapsed 10 h → 240; driven 10 h → 60.
    const l = log(START, TZ, ["OFF 34h", "D 5h", "SB 7h", "D 5h", "SB 3h", "D 5h", "SB 7h", "D 5h"]);
    const r = run(l);
    expect(r.violations).toEqual([]);
    expect(r.clocks.shiftRemainingMin).toBe(240);
    expect(r.clocks.driveRemainingMin).toBe(60);
    expect(r.cycle.usedMin).toBe(20 * 60);
  });
});
