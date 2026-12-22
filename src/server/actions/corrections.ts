"use server";

import { revalidatePath } from "next/cache";

import type { CorrectionPreview } from "@/components/hos/correction-types";
import { authorizeAction } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { fail, ok, validationFailure, type ActionResult } from "@/lib/utils/action-result";
import { dbFailure, type DbErrorLike } from "@/lib/utils/db-errors";
import {
  correctionIdSchema,
  correctionRequestSchema,
  reviewCorrectionSchema,
  type CorrectionRequestInput,
  type ReviewCorrectionInput,
} from "@/lib/validation/corrections";
import { resolveDutyEventTime } from "@/lib/validation/duty-events";
import { dryRunCorrection, recomputeAfterWrite } from "@/server/services/hos";

/**
 * Duty-event corrections (ARCHITECTURE_PLAN §7 PHASE 3).
 * - Any staff member may request one (edit / insert / void) with a reason.
 * - Admin/safety review through the `review_duty_correction` RPC (SECURITY
 *   DEFINER: pending only, independent reviewer, appends the correcting event).
 * - Originals are never updated or deleted.
 */

function revalidateHos(driverId: string) {
  revalidatePath("/hos");
  revalidatePath(`/hos/${driverId}`);
  revalidatePath(`/drivers/${driverId}`);
  revalidatePath("/cycle");
  revalidatePath("/dashboard");
}

const PENDING_EXISTS = "A pending correction already exists for this event. Wait for it to be reviewed or cancel it.";

export async function requestCorrection(input: CorrectionRequestInput): Promise<ActionResult<{ id: string }>> {
  const auth = await authorizeAction("corrections.request");
  if (!auth.ok) return auth;
  const parsed = correctionRequestSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const v = parsed.data;
  const supabase = await createClient();

  // The target (edit/void) or the driver (insert) decides the driver and timezone.
  let driverId: string;
  let target: {
    id: string;
    status: string | null;
    started_at: string;
    special_category: string;
    adverse_driving: boolean;
    location_text: string | null;
    notes: string | null;
  } | null = null;
  if (v.kind === "insert") {
    driverId = v.driverId;
  } else {
    const { data, error } = await supabase
      .from("v_duty_events_history")
      .select("id, driver_id, status, started_at, special_category, adverse_driving, location_text, notes, is_effective")
      .eq("id", v.targetEventId)
      .maybeSingle();
    if (error) return dbFailure(error);
    if (!data) return fail("NOT_FOUND", "Duty event not found.");
    if (!data.is_effective) {
      return fail("RULE", "This event has already been corrected or voided. Correct the current version instead.");
    }
    driverId = data.driver_id;
    target = data;
  }

  const { data: driver, error: driverError } = await supabase
    .from("drivers")
    .select("id, timezone")
    .eq("id", driverId)
    .maybeSingle();
  if (driverError) return dbFailure(driverError);
  if (!driver) return fail("NOT_FOUND", "Driver not found.");

  let row: {
    proposed_status: "off_duty" | "sleeper_berth" | "driving" | "on_duty_not_driving" | null;
    proposed_started_at: string | null;
    proposed_special_category: "none" | "personal_conveyance" | "yard_move" | null;
    proposed_adverse_driving: boolean | null;
    proposed_location_text: string | null;
    proposed_notes: string | null;
  } = {
    proposed_status: null,
    proposed_started_at: null,
    proposed_special_category: null,
    proposed_adverse_driving: null,
    proposed_location_text: null,
    proposed_notes: null,
  };
  if (v.kind !== "void") {
    const time = resolveDutyEventTime(v.startedAtLocal, driver.timezone, Date.now());
    if (!time.ok) return fail("VALIDATION", time.message, { startedAtLocal: [time.message] });
    row = {
      proposed_status: v.status,
      proposed_started_at: time.iso,
      proposed_special_category: v.specialCategory,
      proposed_adverse_driving: v.adverseDriving,
      proposed_location_text: v.location,
      proposed_notes: v.notes,
    };
    if (
      target &&
      target.status === row.proposed_status &&
      Date.parse(target.started_at) === Date.parse(time.iso) &&
      target.special_category === row.proposed_special_category &&
      target.adverse_driving === row.proposed_adverse_driving &&
      (target.location_text ?? null) === row.proposed_location_text &&
      (target.notes ?? null) === row.proposed_notes
    ) {
      return fail("VALIDATION", "The proposed values are the same as the current event. Change at least one field.", {
        status: ["Nothing changed"],
      });
    }
  }

  const { data, error } = await supabase
    .from("duty_event_corrections")
    .insert({
      driver_id: driverId,
      kind: v.kind,
      target_event_id: v.kind === "insert" ? null : v.targetEventId,
      ...row,
      reason: v.reason,
      requested_by: auth.staff.userId,
    })
    .select("id")
    .single();
  if (error) {
    if ((error as DbErrorLike).code === "23505") return fail("CONFLICT", PENDING_EXISTS);
    return dbFailure(error);
  }
  revalidateHos(driverId);
  return ok({ id: data.id });
}

/** Engine result before vs after approving a correction (dry run; nothing is written). */
export async function previewCorrection(input: { correctionId: string }): Promise<ActionResult<CorrectionPreview>> {
  const auth = await authorizeAction("corrections.request");
  if (!auth.ok) return auth;
  const parsed = correctionIdSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const supabase = await createClient();
  const { data: c, error } = await supabase
    .from("duty_event_corrections")
    .select(
      "id, kind, driver_id, target_event_id, proposed_status, proposed_started_at, proposed_special_category, proposed_adverse_driving",
    )
    .eq("id", parsed.data.correctionId)
    .maybeSingle();
  if (error) return dbFailure(error);
  if (!c) return fail("NOT_FOUND", "Correction not found.");
  try {
    const dry = await dryRunCorrection(c);
    if (!dry) return fail("NOT_FOUND", "Driver not found.");
    return ok(dry);
  } catch (err) {
    console.error("[corrections] dry run failed", err);
    return fail("UNKNOWN", "The HOS engine preview could not be computed. Try again.");
  }
}

export type CorrectionReviewed = {
  status: "approved" | "rejected";
  appliedEventId: string | null;
  hos: { alertLevel: string; canDrive: boolean; headline: string } | null;
};

export async function reviewCorrection(input: ReviewCorrectionInput): Promise<ActionResult<CorrectionReviewed>> {
  const auth = await authorizeAction("corrections.review");
  if (!auth.ok) return auth;
  const parsed = reviewCorrectionSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const { correctionId, decision, note } = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("review_duty_correction", {
    p_id: correctionId,
    p_decision: decision,
    p_note: note ?? undefined,
  });
  if (error) return dbFailure(error);
  if (!data) return fail("UNKNOWN", "The correction could not be reviewed.");

  let hos: CorrectionReviewed["hos"] = null;
  if (data.status === "approved") {
    const { computed } = await recomputeAfterWrite([data.driver_id]);
    const r = computed[0]?.result;
    hos = r ? { alertLevel: r.alertLevel, canDrive: r.canDrive, headline: r.explain.headline } : null;
  }
  revalidateHos(data.driver_id);
  return ok({ status: data.status as "approved" | "rejected", appliedEventId: data.applied_event_id, hos });
}

export async function cancelCorrection(input: { correctionId: string }): Promise<ActionResult> {
  const auth = await authorizeAction("corrections.request");
  if (!auth.ok) return auth;
  const parsed = correctionIdSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("cancel_duty_correction", { p_id: parsed.data.correctionId });
  if (error) return dbFailure(error);
  if (data?.driver_id) revalidateHos(data.driver_id);
  return ok();
}
