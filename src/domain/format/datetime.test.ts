import { describe, expect, it } from "vitest";

import {
  formatCalendarDate,
  formatInTz,
  formatRelative,
  isValidTimeZone,
  timeZoneAbbreviation,
  toDate,
} from "./datetime";

// 2026-12-18T20:05:00Z = 14:05 CST (America/Chicago, UTC-6 in winter)
const WINTER = "2026-12-18T20:05:00Z";
// 2026-07-04T17:30:00Z = 12:30 CDT (UTC-5), 10:30 PDT
const SUMMER = "2026-07-04T17:30:00Z";

describe("formatInTz", () => {
  it("formats in the requested IANA zone", () => {
    expect(formatInTz(WINTER, "America/Chicago", "datetime")).toBe(
      "Dec 18, 2026, 2:05 PM",
    );
    expect(formatInTz(WINTER, "America/Chicago", "time24")).toBe("14:05");
    expect(formatInTz(WINTER, "UTC", "time24")).toBe("20:05");
  });

  it("handles DST correctly", () => {
    expect(formatInTz(SUMMER, "America/Chicago", "time24")).toBe("12:30");
    expect(formatInTz(SUMMER, "America/Los_Angeles", "time24")).toBe("10:30");
  });

  it("crosses the local date boundary", () => {
    // 03:00Z on Dec 19 is still Dec 18 in Chicago.
    expect(formatInTz("2026-12-19T03:00:00Z", "America/Chicago", "date")).toBe(
      "Dec 18, 2026",
    );
  });

  it("supports all styles", () => {
    expect(formatInTz(WINTER, "America/New_York", "date")).toBe("Dec 18, 2026");
    expect(formatInTz(WINTER, "America/New_York", "time")).toBe("3:05 PM");
    expect(formatInTz(WINTER, "America/New_York", "short")).toBe(
      "Dec 18, 3:05 PM",
    );
    expect(formatInTz(WINTER, "America/New_York", "datetime24")).toBe(
      "12/18/2026, 15:05",
    );
  });

  it("accepts Date and epoch ms", () => {
    const d = new Date(WINTER);
    expect(formatInTz(d, "UTC", "time24")).toBe("20:05");
    expect(formatInTz(d.getTime(), "UTC", "time24")).toBe("20:05");
  });

  it("rejects invalid zones and dates", () => {
    expect(() => formatInTz(WINTER, "Mars/Olympus")).toThrow(RangeError);
    expect(() => formatInTz("not a date", "UTC")).toThrow(RangeError);
  });
});

describe("timezone helpers", () => {
  it("validates IANA names", () => {
    expect(isValidTimeZone("America/Chicago")).toBe(true);
    expect(isValidTimeZone("Nope/Nowhere")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
  });

  it("returns the abbreviation at that instant", () => {
    expect(timeZoneAbbreviation(WINTER, "America/Chicago")).toBe("CST");
    expect(timeZoneAbbreviation(SUMMER, "America/Chicago")).toBe("CDT");
  });

  it("toDate throws on invalid input", () => {
    expect(() => toDate("garbage")).toThrow(RangeError);
  });
});

describe("formatCalendarDate", () => {
  it("does not shift calendar dates through a timezone", () => {
    expect(formatCalendarDate("2026-12-18")).toBe("Dec 18, 2026");
    expect(formatCalendarDate("2026-01-01", "short")).toBe("Jan 1");
    expect(formatCalendarDate("2026-12-18", "weekday")).toBe("Fri, Dec 18");
  });

  it("rejects non-ISO input", () => {
    expect(() => formatCalendarDate("12/18/2026")).toThrow(RangeError);
  });
});

describe("formatRelative", () => {
  const now = "2026-12-18T12:00:00Z";
  it.each([
    ["2026-12-18T11:59:30Z", "just now"],
    ["2026-12-18T11:55:00Z", "5 min. ago"],
    ["2026-12-18T10:00:00Z", "2 hr. ago"],
    ["2026-12-17T12:00:00Z", "yesterday"],
    ["2026-12-11T12:00:00Z", "last wk."],
    ["2026-12-18T14:00:00Z", "in 2 hr."],
  ])("%s → %s", (ts, expected) => {
    expect(formatRelative(ts, now)).toBe(expected);
  });
});
