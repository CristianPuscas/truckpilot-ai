import { z } from "zod";

import { optionalText, uuidSchema } from "./common";
import { DUTY_STATUSES, localDateTimeSchema, SPECIAL_CATEGORIES, statusFlagIssues } from "./duty-events";

/**
 * Duty-event correction requests and reviews (ARCHITECTURE_PLAN §7 PHASE 3).
 * Any staff member may request (edit / insert / void) with a mandatory reason;
 * admin/safety review. Originals are never modified: approval appends a new
 * event through the `review_duty_correction` RPC.
 */

export const CORRECTION_KINDS = ["edit", "insert", "void"] as const;
export type CorrectionKind = (typeof CORRECTION_KINDS)[number];

export const CORRECTION_KIND_LABELS: Record<CorrectionKind, string> = {
  edit: "Edit event",
  insert: "Add missing event",
  void: "Void event",
};

export const CORRECTION_STATUSES = ["pending", "approved", "rejected", "cancelled"] as const;
export type CorrectionStatus = (typeof CORRECTION_STATUSES)[number];

export const reasonSchema = z
  .string({ error: "A reason is required" })
  .trim()
  .min(10, "Explain the correction in at least 10 characters")
  .max(1000, "The reason must be at most 1000 characters");

const proposalFields = {
  status: z.enum(DUTY_STATUSES, { error: "Choose a duty status" }),
  startedAtLocal: localDateTimeSchema,
  specialCategory: z.enum(SPECIAL_CATEGORIES).default("none"),
  adverseDriving: z.boolean().default(false),
  location: optionalText(200, "Location"),
  notes: optionalText(500, "Notes"),
};

function refineFlags(
  v: { status: (typeof DUTY_STATUSES)[number]; specialCategory: (typeof SPECIAL_CATEGORIES)[number]; adverseDriving: boolean },
  ctx: z.RefinementCtx,
) {
  for (const issue of statusFlagIssues(v)) {
    ctx.addIssue({ code: "custom", path: [issue.path], message: issue.message });
  }
}

export const editCorrectionSchema = z
  .object({ kind: z.literal("edit"), targetEventId: uuidSchema, ...proposalFields, reason: reasonSchema })
  .superRefine(refineFlags);

export const insertCorrectionSchema = z
  .object({ kind: z.literal("insert"), driverId: uuidSchema, ...proposalFields, reason: reasonSchema })
  .superRefine(refineFlags);

export const voidCorrectionSchema = z.object({
  kind: z.literal("void"),
  targetEventId: uuidSchema,
  reason: reasonSchema,
});

export const correctionRequestSchema = z.discriminatedUnion("kind", [
  editCorrectionSchema,
  insertCorrectionSchema,
  voidCorrectionSchema,
]);

export type CorrectionRequestInput = z.input<typeof correctionRequestSchema>;
export type CorrectionRequestValues = z.output<typeof correctionRequestSchema>;

export const REVIEW_DECISIONS = ["approved", "rejected"] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

export const reviewCorrectionSchema = z
  .object({
    correctionId: uuidSchema,
    decision: z.enum(REVIEW_DECISIONS, { error: "Choose approve or reject" }),
    note: optionalText(1000, "Review note"),
  })
  .superRefine((v, ctx) => {
    if (v.decision === "rejected" && !v.note) {
      ctx.addIssue({ code: "custom", path: ["note"], message: "Explain why the correction is rejected" });
    }
  });

export type ReviewCorrectionInput = z.input<typeof reviewCorrectionSchema>;

export const correctionIdSchema = z.object({ correctionId: uuidSchema });
