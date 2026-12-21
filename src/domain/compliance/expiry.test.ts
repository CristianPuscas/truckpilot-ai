import { describe, expect, it } from "vitest";

import {
  addDays,
  calendarDateInTimeZone,
  daysBetween,
  describeExpiry,
  expiryState,
  isCalendarDate,
  shortExpiry,
} from "./expiry";

describe("daysBetween / addDays", () => {
  it("counts calendar days across months, years and leap days", () => {
    expect(daysBetween("2026-12-21", "2026-12-21")).toBe(0);
    expect(daysBetween("2026-12-21", "2027-01-01")).toBe(11);
    expect(daysBetween("2028-02-28", "2028-03-01")).toBe(2);
    expect(daysBetween("2027-01-01", "2026-12-31")).toBe(-1);
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
  });

  it("ignores DST (pure calendar arithmetic)", () => {
    expect(daysBetween("2026-03-07", "2026-03-09")).toBe(2);
    expect(daysBetween("2026-10-31", "2026-11-02")).toBe(2);
  });

  it("rejects invalid dates", () => {
    expect(isCalendarDate("2026-02-30")).toBe(false);
    expect(isCalendarDate("2026-13-01")).toBe(false);
    expect(isCalendarDate("12/21/2026")).toBe(false);
    expect(isCalendarDate("2028-02-29")).toBe(true);
    expect(() => daysBetween("2026-02-30", "2026-03-01")).toThrow(RangeError);
  });
});

describe("expiryState", () => {
  const today = "2026-12-21";

  it("is expired strictly before today", () => {
    expect(expiryState("2026-12-20", today, 60)).toEqual({ state: "expired", daysRemaining: -1 });
    expect(expiryState("2025-01-01", today, 60)?.state).toBe("expired");
  });

  it("is expiring from today up to and including the threshold", () => {
    expect(expiryState("2026-12-21", today, 60)).toEqual({ state: "expiring", daysRemaining: 0 });
    expect(expiryState(addDays(today, 60), today, 60)).toEqual({ state: "expiring", daysRemaining: 60 });
  });

  it("is valid after the threshold", () => {
    expect(expiryState(addDays(today, 61), today, 60)).toEqual({ state: "valid", daysRemaining: 61 });
    expect(expiryState(addDays(today, 31), today, 30)?.state).toBe("valid");
  });

  it("a zero threshold only flags the expiry day itself", () => {
    expect(expiryState(today, today, 0)?.state).toBe("expiring");
    expect(expiryState(addDays(today, 1), today, 0)?.state).toBe("valid");
  });

  it("returns null without a date and rejects bad thresholds", () => {
    expect(expiryState(null, today, 30)).toBeNull();
    expect(expiryState(undefined, today, 30)).toBeNull();
    expect(expiryState("", today, 30)).toBeNull();
    expect(() => expiryState(today, today, -1)).toThrow(RangeError);
    expect(() => expiryState(today, today, Number.NaN)).toThrow(RangeError);
  });
});

describe("calendarDateInTimeZone", () => {
  it("uses the local calendar date of the given zone", () => {
    const instant = new Date("2026-12-22T03:30:00Z"); // 21:30 Dec 21 in Chicago
    expect(calendarDateInTimeZone(instant, "America/Chicago")).toBe("2026-12-21");
    expect(calendarDateInTimeZone(instant, "UTC")).toBe("2026-12-22");
    expect(calendarDateInTimeZone(instant, "Asia/Tokyo")).toBe("2026-12-22");
  });

  it("feeds expiryState consistently around midnight", () => {
    const instant = new Date("2026-12-22T05:59:00Z"); // 23:59 Dec 21 in Chicago
    const today = calendarDateInTimeZone(instant, "America/Chicago");
    expect(expiryState("2026-12-21", today, 60)?.state).toBe("expiring");
  });
});

describe("describeExpiry / shortExpiry", () => {
  it("formats every branch", () => {
    expect(describeExpiry({ state: "expired", daysRemaining: -1 })).toBe("Expired yesterday");
    expect(describeExpiry({ state: "expired", daysRemaining: -5 })).toBe("Expired 5 days ago");
    expect(describeExpiry({ state: "expiring", daysRemaining: 0 })).toBe("Expires today");
    expect(describeExpiry({ state: "expiring", daysRemaining: 1 })).toBe("Expires tomorrow");
    expect(describeExpiry({ state: "valid", daysRemaining: 400 })).toBe("Expires in 400 days");
    expect(shortExpiry({ state: "expired", daysRemaining: -5 })).toBe("5d ago");
    expect(shortExpiry({ state: "expiring", daysRemaining: 0 })).toBe("today");
    expect(shortExpiry({ state: "valid", daysRemaining: 90 })).toBe("90d");
  });
});
