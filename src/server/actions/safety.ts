"use server";

import { revalidatePath } from "next/cache";

import { logAuditEvent } from "@/lib/auth/audit";
import { authorizeAction } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { fail, ok, validationFailure, type ActionResult } from "@/lib/utils/action-result";
import { dbFailure } from "@/lib/utils/db-errors";
import {
  addReviewNoteSchema,
  assignViolationSchema,
  changeViolationStatusSchema,
  createInvestigationSchema,
  logReviewSchema,
  updateInvestigationSchema,
  VIOLATION_STATUS_LABELS,
  type AddReviewNoteInput,
  type AssignViolationInput,
  type ChangeViolationStatusInput,
  type CreateInvestigationInput,
  type LogReviewInput,
  type UpdateInvestigationInput,
} from "@/lib/validation/safety";

/**
 * Safety module writes (ARCHITECTURE_PLAN §7 PHASE 5). Admin + safety only
 * (`violations.manage` / `safety.access`); RLS and triggers enforce the same
 * rules in the database (resolution note, assignee role, append-only notes).
 * Nothing here touches duty logs: corrections go through the Phase 3 workflow.
 */

function revalidateSafety(driverId?: string | null) {
  revalidatePath("/safety");
  revalidatePath("/dashboard");
  if (driverId) {
    revalidatePath(`/hos/${driverId}`);
    revalidatePath(`/drivers/${driverId}`);
  }
}

const NOTE_ERROR = { note: ["Explain the decision"] };

// ---------------------------------------------------------------------------
// Violations
// ---------------------------------------------------------------------------
export async function assignViolation(input: AssignViolationInput): Promise<ActionResult> {
  const auth = await authorizeAction("violations.manage");
  if (!auth.ok) return auth;
  const parsed = assignViolationSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const { id, assigneeId } = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("violations")
    .update({ assigned_to: assigneeId })
    .eq("id", id)
    .select("id, driver_id")
    .maybeSingle();
  if (error) return dbFailure(error);
  if (!data) return fail("NOT_FOUND", "Violation not found.");
  revalidateSafety(data.driver_id);
  return ok();
}

export async function changeViolationStatus(input: ChangeViolationStatusInput): Promise<ActionResult> {
  const auth = await authorizeAction("violations.manage");
  if (!auth.ok) return auth;
  const parsed = changeViolationStatusSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const { id, status, note } = parsed.data;
  const supabase = await createClient();

  const { data: current, error: readError } = await supabase
    .from("violations")
    .select("id, driver_id, status, source, details")
    .eq("id", id)
    .maybeSingle();
  if (readError) return dbFailure(readError);
  if (!current) return fail("NOT_FOUND", "Violation not found.");
  if (current.status === status) {
    return fail("VALIDATION", `The violation is already ${VIOLATION_STATUS_LABELS[status].toLowerCase()}.`, {
      status: ["Choose a different status"],
    });
  }
  const d = current.details as Record<string, unknown> | null;
  const autoResolved = d?.resolution === "superseded_by_recalc" || d?.superseded_by_recalc === true;
  if (autoResolved && (status === "open" || status === "under_review")) {
    return fail(
      "RULE",
      "This engine violation was auto-resolved because a recalculation no longer finds it; it cannot be reopened.",
    );
  }

  // Every status change stores its note (L-1): for dismissed / resolved / confirmed it is the
  // resolution note; for open / under review it is the reason for the change. The DB enforces
  // the same rule for every signed-in caller (trigger require_violation_status_note).
  const { error } = await supabase
    .from("violations")
    .update({ status, resolution_note: note })
    .eq("id", id);
  if (error) {
    const mapped = dbFailure(error);
    return mapped.error.code === "VALIDATION" ? fail("VALIDATION", "A resolution note is required.", NOTE_ERROR) : mapped;
  }
  await logAuditEvent(supabase, "violation.status_changed", {
    table: "violations",
    recordId: id,
    context: { from: current.status, to: status, note },
  });
  revalidateSafety(current.driver_id);
  return ok();
}

// ---------------------------------------------------------------------------
// Log review
// ---------------------------------------------------------------------------
function localDate(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
}

export async function markLogReviewed(input: LogReviewInput): Promise<ActionResult<{ id: string }>> {
  const auth = await authorizeAction("safety.access");
  if (!auth.ok) return auth;
  const parsed = logReviewSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const v = parsed.data;
  const supabase = await createClient();

  const { data: driver, error: driverError } = await supabase
    .from("drivers")
    .select("id, full_name, timezone")
    .eq("id", v.driverId)
    .maybeSingle();
  if (driverError) return dbFailure(driverError);
  if (!driver) return fail("NOT_FOUND", "Driver not found.");
  let tz = "America/Chicago";
  try {
    tz = driver.timezone || tz;
    localDate(Date.now(), tz);
  } catch {
    tz = "America/Chicago";
  }
  // One day of slack: a carrier day can start before midnight in the driver's zone.
  const tomorrow = localDate(Date.now() + 86_400_000, tz);
  if (v.periodEnd > tomorrow) {
    return fail("VALIDATION", "The review period cannot end in the future.", { periodEnd: ["Choose a past date"] });
  }

  const { data, error } = await supabase
    .from("safety_reviews")
    .insert({
      review_type: "log_review",
      status: "closed",
      outcome: v.outcome,
      title: `Log review ${v.periodStart} – ${v.periodEnd} — ${driver.full_name}`.slice(0, 200),
      summary: v.notes || null,
      driver_id: v.driverId,
      period_start: v.periodStart,
      period_end: v.periodEnd,
      opened_by: auth.staff.userId,
    })
    .select("id")
    .single();
  if (error) return dbFailure(error);
  revalidateSafety(v.driverId);
  return ok({ id: data.id });
}

// ---------------------------------------------------------------------------
// Investigations
// ---------------------------------------------------------------------------
export async function createInvestigation(input: CreateInvestigationInput): Promise<ActionResult<{ id: string }>> {
  const auth = await authorizeAction("safety.access");
  if (!auth.ok) return auth;
  const parsed = createInvestigationSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const v = parsed.data;
  const supabase = await createClient();

  let driverId = v.driverId;
  let violationStatus: string | null = null;
  if (v.violationId) {
    const { data: viol, error } = await supabase
      .from("violations")
      .select("id, driver_id, status")
      .eq("id", v.violationId)
      .maybeSingle();
    if (error) return dbFailure(error);
    if (!viol) return fail("NOT_FOUND", "Violation not found.", { violationId: ["Violation not found"] });
    if (driverId && driverId !== viol.driver_id) {
      return fail("VALIDATION", "The violation belongs to another driver.", { driverId: ["Does not match the violation"] });
    }
    driverId = viol.driver_id;
    violationStatus = viol.status;
  }

  const { data, error } = await supabase
    .from("safety_reviews")
    .insert({
      review_type: v.reviewType,
      status: "open",
      title: v.title,
      summary: v.summary || null,
      driver_id: driverId,
      load_id: v.loadId,
      violation_id: v.violationId,
      assigned_to: v.assignedTo,
      opened_by: auth.staff.userId,
    })
    .select("id")
    .single();
  if (error) return dbFailure(error);

  if (v.note) {
    const { error: noteError } = await supabase
      .from("safety_review_notes")
      .insert({ review_id: data.id, author_id: auth.staff.userId, body: v.note });
    if (noteError) return dbFailure(noteError);
  }
  // Investigating an open violation puts it under review.
  if (v.violationId && violationStatus === "open") {
    const { error: vError } = await supabase
      .from("violations")
      .update({ status: "under_review", resolution_note: `Investigation opened: ${v.title}` })
      .eq("id", v.violationId);
    if (vError) return dbFailure(vError);
  }
  revalidateSafety(driverId);
  return ok({ id: data.id });
}

export async function updateInvestigation(input: UpdateInvestigationInput): Promise<ActionResult> {
  const auth = await authorizeAction("safety.access");
  if (!auth.ok) return auth;
  const parsed = updateInvestigationSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const v = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("safety_reviews")
    .update({
      status: v.status,
      outcome: v.outcome,
      assigned_to: v.assignedTo,
      summary: v.summary || null,
    })
    .eq("id", v.id)
    .select("id, driver_id")
    .maybeSingle();
  if (error) return dbFailure(error);
  if (!data) return fail("NOT_FOUND", "Review not found.");
  revalidateSafety(data.driver_id);
  return ok();
}

export async function addReviewNote(input: AddReviewNoteInput): Promise<ActionResult<{ id: number }>> {
  const auth = await authorizeAction("safety.access");
  if (!auth.ok) return auth;
  const parsed = addReviewNoteSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("safety_review_notes")
    .insert({ review_id: parsed.data.reviewId, author_id: auth.staff.userId, body: parsed.data.body })
    .select("id")
    .single();
  if (error) return dbFailure(error);
  revalidatePath("/safety");
  return ok({ id: data.id });
}
