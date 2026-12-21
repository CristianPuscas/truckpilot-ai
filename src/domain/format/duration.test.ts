import { describe, expect, it } from "vitest";

import { formatDuration, formatDurationClock, formatHours } from "./duration";

describe("formatDurationClock", () => {
  it.each([
    [0, "0:00"],
    [5, "0:05"],
    [59, "0:59"],
    [60, "1:00"],
    [630, "10:30"],
    [660, "11:00"],
    [1500, "25:00"],
    [4200, "70:00"],
  ])("%i min → %s", (min, expected) => {
    expect(formatDurationClock(min)).toBe(expected);
  });

  it("rounds fractional minutes", () => {
    expect(formatDurationClock(59.5)).toBe("1:00");
    expect(formatDurationClock(0.4)).toBe("0:00");
  });

  it("clamps negatives unless allowed", () => {
    expect(formatDurationClock(-30)).toBe("0:00");
    expect(formatDurationClock(-90, { allowNegative: true })).toBe("-1:30");
  });

  it("rejects non-finite input", () => {
    expect(() => formatDurationClock(Number.NaN)).toThrow(RangeError);
    expect(() => formatDurationClock(Infinity)).toThrow(RangeError);
  });
});

describe("formatDuration", () => {
  it.each([
    [0, "0m"],
    [45, "45m"],
    [60, "1h"],
    [600, "10h"],
    [630, "10h 30m"],
    [2041, "34h 1m"],
  ])("%i min → %s", (min, expected) => {
    expect(formatDuration(min)).toBe(expected);
  });

  it("supports negative values when allowed", () => {
    expect(formatDuration(-75, { allowNegative: true })).toBe("-1h 15m");
    expect(formatDuration(-75)).toBe("0m");
  });
});

describe("formatHours", () => {
  it("formats with one decimal", () => {
    expect(formatHours(12.25)).toBe("12.3 h");
    expect(formatHours(0)).toBe("0.0 h");
    expect(formatHours(1234.5)).toBe("1,234.5 h");
  });
});
