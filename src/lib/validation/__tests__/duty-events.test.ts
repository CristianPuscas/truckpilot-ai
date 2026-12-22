import { describe, expect, it } from "vitest";

import { correctionRequestSchema, reviewCorrectionSchema } from "../corrections";
import {
  dutyEventFormSchema,
  localDateTimeToUtc,
  resolveDutyEventTime,
  utcToLocalInput,
} from "../duty-events";

const DRIVER = "d0000000-0000-4000-8000-000000000001";
const EVENT = "e0000000-0000-4000-8000-000000000001";

describe("localDateTimeToUtc (driver timezone → UTC)", () => {
  it("converts standard and daylight time in America/Chicago", () => {
    expect(localDateTimeToUtc("2026-12-21T08:15", "America/Chicago")).toMatchObject({
      ok: true,
      iso: "2026-12-21T14:15:00.000Z",
      ambiguous: false,
    });
    expect(localDateTimeToUtc("2026-07-04T08:15", "America/Chicago")).toMatchObject({
      ok: true,
      iso: "2026-07-04T13:15:00.000Z",
    });
  });

  it("handles other zones, seconds and midnight crossings", () => {
    expect(localDateTimeToUtc("2026-12-31T23:30:15", "America/Los_Angeles")).toMatchObject({
      ok: true,
      iso: "2027-01-01T07:30:15.000Z",
    });
    expect(localDateTimeToUtc("2026-06-01T00:00", "UTC")).toMatchObject({ ok: true, iso: "2026-06-01T00:00:00.000Z" });
    expect(localDateTimeToUtc("2026-12-21T10:00", "Asia/Kolkata")).toMatchObject({
      ok: true,
      iso: "2026-12-21T04:30:00.000Z",
    });
  });

  it("rejects a time inside the DST spring-forward gap (2026-03-08 02:30 Chicago)", () => {
    const r = localDateTimeToUtc("2026-03-08T02:30", "America/Chicago");
    expect(r).toMatchObject({ ok: false, reason: "nonexistent" });
    // Just before and after the gap are fine.
    expect(localDateTimeToUtc("2026-03-08T01:59", "America/Chicago")).toMatchObject({
      ok: true,
      iso: "2026-03-08T07:59:00.000Z",
    });
    expect(localDateTimeToUtc("2026-03-08T03:00", "America/Chicago")).toMatchObject({
      ok: true,
      iso: "2026-03-08T08:00:00.000Z",
    });
  });

  it("flags the repeated fall-back hour and uses the earlier (daylight) instant", () => {
    const r = localDateTimeToUtc("2026-11-01T01:30", "America/Chicago");
    expect(r).toMatchObject({ ok: true, ambiguous: true, iso: "2026-11-01T06:30:00.000Z" });
    expect(localDateTimeToUtc("2026-11-01T02:30", "America/Chicago")).toMatchObject({
      ok: true,
      ambiguous: false,
      iso: "2026-11-01T08:30:00.000Z",
    });
  });

  it("rejects invalid dates, formats and timezones", () => {
    expect(localDateTimeToUtc("2026-02-30T10:00", "America/Chicago")).toMatchObject({ ok: false, reason: "invalid" });
    expect(localDateTimeToUtc("2026-13-01T10:00", "America/Chicago")).toMatchObject({ ok: false, reason: "invalid" });
    expect(localDateTimeToUtc("2026-01-01 10:00", "America/Chicago")).toMatchObject({ ok: false, reason: "invalid" });
    expect(localDateTimeToUtc("2026-01-01T24:00", "America/Chicago")).toMatchObject({ ok: false, reason: "invalid" });
    expect(localDateTimeToUtc("2026-01-01T10:00", "Mars/Olympus")).toMatchObject({
      ok: false,
      reason: "invalid_timezone",
    });
  });

  it("round-trips with utcToLocalInput", () => {
    for (const tz of ["America/Chicago", "America/New_York", "America/Denver", "Pacific/Honolulu"]) {
      const local = utcToLocalInput("2026-12-21T19:07:00Z", tz);
      const back = localDateTimeToUtc(local, tz);
      expect(back).toMatchObject({ ok: true, iso: "2026-12-21T19:07:00.000Z" });
    }
    expect(utcToLocalInput("2026-11-01T07:30:00Z", "America/Chicago")).toBe("2026-11-01T01:30");
  });
});

describe("resolveDutyEventTime", () => {
  const now = Date.parse("2026-12-21T20:00:00Z"); // 14:00 in Chicago

  it("accepts now and the 5-minute clock-skew tolerance, rejects the future", () => {
    expect(resolveDutyEventTime("2026-12-21T14:04", "America/Chicago", now)).toMatchObject({ ok: true });
    expect(resolveDutyEventTime("2026-12-21T14:06", "America/Chicago", now)).toMatchObject({
      ok: false,
      message: "Duty status events cannot start in the future",
    });
  });

  it("rejects entries older than a year and nonexistent local times", () => {
    expect(resolveDutyEventTime("2025-12-01T10:00", "America/Chicago", now)).toMatchObject({ ok: false });
    expect(resolveDutyEventTime("2026-03-08T02:15", "America/Chicago", now)).toMatchObject({ ok: false });
  });
});

describe("dutyEventFormSchema", () => {
  const valid = {
    driverId: DRIVER,
    status: "driving",
    startedAtLocal: "2026-12-21T08:15",
    location: "  ",
    notes: "",
  } as const;

  it("accepts a minimal event and normalises empty text to null", () => {
    const r = dutyEventFormSchema.parse(valid);
    expect(r).toMatchObject({ specialCategory: "none", adverseDriving: false, location: null, notes: null });
  });

  it("enforces the PC / YM / adverse rules of the DB", () => {
    expect(dutyEventFormSchema.safeParse({ ...valid, specialCategory: "personal_conveyance" }).success).toBe(false);
    expect(
      dutyEventFormSchema.safeParse({ ...valid, status: "off_duty", specialCategory: "personal_conveyance" }).success,
    ).toBe(true);
    expect(dutyEventFormSchema.safeParse({ ...valid, specialCategory: "yard_move" }).success).toBe(false);
    expect(
      dutyEventFormSchema.safeParse({ ...valid, status: "on_duty_not_driving", specialCategory: "yard_move" }).success,
    ).toBe(true);
    expect(dutyEventFormSchema.safeParse({ ...valid, adverseDriving: true }).success).toBe(true);
    const bad = dutyEventFormSchema.safeParse({ ...valid, status: "off_duty", adverseDriving: true });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]?.path).toEqual(["adverseDriving"]);
  });

  it("rejects bad ids, statuses, times and over-long text", () => {
    expect(dutyEventFormSchema.safeParse({ ...valid, driverId: "x" }).success).toBe(false);
    expect(dutyEventFormSchema.safeParse({ ...valid, status: "napping" }).success).toBe(false);
    expect(dutyEventFormSchema.safeParse({ ...valid, startedAtLocal: "yesterday" }).success).toBe(false);
    expect(dutyEventFormSchema.safeParse({ ...valid, location: "x".repeat(201) }).success).toBe(false);
    expect(dutyEventFormSchema.safeParse({ ...valid, notes: "x".repeat(501) }).success).toBe(false);
  });
});

describe("correction schemas", () => {
  const reason = "Driver was fueling, not driving";

  it("requires a 10–1000 character reason for every kind", () => {
    expect(correctionRequestSchema.safeParse({ kind: "void", targetEventId: EVENT, reason }).success).toBe(true);
    expect(correctionRequestSchema.safeParse({ kind: "void", targetEventId: EVENT, reason: "too short" }).success).toBe(
      false,
    );
    expect(
      correctionRequestSchema.safeParse({ kind: "void", targetEventId: EVENT, reason: "x".repeat(1001) }).success,
    ).toBe(false);
  });

  it("edit needs a target and a proposal; insert needs a driver", () => {
    const proposal = { status: "on_duty_not_driving", startedAtLocal: "2026-12-21T08:15", location: "", notes: "" };
    expect(correctionRequestSchema.safeParse({ kind: "edit", targetEventId: EVENT, ...proposal, reason }).success).toBe(
      true,
    );
    expect(correctionRequestSchema.safeParse({ kind: "edit", ...proposal, reason }).success).toBe(false);
    expect(correctionRequestSchema.safeParse({ kind: "insert", driverId: DRIVER, ...proposal, reason }).success).toBe(
      true,
    );
    expect(
      correctionRequestSchema.safeParse({
        kind: "insert",
        driverId: DRIVER,
        ...proposal,
        specialCategory: "personal_conveyance",
        reason,
      }).success,
    ).toBe(false);
    expect(correctionRequestSchema.safeParse({ kind: "delete", targetEventId: EVENT, reason }).success).toBe(false);
  });

  it("rejection needs a note, approval does not", () => {
    const id = "c0000000-0000-4000-8000-000000000001";
    expect(reviewCorrectionSchema.safeParse({ correctionId: id, decision: "approved", note: "" }).success).toBe(true);
    expect(reviewCorrectionSchema.safeParse({ correctionId: id, decision: "rejected", note: " " }).success).toBe(false);
    expect(reviewCorrectionSchema.safeParse({ correctionId: id, decision: "rejected", note: "No proof" }).success).toBe(
      true,
    );
    expect(reviewCorrectionSchema.safeParse({ correctionId: id, decision: "pending", note: "" }).success).toBe(false);
  });
});
