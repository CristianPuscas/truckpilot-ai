/** explain.ts: deterministic, human-readable reasons built only from engine output. */
import { describe, expect, it } from "vitest";

import { HOS_DISCLAIMER } from "../assumptions";
import { explainHos } from "../explain";
import { TZ, log, run } from "./fixtures";

const START = "2026-01-03T14:00";

describe("explainHos", () => {
  it("can-drive headline names the limiting clock; the disclaimer is always last", () => {
    const r = run(log(START, TZ, ["OFF 34h", "D 2h"]));
    expect(r.explain.headline).toBe("Can drive 6h (limited by the 30-minute break requirement).");
    expect(r.explain.reasons[0]).toMatchObject({ code: "CAN_DRIVE", minutes: 360, clock: "break" });
    expect(r.explain.reasons.at(-1)).toMatchObject({ code: "DISCLAIMER", text: HOS_DISCLAIMER });
    expect(r.explain.reasons.find((x) => x.code === "CYCLE_REGAIN")?.text).toMatch(/^Projection: at Tue Jan 6, 00:00 CST/);
  });

  it("out-of-hours headline lists blockers and the earliest drive time in home-terminal time", () => {
    const r = run(log(START, TZ, ["OFF 34h", "ON 14h"]));
    expect(r.explain.headline).toBe("Out of hours (14-hour window). Earliest drive Tue Jan 6, 00:00 CST.");
    const codes = r.explain.reasons.map((x) => x.code);
    expect(codes).toEqual(expect.arrayContaining(["SHIFT_EXPIRED", "EARLIEST_DRIVE"]));
  });

  it("violations prefix the headline and carry CFR references", () => {
    const r = run(log(START, TZ, ["OFF 34h", "D 6h", "OFF 30m", "D 5h1m"]));
    expect(r.explain.headline).toMatch(/^Violation on record: 11-hour driving limit\. Out of hours/);
    const v = r.explain.reasons.find((x) => x.code === "VIOLATION");
    expect(v).toMatchObject({ severity: "critical", cfr: "49 CFR 395.3(a)(3)(i)", minutes: 1 });
    expect(v?.text).toMatch(/still driving/);
    expect(v?.text).toMatch(/^11-hour driving limit: drove/);
    expect(r.explain.headline).not.toMatch(/DRIVE 11|DRIVE_11/);
    expect(r.explain.reasons.find((x) => x.code === "DRIVE_LIMIT_REACHED")?.cfr).toBe("49 CFR 395.3(a)(3)(i)");
  });

  it("cycle exhaustion and restart-complete reasons", () => {
    const day = ["ON 45m", "D 4h", "ON 30m", "D 3.5h"];
    const items = ["OFF 34h", ...Array.from({ length: 7 }, () => [...day, "OFF 15.25h"]).flat(), ...day];
    const r = run(log(START, TZ, items), { config: { restart34Enabled: false } });
    expect(r.explain.reasons.find((x) => x.code === "CYCLE_EXHAUSTED")?.text).toMatch(/restart disabled/);
    const rested = run(log(START, TZ, ["ON 2h", "OFF 40h"]));
    expect(rested.explain.reasons.map((x) => x.code)).toEqual(expect.arrayContaining(["RESTING", "RESET_COMPLETE", "RESTART_COMPLETE"]));
  });

  it("is a pure function of the result (re-running gives the same explanation)", () => {
    const r = run(log(START, TZ, ["OFF 34h", "D 5h", "SB 7h", "D 5h", "OFF 3h", "D 1h"]));
    const { explain, ...rest } = r;
    expect(explainHos(rest)).toEqual(explain);
  });
});
