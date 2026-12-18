import { describe, expect, it } from "vitest";

import { isValidTimeZone, listParamsSchema, pageRange, timeZoneSchema } from "../common";
import { companySettingsSchema, type CompanySettingsInput } from "../settings";

const VALID: CompanySettingsInput = {
  companyName: "DEMO — Acme Freight (fictitious)",
  usdotNumber: "",
  mcNumber: "",
  homeTerminalTimezone: "America/Chicago",
  homeTerminalAddress: "",
  hosCycleRule: "us_70_8",
  hosDayStartTime: "00:00",
  hosSplitSleeperEnabled: true,
  hosRestart34Enabled: true,
  hosAdverseDrivingEnabled: false,
  hosShortHaulEnabled: false,
  hosBigDay16hEnabled: false,
  hosWarnDriveMin: 60,
  hosWarnShiftMin: 60,
  hosWarnBreakMin: 30,
  hosWarnCycleMin: 120,
  docExpiryAlertDays: 30,
  cdlExpiryAlertDays: 60,
  requireIndependentCorrectionReview: true,
  planningAvgSpeedMph: 50,
  aiEnabled: true,
};

describe("timezone validation", () => {
  it.each(["America/Chicago", "America/New_York", "America/Phoenix", "Pacific/Honolulu", "Europe/Kyiv", "UTC"])(
    "accepts IANA zone %s",
    (tz) => {
      expect(isValidTimeZone(tz)).toBe(true);
      expect(timeZoneSchema.safeParse(tz).success).toBe(true);
    },
  );

  it.each(["", "Central", "America/Atlantis", "Mars/Olympus_Mons", "CST6CDT; drop", "+05:00"])("rejects %j", (tz) => {
    expect(timeZoneSchema.safeParse(tz).success).toBe(false);
  });
});

describe("companySettingsSchema", () => {
  it("accepts defaults and normalizes optional text to null", () => {
    const r = companySettingsSchema.parse(VALID);
    expect(r.usdotNumber).toBeNull();
    expect(r.mcNumber).toBeNull();
    expect(r.homeTerminalAddress).toBeNull();
  });

  it("normalizes MC number and day start time", () => {
    const r = companySettingsSchema.parse({ ...VALID, mcNumber: "mc-123456", hosDayStartTime: "06:30:00" });
    expect(r.mcNumber).toBe("MC-123456");
    expect(r.hosDayStartTime).toBe("06:30");
  });

  it.each<[Partial<CompanySettingsInput>, keyof CompanySettingsInput]>([
    [{ companyName: "" }, "companyName"],
    [{ usdotNumber: "123456789" }, "usdotNumber"],
    [{ usdotNumber: "12a" }, "usdotNumber"],
    [{ mcNumber: "ABC" }, "mcNumber"],
    [{ homeTerminalTimezone: "Central Time" }, "homeTerminalTimezone"],
    [{ hosCycleRule: "us_80_8" as never }, "hosCycleRule"],
    [{ hosDayStartTime: "24:00" }, "hosDayStartTime"],
    [{ hosWarnDriveMin: 661 }, "hosWarnDriveMin"],
    [{ hosWarnShiftMin: -1 }, "hosWarnShiftMin"],
    [{ hosWarnBreakMin: 30.5 }, "hosWarnBreakMin"],
    [{ hosWarnCycleMin: 4201 }, "hosWarnCycleMin"],
    [{ docExpiryAlertDays: 0 }, "docExpiryAlertDays"],
    [{ cdlExpiryAlertDays: 366 }, "cdlExpiryAlertDays"],
    [{ planningAvgSpeedMph: 19.9 }, "planningAvgSpeedMph"],
    [{ planningAvgSpeedMph: 70.5 }, "planningAvgSpeedMph"],
    [{ planningAvgSpeedMph: 50.25 }, "planningAvgSpeedMph"],
    [{ planningAvgSpeedMph: Number.NaN }, "planningAvgSpeedMph"],
  ])("rejects %j", (patch, field) => {
    const r = companySettingsSchema.safeParse({ ...VALID, ...patch });
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.path[0])).toContain(field);
  });

  it("accepts one-decimal planning speeds", () => {
    expect(companySettingsSchema.safeParse({ ...VALID, planningAvgSpeedMph: 52.5 }).success).toBe(true);
    expect(companySettingsSchema.safeParse({ ...VALID, planningAvgSpeedMph: 50.1 }).success).toBe(true);
  });
});

describe("listParamsSchema / pageRange", () => {
  it("parses URL params with safe fallbacks", () => {
    expect(listParamsSchema.parse({ q: " smith ", page: "2", pageSize: "50", sort: "full_name.asc" })).toEqual({
      q: "smith",
      page: 2,
      pageSize: 50,
      sort: "full_name.asc",
    });
    expect(listParamsSchema.parse({ page: "-3", pageSize: "9999", sort: "drop table" })).toEqual({
      page: 1,
      pageSize: 25,
      sort: undefined,
    });
  });

  it("computes inclusive Supabase ranges", () => {
    expect(pageRange(1, 25)).toEqual({ from: 0, to: 24 });
    expect(pageRange(3, 10)).toEqual({ from: 20, to: 29 });
    expect(pageRange(0, 10)).toEqual({ from: 0, to: 9 });
  });
});
