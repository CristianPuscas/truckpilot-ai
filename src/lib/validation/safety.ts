import { z } from "zod";

import { uuidSchema } from "./common";

/**
 * Safety module inputs (ARCHITECTURE_PLAN §7 PHASE 5). Isomorphic: the dialogs
 * validate with these and every server action re-validates. The database
 * enforces the same rules (resolution note, assignee role, review shape).
 */

export const VIOLATION_STATUSES = ["open", "under_review", "confirmed", "dismissed", "resolved"] as const;
export type ViolationStatus = (typeof VIOLATION_STATUSES)[number];

export const VIOLATION_STATUS_LABELS: Record<ViolationStatus, string> = {
  open: "Open",
  under_review: "Under review",
  confirmed: "Confirmed",
  dismissed: "Dismissed",
  resolved: "Resolved",
};

/** Closing statuses: the DB requires a non-blank resolution note. */
export const CLOSED_VIOLATION_STATUSES = ["dismissed", "resolved"] as const satisfies readonly ViolationStatus[];

export const VIOLATION_SOURCES = ["hos_engine", "manual", "roadside_inspection", "audit"] as const;
export const VIOLATION_SOURCE_LABELS: Record<(typeof VIOLATION_SOURCES)[number], string> = {
  hos_engine: "HOS engine",
  manual: "Manual",
  roadside_inspection: "Roadside inspection",
  audit: "Audit",
};

export const VIOLATION_SEVERITIES = ["low", "medium", "high", "critical"] as const;

export const REVIEW_TYPES = ["log_review", "violation_investigation", "document_review", "driver_compliance"] as const;
export type ReviewType = (typeof REVIEW_TYPES)[number];
export const REVIEW_TYPE_LABELS: Record<ReviewType, string> = {
  log_review: "Log review",
  violation_investigation: "Violation investigation",
  document_review: "Document review",
  driver_compliance: "Driver compliance",
};
/** Types opened from the Investigations tab (log reviews come from "Mark reviewed"). */
export const INVESTIGATION_TYPES = ["violation_investigation", "document_review", "driver_compliance"] as const;

export const REVIEW_STATUSES = ["open", "in_progress", "closed"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
export const REVIEW_STATUS_LABELS: Record<ReviewStatus, string> = {
  open: "Open",
  in_progress: "In progress",
  closed: "Closed",
};

export const REVIEW_OUTCOMES = ["no_action", "coaching", "written_warning", "corrective_action", "escalated"] as const;
export type ReviewOutcome = (typeof REVIEW_OUTCOMES)[number];
export const REVIEW_OUTCOME_LABELS: Record<ReviewOutcome, string> = {
  no_action: "No action",
  coaching: "Coaching",
  written_warning: "Written warning",
  corrective_action: "Corrective action",
  escalated: "Escalated",
};

/** Longest log-review period (days, inclusive). */
export const LOG_REVIEW_MAX_DAYS = 31;

const dateString = z
  .string({ error: "Date is required" })
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v), "Invalid date");

const optionalUuid = z
  .union([uuidSchema, z.literal(""), z.null()])
  .optional()
  .transform((v) => (v ? v : null));

/** Required note text (trimmed, not blank). */
function noteText(label: string, max: number) {
  return z
    .string({ error: `${label} is required` })
    .trim()
    .min(1, `${label} is required`)
    .max(max, `${label} must be at most ${max} characters`);
}

/** Days from `a` to `b` (YYYY-MM-DD), inclusive. */
export function inclusiveDays(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1;
}

// --- Violations --------------------------------------------------------------
export const assignViolationSchema = z.object({
  id: uuidSchema,
  assigneeId: optionalUuid,
});
export type AssignViolationInput = z.input<typeof assignViolationSchema>;

export const changeViolationStatusSchema = z.object({
  id: uuidSchema,
  status: z.enum(VIOLATION_STATUSES, { error: "Choose a status" }),
  /** Every status change records why (stored as the resolution note when closing). */
  note: noteText("Resolution note", 2000),
});
export type ChangeViolationStatusInput = z.input<typeof changeViolationStatusSchema>;

// --- Log review ----------------------------------------------------------------
export const logReviewSchema = z
  .object({
    driverId: uuidSchema,
    periodStart: dateString,
    periodEnd: dateString,
    outcome: z.enum(REVIEW_OUTCOMES, { error: "Choose an outcome" }),
    notes: z.string().trim().max(5000, "Notes must be at most 5000 characters").default(""),
  })
  .superRefine((v, ctx) => {
    if (v.periodEnd < v.periodStart) {
      ctx.addIssue({ code: "custom", path: ["periodEnd"], message: "The end date must be on or after the start date" });
    } else if (inclusiveDays(v.periodStart, v.periodEnd) > LOG_REVIEW_MAX_DAYS) {
      ctx.addIssue({ code: "custom", path: ["periodEnd"], message: `Review at most ${LOG_REVIEW_MAX_DAYS} days at a time` });
    }
    if (v.outcome !== "no_action" && !v.notes) {
      ctx.addIssue({ code: "custom", path: ["notes"], message: "Describe the findings when an action is taken" });
    }
  });
export type LogReviewInput = z.input<typeof logReviewSchema>;

// --- Investigations -----------------------------------------------------------
export const createInvestigationSchema = z
  .object({
    reviewType: z.enum(INVESTIGATION_TYPES, { error: "Choose a type" }),
    title: z.string({ error: "Title is required" }).trim().min(1, "Title is required").max(200, "Title must be at most 200 characters"),
    summary: z.string().trim().max(5000, "Summary must be at most 5000 characters").default(""),
    driverId: optionalUuid,
    loadId: optionalUuid,
    violationId: optionalUuid,
    assignedTo: optionalUuid,
    note: z.string().trim().max(5000, "Note must be at most 5000 characters").default(""),
  })
  .superRefine((v, ctx) => {
    if (v.reviewType === "violation_investigation" && !v.violationId) {
      ctx.addIssue({ code: "custom", path: ["violationId"], message: "Choose the violation to investigate" });
    }
    if (!v.driverId && !v.loadId && !v.violationId) {
      ctx.addIssue({ code: "custom", path: ["driverId"], message: "Link a driver, a load or a violation" });
    }
  });
export type CreateInvestigationInput = z.input<typeof createInvestigationSchema>;

export const updateInvestigationSchema = z
  .object({
    id: uuidSchema,
    status: z.enum(REVIEW_STATUSES, { error: "Choose a status" }),
    outcome: z
      .union([z.enum(REVIEW_OUTCOMES), z.literal(""), z.null()])
      .optional()
      .transform((v) => (v ? v : null)),
    assignedTo: optionalUuid,
    summary: z.string().trim().max(5000, "Summary must be at most 5000 characters").default(""),
  })
  .superRefine((v, ctx) => {
    if (v.status === "closed" && !v.outcome) {
      ctx.addIssue({ code: "custom", path: ["outcome"], message: "Choose an outcome to close the review" });
    }
  });
export type UpdateInvestigationInput = z.input<typeof updateInvestigationSchema>;

export const addReviewNoteSchema = z.object({
  reviewId: uuidSchema,
  body: noteText("Note", 5000),
});
export type AddReviewNoteInput = z.input<typeof addReviewNoteSchema>;

// --- URL filters (pages) -----------------------------------------------------
type Raw = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const isUuid = (v: string | undefined): v is string => !!v && uuidSchema.safeParse(v).success;
const isDate = (v: string | undefined): v is string => !!v && dateString.safeParse(v).success;

export const SAFETY_TABS = [
  "violations",
  "log-review",
  "investigations",
  "corrections",
  "expirations",
  "missing-documents",
  "history",
  "audit",
] as const;
export type SafetyTab = (typeof SAFETY_TABS)[number];

export function parseSafetyTab(raw: Raw): SafetyTab {
  const t = first(raw.tab);
  return (SAFETY_TABS as readonly string[]).includes(t ?? "") ? (t as SafetyTab) : "violations";
}

/** "active" = open + under_review (the "Open violations" card). */
export type ViolationStatusFilter = ViolationStatus | "active" | "all";
export type ViolationsFilter = {
  status: ViolationStatusFilter;
  source: (typeof VIOLATION_SOURCES)[number] | "all";
  severity: (typeof VIOLATION_SEVERITIES)[number] | "all";
  driverId: string | null;
  assignee: string | "me" | "unassigned" | null;
  page: number;
};

export function parseViolationsFilter(raw: Raw): ViolationsFilter {
  const s = first(raw.status);
  const status: ViolationStatusFilter =
    s === "all" || s === "active" || (VIOLATION_STATUSES as readonly string[]).includes(s ?? "") ? (s as ViolationStatusFilter) : "active";
  const src = first(raw.source);
  const sev = first(raw.severity);
  const a = first(raw.assignee);
  const driver = first(raw.driver);
  const page = Number.parseInt(first(raw.page) ?? "1", 10);
  return {
    status,
    source: (VIOLATION_SOURCES as readonly string[]).includes(src ?? "") ? (src as ViolationsFilter["source"]) : "all",
    severity: (VIOLATION_SEVERITIES as readonly string[]).includes(sev ?? "") ? (sev as ViolationsFilter["severity"]) : "all",
    driverId: isUuid(driver) ? driver : null,
    assignee: a === "me" || a === "unassigned" || isUuid(a) ? a : null,
    page: Number.isFinite(page) && page > 0 ? Math.min(page, 10_000) : 1,
  };
}

export type AuditFilter = {
  actorId: string | null;
  action: string | null;
  table: string | null;
  recordId: string | null;
  from: string | null;
  to: string | null;
  page: number;
};

export function parseAuditFilter(raw: Raw): AuditFilter {
  const text = (v: string | undefined, max: number) => {
    const t = (v ?? "").trim();
    return t && t.length <= max && /^[a-z0-9_.:-]+$/i.test(t) ? t : null;
  };
  const actor = first(raw.actor);
  const from = first(raw.from);
  const to = first(raw.to);
  const page = Number.parseInt(first(raw.page) ?? "1", 10);
  return {
    actorId: isUuid(actor) ? actor : null,
    action: text(first(raw.action), 80),
    table: text(first(raw.table), 63),
    recordId: text(first(raw.record), 64),
    from: isDate(from) ? from : null,
    to: isDate(to) ? to : null,
    page: Number.isFinite(page) && page > 0 ? Math.min(page, 10_000) : 1,
  };
}

export type ExpirationKind = "all" | "cdl" | "medical_card" | "insurance";
export function parseExpirationKind(raw: Raw): ExpirationKind {
  const k = first(raw.kind);
  return k === "cdl" || k === "medical_card" || k === "insurance" ? k : "all";
}

export function parseLogReviewParams(raw: Raw): { driverId: string | null; from: string | null; to: string | null } {
  const d = first(raw.driver);
  const from = first(raw.from);
  const to = first(raw.to);
  return { driverId: isUuid(d) ? d : null, from: isDate(from) ? from : null, to: isDate(to) ? to : null };
}

export function parseReviewParams(raw: Raw): { reviewId: string | null; status: ReviewStatus | "active" | "all" } {
  const r = first(raw.review);
  const s = first(raw.status);
  return {
    reviewId: isUuid(r) ? r : null,
    status: s === "all" || (REVIEW_STATUSES as readonly string[]).includes(s ?? "") ? (s as ReviewStatus | "all") : "active",
  };
}

export function parseHistoryParams(raw: Raw): { driverId: string | null } {
  const d = first(raw.driver);
  return { driverId: isUuid(d) ? d : null };
}
