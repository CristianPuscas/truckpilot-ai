import { describe, expect, it } from "vitest";

import { defaultReportRange, rangeDays, reportRangeSchema, resolveReportRange } from "../reports";

describe("report date range", () => {
  it("defaults to the last 30 local days including today", () => {
    expect(defaultReportRange("2026-12-22")).toEqual({ from: "2026-11-23", to: "2026-12-22" });
    expect(rangeDays(defaultReportRange("2026-03-15"))).toBe(30);
    expect(resolveReportRange({}, "2026-12-22", 366)).toEqual({
      range: { from: "2026-11-23", to: "2026-12-22" },
      error: null,
    });
  });

  it("accepts a valid range (also from = to)", () => {
    expect(resolveReportRange({ from: "2026-03-01", to: "2026-03-01" }, "2026-12-22", 366).range).toEqual({
      from: "2026-03-01",
      to: "2026-03-01",
    });
    expect(resolveReportRange({ from: ["2026-03-01"], to: ["2026-03-31"] }, "2026-12-22", 366).error).toBeNull();
  });

  it("rejects bad dates, reversed ranges and too-long ranges with a message", () => {
    expect(resolveReportRange({ from: "2026-02-30", to: "2026-03-01" }, "2026-12-22", 366).error).toMatch(/real calendar date/);
    expect(resolveReportRange({ from: "03/01/2026", to: "2026-03-01" }, "2026-12-22", 366).error).toMatch(/YYYY-MM-DD/);
    expect(resolveReportRange({ from: "2026-03-02", to: "2026-03-01" }, "2026-12-22", 366).error).toMatch(/on or before/);
    expect(resolveReportRange({ from: "2026-01-01", to: "2026-04-03" }, "2026-12-22", 92).error).toMatch(/at most 92 days/);
    expect(resolveReportRange({ from: "2026-01-01" }, "2026-12-22", 366).error).not.toBeNull();
    expect(reportRangeSchema(92).safeParse({ from: "2026-01-01", to: "2026-04-02" }).success).toBe(true);
  });
});
