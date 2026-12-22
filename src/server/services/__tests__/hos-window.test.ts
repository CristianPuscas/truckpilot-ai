import { describe, expect, it } from "vitest";

import { computeHos, DEFAULT_HOS_CONFIG, type DutyEventInput, type HosResult } from "@/domain/hos";

import {
  annotateHosResult,
  computeHosForWindow,
  cycleWindowCovered,
  historyCoverageStart,
  hosInputWindowDays,
  hosInputWindowStart,
  trailingSegmentImplausible,
  trailingWorkSegmentMin,
  TRAILING_SEGMENT_PLAUSIBLE_MIN,
} from "../hos-window";

const M = 60_000;
const H = 60 * M;
const D = 24 * H;
const NOW = Date.parse("2026-12-21T20:00:00Z");
const TZ = "America/Chicago";
const iso = (ms: number) => new Date(ms).toISOString();

let seq = 0;
const e = (status: DutyEventInput["status"], at: number): DutyEventInput => ({ id: `w${++seq}`, status, startedAt: at });

/** 9 consecutive 13-hour days (cycle violation on the last days), off since. */
function cycleLog(): DutyEventInput[] {
  const out: DutyEventInput[] = [e("off_duty", NOW - 12 * D)];
  for (let k = 9; k >= 1; k -= 1) {
    const s = NOW - k * D - 3 * H;
    out.push(e("on_duty_not_driving", s), e("driving", s + H), e("off_duty", s + 6 * H), e("driving", s + 6.5 * H));
    out.push(e("on_duty_not_driving", s + 12 * H), e("off_duty", s + 13 * H));
  }
  return out;
}

const run = (events: DutyEventInput[], now = NOW): HosResult =>
  computeHos({ events, now, timezone: TZ, config: DEFAULT_HOS_CONFIG });

describe("input window", () => {
  it("is reporting days + cycle days + 1", () => {
    expect(hosInputWindowDays({ cycle: "us_70_8" })).toBe(17);
    expect(hosInputWindowDays({ cycle: "us_60_7" })).toBe(16);
    expect(hosInputWindowStart(NOW, { cycle: "us_70_8" })).toBe(NOW - 17 * D);
    // Unknown cycle values fall back to 70/8.
    expect(hosInputWindowDays({ cycle: "nope" as "us_70_8" })).toBe(17);
  });

  it("coverage starts at the earliest loaded event only when older events were cut off", () => {
    const ws = NOW - 17 * D;
    expect(historyCoverageStart([], ws)).toBeNull();
    expect(historyCoverageStart([{ started_at: iso(ws + H) }], ws)).toBeNull();
    expect(historyCoverageStart([{ started_at: iso(ws + H) }, { started_at: iso(ws - H) }], ws)).toBe(ws - H);
  });

  it("a cycle window is covered when it starts after the coverage start or after a restart in the data", () => {
    const t = NOW - 2 * D;
    expect(cycleWindowCovered(t, null, { cycle: "us_70_8" }, null)).toBe(true);
    expect(cycleWindowCovered(t, t - 8 * D - H, { cycle: "us_70_8" }, null)).toBe(true);
    expect(cycleWindowCovered(t, t - 8 * D, { cycle: "us_70_8" }, null)).toBe(false);
    expect(cycleWindowCovered(t, t - 7 * D - H, { cycle: "us_60_7" }, null)).toBe(true);
    expect(cycleWindowCovered(t, t - 3 * D, { cycle: "us_70_8" }, t - D)).toBe(true); // restart inside the data
    expect(cycleWindowCovered(t, t - 3 * D, { cycle: "us_70_8" }, t + D)).toBe(false); // restart after the violation
    expect(cycleWindowCovered(t, t - 3 * D, { cycle: "us_70_8" }, t - 4 * D)).toBe(false); // restart before coverage
  });
});

describe("annotateHosResult", () => {
  it("withholds a cycle violation whose window the loaded history does not cover", () => {
    const r = run(cycleLog());
    const cyc = r.violations.filter((v) => v.rule === "CYCLE_70_8");
    expect(cyc.length).toBeGreaterThan(0);
    const firstStart = Date.parse(cyc[0]!.startedAt);
    const a = annotateHosResult(r, { nowMs: NOW, coverageStartMs: firstStart - 2 * D, config: { cycle: "us_70_8" } });
    expect(a.violations.filter((v) => v.rule === "CYCLE_70_8")).toHaveLength(0);
    expect(a.explain.reasons.filter((r) => r.code === "VIOLATION")).toHaveLength(a.violations.length);
    const dq = a.dataQuality.find((d) => d.code === "insufficient_history" && /not reported/.test(d.message));
    expect(dq?.severity).toBe("warning");
    expect(dq?.eventIds.length).toBeGreaterThan(0);
    // Other rules are untouched.
    expect(a.violations).toEqual(r.violations.filter((v) => v.rule !== "CYCLE_70_8"));
  });

  it("keeps the result untouched when everything is covered", () => {
    const events = cycleLog();
    const r = run(events);
    expect(annotateHosResult(r, { nowMs: NOW, coverageStartMs: null, config: { cycle: "us_70_8" } })).toBe(r);
    expect(computeHosForWindow({ events, now: NOW, timezone: TZ, config: DEFAULT_HOS_CONFIG }, [])).toEqual(r);
  });

  it("downgrades the alert level when the only violations were withheld", () => {
    const r = run(cycleLog());
    const onlyCycle: HosResult = { ...r, alertLevel: "violation", violations: r.violations.filter((v) => v.rule === "CYCLE_70_8") };
    const opts = { nowMs: NOW, coverageStartMs: NOW, config: { cycle: "us_70_8" as const } };
    expect(annotateHosResult({ ...onlyCycle, canDrive: false }, opts).alertLevel).toBe("out_of_hours");
    expect(annotateHosResult({ ...onlyCycle, canDrive: true, warnings: [] }, opts).alertLevel).toBe("ok");
    expect(
      annotateHosResult(
        { ...onlyCycle, canDrive: true, warnings: [{ code: "DRIVE_LOW", kind: "threshold", message: "x", clock: "drive", remainingMin: 10, thresholdMin: 60 }] },
        opts,
      ).alertLevel,
    ).toBe("warning");
  });

  it("flags an open driving / on-duty segment longer than the 14-hour window", () => {
    const longDrive = run([e("off_duty", NOW - 3 * D), e("driving", NOW - 20 * H)]);
    expect(trailingWorkSegmentMin(longDrive, NOW)).toBe(20 * 60);
    expect(trailingSegmentImplausible(longDrive, NOW)).toBe(true);
    const a = annotateHosResult(longDrive, { nowMs: NOW, coverageStartMs: null, config: { cycle: "us_70_8" } });
    expect(a.dataQuality.at(-1)).toMatchObject({ code: "log_possibly_incomplete", severity: "warning" });
    expect(a.dataQuality.at(-1)!.message).toMatch(/driving\) has had no later event for 20h 00m/);
    expect(a.violations).toEqual(longDrive.violations); // shown, not removed
    // The explanation is regenerated from the annotated result.
    expect(a.explain.reasons.some((r) => r.code === "DATA_QUALITY" && /may be incomplete/.test(r.text))).toBe(true);

    const longOn = run([e("off_duty", NOW - 3 * D), e("on_duty_not_driving", NOW - 15 * H)]);
    expect(annotateHosResult(longOn, { nowMs: NOW, coverageStartMs: null, config: { cycle: "us_70_8" } }).dataQuality.at(-1)!.message).toMatch(/on duty/);

    const live = run([e("off_duty", NOW - 3 * D), e("driving", NOW - TRAILING_SEGMENT_PLAUSIBLE_MIN * M)]);
    expect(trailingSegmentImplausible(live, NOW)).toBe(false);
    const off = run([e("off_duty", NOW - 3 * D)]);
    expect(trailingWorkSegmentMin(off, NOW)).toBeNull();
    expect(trailingWorkSegmentMin({ currentStatus: "driving", currentStatusSince: null }, NOW)).toBeNull();
  });
});
