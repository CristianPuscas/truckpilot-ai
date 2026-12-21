import { describe, expect, it } from "vitest";

import { addDays, calendarDateInTimeZone, expiryState } from "@/domain/compliance/expiry";

import { toComplianceDate, toStatusChange } from "./view-model";

/**
 * Fleet compliance dates use the same expiry rule as drivers
 * (`@/domain/compliance/expiry`, mirroring v_compliance_expirations):
 * expired before company-timezone "today", expiring within
 * doc_expiry_alert_days (the due date itself counts as expiring), else valid.
 */
describe("toComplianceDate (fleet)", () => {
  const ctx = { today: "2026-12-21", alertDays: 30 };

  it("is empty when there is no date", () => {
    expect(toComplianceDate(null, ctx)).toEqual({ date: null, label: null, state: null, daysRemaining: null });
  });

  it("mirrors v_compliance_expirations at the boundaries", () => {
    expect(toComplianceDate("2026-12-20", ctx)).toMatchObject({ state: "expired", daysRemaining: -1 });
    expect(toComplianceDate("2026-12-21", ctx)).toMatchObject({ state: "expiring", daysRemaining: 0 });
    expect(toComplianceDate(addDays(ctx.today, 30), ctx)).toMatchObject({ state: "expiring", daysRemaining: 30 });
    expect(toComplianceDate(addDays(ctx.today, 31), ctx)).toMatchObject({ state: "valid", daysRemaining: 31 });
  });

  it("follows the company threshold", () => {
    expect(toComplianceDate(addDays(ctx.today, 45), { ...ctx, alertDays: 60 }).state).toBe("expiring");
    expect(toComplianceDate(addDays(ctx.today, 1), { ...ctx, alertDays: 0 }).state).toBe("valid");
  });

  it("agrees with the shared rule used for drivers", () => {
    for (let offset = -40; offset <= 40; offset += 1) {
      const date = addDays(ctx.today, offset);
      const shared = expiryState(date, ctx.today, ctx.alertDays);
      const fleet = toComplianceDate(date, ctx);
      expect({ state: fleet.state, daysRemaining: fleet.daysRemaining }).toEqual(shared);
    }
  });

  it("uses the company-timezone calendar date as today", () => {
    const instant = new Date("2026-12-22T03:30:00Z"); // 21:30 on Dec 21 in Chicago
    const today = calendarDateInTimeZone(instant, "America/Chicago");
    expect(toComplianceDate("2026-12-21", { today, alertDays: 30 }).state).toBe("expiring");
    const utcToday = calendarDateInTimeZone(instant, "UTC");
    expect(toComplianceDate("2026-12-21", { today: utcToday, alertDays: 30 }).state).toBe("expired");
  });
});

describe("toStatusChange (fleet)", () => {
  it("is null without a reason", () => {
    expect(toStatusChange({ statusReason: null, statusChangedAt: "2026-12-21T15:05:00Z" }, "America/Chicago")).toBeNull();
  });

  it("formats when the status changed in the company timezone", () => {
    const view = toStatusChange({ statusReason: "Brake job", statusChangedAt: "2026-12-21T15:05:00Z" }, "America/Chicago");
    expect(view?.reason).toBe("Brake job");
    // 15:05 UTC is 9:05 AM in Chicago (ICU may use a narrow no-break space before AM).
    expect(view?.changedAtLabel).toMatch(/^Dec 21, 2026, 9:05\sAM$/);
  });

  it("keeps the reason when the time is missing", () => {
    expect(toStatusChange({ statusReason: "Brake job", statusChangedAt: null }, "UTC")).toEqual({
      reason: "Brake job",
      changedAtLabel: null,
    });
  });
});
