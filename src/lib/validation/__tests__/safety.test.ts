import { describe, expect, it } from "vitest";

import {
  addReviewNoteSchema,
  assignViolationSchema,
  changeViolationStatusSchema,
  createInvestigationSchema,
  inclusiveDays,
  logReviewSchema,
  parseAuditFilter,
  parseSafetyTab,
  parseViolationsFilter,
  updateInvestigationSchema,
} from "../safety";

const ID = "6f1c2b8e-1d2a-4c3b-9e4f-5a6b7c8d9e0f";
const ID2 = "7a1c2b8e-1d2a-4c3b-9e4f-5a6b7c8d9e0f";

const fieldErrors = (r: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) =>
  r.success ? [] : r.error!.issues.map((i) => i.path.join("."));

describe("changeViolationStatusSchema", () => {
  it("requires a non-blank note for every status change", () => {
    expect(changeViolationStatusSchema.safeParse({ id: ID, status: "resolved", note: "" }).success).toBe(false);
    expect(changeViolationStatusSchema.safeParse({ id: ID, status: "dismissed", note: "   " }).success).toBe(false);
    expect(changeViolationStatusSchema.safeParse({ id: ID, status: "under_review", note: "Looking into it" }).success).toBe(true);
  });

  it("trims the note and rejects unknown statuses and long notes", () => {
    const r = changeViolationStatusSchema.parse({ id: ID, status: "resolved", note: "  Coached driver  " });
    expect(r.note).toBe("Coached driver");
    expect(changeViolationStatusSchema.safeParse({ id: ID, status: "closed", note: "x" }).success).toBe(false);
    expect(changeViolationStatusSchema.safeParse({ id: ID, status: "resolved", note: "x".repeat(2001) }).success).toBe(false);
  });
});

describe("assignViolationSchema", () => {
  it("accepts a uuid or clears the assignee", () => {
    expect(assignViolationSchema.parse({ id: ID, assigneeId: ID2 }).assigneeId).toBe(ID2);
    expect(assignViolationSchema.parse({ id: ID, assigneeId: "" }).assigneeId).toBeNull();
    expect(assignViolationSchema.parse({ id: ID, assigneeId: null }).assigneeId).toBeNull();
    expect(assignViolationSchema.safeParse({ id: ID, assigneeId: "nope" }).success).toBe(false);
  });
});

describe("logReviewSchema", () => {
  const base = { driverId: ID, periodStart: "2026-12-15", periodEnd: "2026-12-21", outcome: "no_action", notes: "" };

  it("accepts a valid period and outcome", () => {
    expect(logReviewSchema.safeParse(base).success).toBe(true);
  });

  it("rejects an end before the start, invalid dates and periods over 31 days", () => {
    expect(fieldErrors(logReviewSchema.safeParse({ ...base, periodEnd: "2026-12-14" }))).toContain("periodEnd");
    expect(logReviewSchema.safeParse({ ...base, periodStart: "2026-02-30" }).success).toBe(false);
    expect(logReviewSchema.safeParse({ ...base, periodStart: "2026-11-21", periodEnd: "2026-12-21" }).success).toBe(true);
    expect(fieldErrors(logReviewSchema.safeParse({ ...base, periodStart: "2026-11-20", periodEnd: "2026-12-21" }))).toContain(
      "periodEnd",
    );
  });

  it("requires notes when the outcome is an action", () => {
    expect(fieldErrors(logReviewSchema.safeParse({ ...base, outcome: "coaching" }))).toContain("notes");
    expect(logReviewSchema.safeParse({ ...base, outcome: "coaching", notes: "Discussed 30-min breaks" }).success).toBe(true);
  });

  it("counts days inclusively", () => {
    expect(inclusiveDays("2026-12-21", "2026-12-21")).toBe(1);
    expect(inclusiveDays("2026-12-01", "2026-12-31")).toBe(31);
  });
});

describe("investigations", () => {
  it("a violation investigation needs the violation", () => {
    const r = createInvestigationSchema.safeParse({ reviewType: "violation_investigation", title: "Check", driverId: ID });
    expect(fieldErrors(r)).toContain("violationId");
  });

  it("needs at least one link", () => {
    const r = createInvestigationSchema.safeParse({ reviewType: "driver_compliance", title: "Check" });
    expect(fieldErrors(r)).toContain("driverId");
    expect(createInvestigationSchema.safeParse({ reviewType: "document_review", title: "BOL", loadId: ID }).success).toBe(true);
  });

  it("closing requires an outcome", () => {
    expect(fieldErrors(updateInvestigationSchema.safeParse({ id: ID, status: "closed", outcome: "" }))).toContain("outcome");
    expect(updateInvestigationSchema.safeParse({ id: ID, status: "closed", outcome: "coaching" }).success).toBe(true);
    expect(updateInvestigationSchema.parse({ id: ID, status: "in_progress", outcome: "" }).outcome).toBeNull();
  });

  it("notes are trimmed and not blank", () => {
    expect(addReviewNoteSchema.safeParse({ reviewId: ID, body: "  " }).success).toBe(false);
    expect(addReviewNoteSchema.parse({ reviewId: ID, body: " Called driver " }).body).toBe("Called driver");
  });
});

describe("URL filters", () => {
  it("falls back to safe defaults", () => {
    expect(parseSafetyTab({ tab: "nope" })).toBe("violations");
    expect(parseSafetyTab({ tab: "audit" })).toBe("audit");
    expect(parseViolationsFilter({})).toMatchObject({ status: "active", source: "all", severity: "all", page: 1 });
    expect(parseViolationsFilter({ status: "resolved", source: "hos_engine", assignee: "me", page: "3" })).toMatchObject({
      status: "resolved",
      source: "hos_engine",
      assignee: "me",
      page: 3,
    });
  });

  it("audit filter accepts identifiers only", () => {
    expect(parseAuditFilter({ action: "duty_correction.approved", table: "violations", from: "2026-12-01" })).toMatchObject({
      action: "duty_correction.approved",
      table: "violations",
      from: "2026-12-01",
    });
    expect(parseAuditFilter({ action: "a'); drop", from: "yesterday", actor: "x" })).toMatchObject({
      action: null,
      from: null,
      actorId: null,
    });
  });
});
