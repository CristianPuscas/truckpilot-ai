import { describe, expect, it } from "vitest";

import { H, log, MIN, run } from "../hos/__tests__/fixtures";
import {
  assessLoadFeasibility,
  estimateDriveMinutes,
  feasibilityHosFromResult,
  type FeasibilityHos,
} from "./feasibility";

const NOW = Date.UTC(2026, 11, 22, 15, 0);
const LIMITS = { driveMin: 660, windowMin: 840, breakAfterDrivingMin: 480, breakMin: 30 };

/** A driver part-way through a shift: drive/shift/cycle remaining as given. */
function hos(over: Partial<Omit<FeasibilityHos, "clocks">> & { clocks?: Partial<FeasibilityHos["clocks"]> } = {}): FeasibilityHos {
  const clocks = {
    driveRemainingMin: 660,
    shiftRemainingMin: 840,
    breakRemainingMin: 480,
    cycleRemainingMin: 4200,
    availableDrivingNowMin: 660,
    availableBeforeBreakMin: 480,
    ...over.clocks,
  };
  return {
    hasData: true,
    nowMs: NOW,
    shiftRunning: false,
    tenHourResetAt: NOW + 10 * H,
    restart34At: NOW + 34 * H,
    cycleLimitMin: 4200,
    cycleProjection: [],
    limits: LIMITS,
    ...over,
    clocks: {
      ...clocks,
      availableDrivingNowMin:
        over.clocks?.availableDrivingNowMin ??
        Math.min(clocks.driveRemainingMin, clocks.shiftRemainingMin, clocks.cycleRemainingMin),
    },
  };
}

describe("estimateDriveMinutes", () => {
  it("is miles ÷ mph, rounded up to the minute", () => {
    expect(estimateDriveMinutes(500, 50)).toBe(600);
    expect(estimateDriveMinutes(50, 50)).toBe(60);
    expect(estimateDriveMinutes(1, 50)).toBe(2); // 1.2 min → 2
    expect(estimateDriveMinutes(550, 50)).toBe(660);
    expect(estimateDriveMinutes(550.1, 50)).toBe(661);
    expect(estimateDriveMinutes(0, 50)).toBe(0);
  });

  it("rejects a non-positive speed", () => {
    expect(() => estimateDriveMinutes(100, 0)).toThrow(RangeError);
  });
});

describe("assessLoadFeasibility — no estimate", () => {
  it("needs miles", () => {
    const r = assessLoadFeasibility({ miles: null, avgSpeedMph: 50, pickupAt: NOW, hos: hos() });
    expect(r).toMatchObject({ status: "unknown", reason: "no_miles", estimate: true, estimatedDriveMin: null });
  });

  it("needs HOS data for the driver", () => {
    const r = assessLoadFeasibility({ miles: 100, avgSpeedMph: 50, pickupAt: NOW, hos: hos({ hasData: false }) });
    expect(r).toMatchObject({ status: "unknown", reason: "no_hos_data", estimatedDriveMin: 120 });
    expect(assessLoadFeasibility({ miles: 100, avgSpeedMph: 50, pickupAt: NOW, hos: null }).reason).toBe("no_hos_data");
  });
});

describe("assessLoadFeasibility — single shift boundaries", () => {
  const driver = hos({ clocks: { driveRemainingMin: 300, shiftRemainingMin: 400 }, shiftRunning: true });

  it("estimate equal to the hours available now is Sufficient", () => {
    const r = assessLoadFeasibility({ miles: 250, avgSpeedMph: 50, pickupAt: NOW, hos: driver }); // 300 min
    expect(r.status).toBe("sufficient");
    expect(r.label).toBe("Sufficient");
    expect(r.estimatedDriveMin).toBe(300);
    expect(r.availableNowMin).toBe(300);
  });

  it("one minute more than available now needs a reset; it completes before a later pickup", () => {
    const r = assessLoadFeasibility({ miles: 250.1, avgSpeedMph: 50, pickupAt: NOW + 12 * H, hos: driver }); // 301 min
    expect(r.status).toBe("needs_reset");
    expect(r.label).toBe("Needs reset before pickup");
    expect(r.reset).toEqual({ kind: "10h_reset", at: NOW + 10 * H });
    expect(r.limitedBy).toBe("shift");
    expect(r.shiftAvailableAtPickupMin).toBe(660);
  });

  it("reset completing exactly at pickup counts", () => {
    const r = assessLoadFeasibility({ miles: 400, avgSpeedMph: 50, pickupAt: NOW + 10 * H, hos: driver });
    expect(r.status).toBe("needs_reset");
  });

  it("reset completing one minute after pickup is Insufficient, with the time it becomes feasible", () => {
    const r = assessLoadFeasibility({ miles: 400, avgSpeedMph: 50, pickupAt: NOW + 10 * H - MIN, hos: driver });
    expect(r.status).toBe("insufficient");
    expect(r.reset).toEqual({ kind: "10h_reset", at: NOW + 10 * H });
  });

  it("the 14-hour window keeps elapsing until pickup", () => {
    // 300 min drive left but only 400 min of window: pickup in 3 h leaves 220 min of window.
    const r = assessLoadFeasibility({ miles: 200, avgSpeedMph: 50, pickupAt: NOW + 3 * H, hos: driver }); // 240 min
    expect(r.status).toBe("insufficient");
    expect(r.shiftAvailableAtPickupMin).toBe(220);
    expect(r.limitedBy).toBe("shift");
    expect(r.reset?.kind).toBe("10h_reset");
  });

  it("an idle window (no running shift) does not elapse", () => {
    const idle = hos({ clocks: { driveRemainingMin: 300, shiftRemainingMin: 400 }, shiftRunning: false });
    const r = assessLoadFeasibility({ miles: 200, avgSpeedMph: 50, pickupAt: NOW + 3 * H, hos: idle });
    expect(r.status).toBe("sufficient");
  });

  it("a past pickup is evaluated at now", () => {
    const r = assessLoadFeasibility({ miles: 250, avgSpeedMph: 50, pickupAt: NOW - 5 * H, hos: driver });
    expect(r.status).toBe("sufficient");
    expect(r.pickupAt).toBe(NOW);
  });

  it("flags the 30-minute break when the leg is longer than the break clock", () => {
    const tired = hos({ clocks: { breakRemainingMin: 60 } });
    expect(assessLoadFeasibility({ miles: 50, avgSpeedMph: 50, pickupAt: NOW, hos: tired }).breakNeeded).toBe(false); // 60 min
    expect(assessLoadFeasibility({ miles: 51, avgSpeedMph: 50, pickupAt: NOW, hos: tired }).breakNeeded).toBe(true); // 62 min
    // Resting ≥ 30 min before pickup resets the break counter.
    expect(assessLoadFeasibility({ miles: 51, avgSpeedMph: 50, pickupAt: NOW + 30 * MIN, hos: tired }).breakNeeded).toBe(
      false,
    );
  });
});

describe("assessLoadFeasibility — cycle", () => {
  it("multi-shift trips are checked against the cycle total", () => {
    const r = assessLoadFeasibility({ miles: 1500, avgSpeedMph: 50, pickupAt: NOW, hos: hos() }); // 1800 min
    expect(r.status).toBe("sufficient");
    expect(r.shiftsNeeded).toBe(3);
    expect(r.breakNeeded).toBe(true);
  });

  it("cycle exactly equal to the trip is Sufficient; one minute short needs the restart", () => {
    const low = hos({ clocks: { cycleRemainingMin: 600 } });
    expect(assessLoadFeasibility({ miles: 500, avgSpeedMph: 50, pickupAt: NOW, hos: low }).status).toBe("sufficient");
    const short = hos({ clocks: { cycleRemainingMin: 599 } });
    const now = assessLoadFeasibility({ miles: 500, avgSpeedMph: 50, pickupAt: NOW, hos: short });
    expect(now.status).toBe("insufficient");
    expect(now.limitedBy).toBe("cycle");
    expect(now.reset).toEqual({ kind: "34h_restart", at: NOW + 34 * H });
    const later = assessLoadFeasibility({ miles: 500, avgSpeedMph: 50, pickupAt: NOW + 40 * H, hos: short });
    expect(later.status).toBe("needs_reset");
    expect(later.reset?.kind).toBe("34h_restart");
    expect(later.cycleAvailableAtPickupMin).toBe(4200);
  });

  it("hours regained at a day start count before the restart", () => {
    const short = hos({
      clocks: { cycleRemainingMin: 100 },
      cycleProjection: [
        { dayStartsAt: NOW + 9 * H, availableAtDayStartMin: 300 },
        { dayStartsAt: NOW + 33 * H, availableAtDayStartMin: 900 },
      ],
    });
    const r = assessLoadFeasibility({ miles: 250, avgSpeedMph: 50, pickupAt: NOW + 20 * H, hos: short }); // 300 min
    expect(r.status).toBe("needs_reset");
    expect(r.limitedBy).toBe("cycle");
    expect(r.reset).toEqual({ kind: "cycle_day_start", at: NOW + 9 * H });
    const r2 = assessLoadFeasibility({ miles: 600, avgSpeedMph: 50, pickupAt: NOW + 20 * H, hos: short }); // 720 min
    expect(r2.status).toBe("insufficient");
    expect(r2.reset).toEqual({ kind: "cycle_day_start", at: NOW + 33 * H });
  });

  it("without 34-hour restarts and with no roll-off, nothing helps", () => {
    const stuck = hos({ clocks: { cycleRemainingMin: 0 }, restart34At: null });
    const r = assessLoadFeasibility({ miles: 100, avgSpeedMph: 50, pickupAt: NOW, hos: stuck });
    expect(r.status).toBe("insufficient");
    expect(r.reset).toBeNull();
  });

  it("a trip longer than the whole cycle is never feasible", () => {
    const r = assessLoadFeasibility({ miles: 4000, avgSpeedMph: 50, pickupAt: NOW, hos: hos() }); // 4800 > 4200
    expect(r.status).toBe("insufficient");
    expect(r.reset).toBeNull();
  });
});

describe("feasibilityHosFromResult (engine output)", () => {
  it("a rested driver has a full shift: 500 mi at 50 mph is Sufficient", () => {
    const l = log("2026-12-14T06:00", "America/Chicago", ["OFF 34h", "ON 30m"]);
    const result = run(l);
    const input = feasibilityHosFromResult(result);
    expect(input.hasData).toBe(true);
    expect(input.clocks.driveRemainingMin).toBe(660);
    const r = assessLoadFeasibility({ miles: 500, avgSpeedMph: 50, pickupAt: l.end + H, hos: input });
    expect(r.status).toBe("sufficient");
  });

  it("after 10 h of driving the driver needs the 10-hour reset before a next-day pickup", () => {
    const l = log("2026-12-14T06:00", "America/Chicago", ["OFF 34h", "ON 30m", "D 5h", "OFF 30m", "D 5h"]);
    const input = feasibilityHosFromResult(run(l));
    expect(input.clocks.driveRemainingMin).toBe(60);
    const soon = assessLoadFeasibility({ miles: 300, avgSpeedMph: 50, pickupAt: l.end + H, hos: input });
    expect(soon.status).toBe("insufficient");
    expect(soon.reset?.kind).toBe("10h_reset");
    const tomorrow = assessLoadFeasibility({ miles: 300, avgSpeedMph: 50, pickupAt: l.end + 12 * H, hos: input });
    expect(tomorrow.status).toBe("needs_reset");
    expect(tomorrow.reset?.at).toBe(l.end + 10 * H);
  });

  it("no events → no estimate", () => {
    const input = feasibilityHosFromResult(run({ events: [], end: Date.UTC(2026, 11, 20) }));
    expect(input.hasData).toBe(false);
    expect(assessLoadFeasibility({ miles: 100, avgSpeedMph: 50, pickupAt: 0, hos: input }).status).toBe("unknown");
  });
});
