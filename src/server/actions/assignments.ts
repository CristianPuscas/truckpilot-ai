"use server";

import { revalidatePath } from "next/cache";

import { authorizeAction } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { fail, ok, validationFailure, type ActionResult } from "@/lib/utils/action-result";
import { dbFailure, type DbErrorLike } from "@/lib/utils/db-errors";
import {
  assignEquipmentSchema,
  endAssignmentSchema,
  type AssignEquipmentInput,
  type EndAssignmentInput,
} from "@/lib/validation/assignments";

/**
 * Driver equipment assignments (ARCHITECTURE_PLAN §7 PHASE 2).
 * Permission `assignments.write` (admin, dispatcher). Both actions go through
 * SECURITY INVOKER RPCs, so RLS and app.guard_assignment still apply; the RPCs
 * raise P0001 with user-safe messages for business rules (truck already
 * assigned to …, co-driver rules, inactive driver), surfaced as RULE errors.
 * Row-level audit comes from the audit trigger on driver_assignments.
 */

const CONFLICT_MESSAGE =
  "That truck, trailer or co-driver was just assigned elsewhere. Refresh and try again.";

function revalidateAssignmentPaths(driverIds: Array<string | null | undefined>) {
  revalidatePath("/drivers");
  for (const id of new Set(driverIds.filter(Boolean))) revalidatePath(`/drivers/${id}`);
  revalidatePath("/trucks");
  revalidatePath("/dashboard");
}

export async function assignEquipment(
  input: AssignEquipmentInput,
): Promise<ActionResult<{ assignmentId: string | null }>> {
  const auth = await authorizeAction("assignments.write");
  if (!auth.ok) return auth;
  const parsed = assignEquipmentSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const { driverId, truckId, trailerId, coDriverId, notes } = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("assign_driver_equipment", {
    p_driver_id: driverId,
    p_truck_id: truckId ?? undefined,
    p_trailer_id: trailerId ?? undefined,
    p_co_driver_id: coDriverId ?? undefined,
    p_notes: notes ?? undefined,
  });
  if (error) {
    if ((error as DbErrorLike).code === "23505") return fail("CONFLICT", CONFLICT_MESSAGE);
    return dbFailure(error);
  }

  revalidateAssignmentPaths([driverId, coDriverId]);
  return ok({ assignmentId: (data as string | null) ?? null });
}

export async function endAssignment(input: EndAssignmentInput): Promise<ActionResult> {
  const auth = await authorizeAction("assignments.write");
  if (!auth.ok) return auth;
  const parsed = endAssignmentSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const { assignmentId, notes } = parsed.data;

  const supabase = await createClient();
  const { data: row } = await supabase
    .from("driver_assignments")
    .select("driver_id, co_driver_id")
    .eq("id", assignmentId)
    .maybeSingle();

  const { error } = await supabase.rpc("end_driver_assignment", {
    p_assignment_id: assignmentId,
    p_notes: notes ?? undefined,
  });
  if (error) return dbFailure(error);

  revalidateAssignmentPaths([row?.driver_id, row?.co_driver_id]);
  return ok();
}
