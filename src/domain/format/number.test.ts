import { describe, expect, it } from "vitest";

import {
  formatMiles,
  formatMoney,
  formatNumber,
  formatPercent,
  formatRatePerMile,
} from "./number";

describe("formatMoney", () => {
  it("formats integer cents as USD", () => {
    expect(formatMoney(0)).toBe("$0.00");
    expect(formatMoney(123456)).toBe("$1,234.56");
    expect(formatMoney(-2500)).toBe("-$25.00");
    expect(formatMoney(BigInt(99))).toBe("$0.99");
  });

  it("supports whole-dollar output", () => {
    expect(formatMoney(123456, { whole: true })).toBe("$1,235");
  });

  it("rejects fractional cents and non-finite input", () => {
    expect(() => formatMoney(10.5)).toThrow(RangeError);
    expect(() => formatMoney(Number.NaN)).toThrow(RangeError);
  });
});

describe("formatMiles", () => {
  it("formats with at most one decimal", () => {
    expect(formatMiles(0)).toBe("0 mi");
    expect(formatMiles(1234.56)).toBe("1,234.6 mi");
    expect(formatMiles("812.0")).toBe("812 mi");
    expect(formatMiles(42.25, { unit: false })).toBe("42.3");
  });

  it("rejects invalid input", () => {
    expect(() => formatMiles("abc")).toThrow(RangeError);
  });
});

describe("formatRatePerMile", () => {
  it("computes the rate", () => {
    expect(formatRatePerMile(250000, 1000)).toBe("$2.50/mi");
  });
  it("returns null for zero miles", () => {
    expect(formatRatePerMile(250000, 0)).toBeNull();
  });
});

describe("formatNumber / formatPercent", () => {
  it("formats integers with grouping", () => {
    expect(formatNumber(12345)).toBe("12,345");
    expect(formatNumber(0)).toBe("0");
  });
  it("formats ratios as percent", () => {
    expect(formatPercent(0.1234)).toBe("12.3%");
    expect(formatPercent(1)).toBe("100%");
  });
});
