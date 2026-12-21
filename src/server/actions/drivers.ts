"use server";

import { revalidatePath } from "next/cache";

import { logAuditEvent } from "@/lib/auth/audit";
import { authorizeAction } from "@/lib/auth/session";
import { createClient, type ServerSupabaseClient } from "@/lib/supabase/server";
import { fail, ok, validationFailure, type ActionResult } from "@/lib/utils/action-result";
import { dbFailure, type DbErrorLike } from "@/lib/utils/db-errors";
import {
  createDriverSchema,
  deactivateDriverSchema,
  deleteDriverSchema,
  updateDriverSchema,
  type DeactivateDriverInput,
  type DeleteDriverInput,
  type DriverFormInput,
  type DriverFormValues,
  type UpdateDriverInput,
} from "@/lib/validation/drivers";

/**
 * Driver record actions (ARCHITECTURE_PLAN §7 PHASE 2). Every action:
 * authorizeAction(permission) → zod → Supabase with the user's JWT (RLS is the
 * second line of defense) → ActionResult → revalidate /drivers + /dashboard.
 * Row-level audit comes from the audit trigger; semantic events (deactivation,
 * deletion) also go through log_audit_event.
 */

const DUPLICATE_CODE = "This driver code is already in use.";
const DUPLICATE_CDL = "A driver with this CDL number and issuing state already exists.";

function revalidateDrivers(driverId?: string) {
  revalidatePath("/drivers");
  if (driverId) revalidatePath(`/drivers/${driverId}`);
  revalidatePath("/dashboard");
}

function toRow(v: DriverFormValues) {
  return {
    full_name: v.fullName,
    driver_code: v.driverCode,
    phone: v.phone,
    email: v.email,
    cdl_number: v.cdlNumber,
    cdl_state: v.cdlState,
    cdl_class: v.cdlClass,
    cdl_expires_on: v.cdlExpiresOn,
    medical_card_expires_on: v.medicalCardExpiresOn,
    home_state: v.homeState,
    timezone: v.timezone,
    employment_status: v.employmentStatus,
    hire_date: v.hireDate,
    termination_date: v.terminationDate,
    dispatcher_id: v.dispatcherId,
    notes: v.notes,
  };
}

/** Friendly field errors for driver_code / (cdl_state, cdl_number) clashes, checked up front. */
async function findDuplicates(
  supabase: ServerSupabaseClient,
  v: DriverFormValues,
  excludeId?: string,
): Promise<Record<string, string[]> | null> {
  let byCode = supabase.from("drivers").select("id, full_name").eq("driver_code", v.driverCode).limit(1);
  let byCdl = supabase
    .from("drivers")
    .select("id, full_name")
    .eq("cdl_state", v.cdlState)
    .eq("cdl_number", v.cdlNumber)
    .limit(1);
  if (excludeId) {
    byCode = byCode.neq("id", excludeId);
    byCdl = byCdl.neq("id", excludeId);
  }
  const [code, cdl] = await Promise.all([byCode, byCdl]);
  const errors: Record<string, string[]> = {};
  if (code.data?.length) {
    errors.driverCode = [`Driver code ${v.driverCode} is already used by ${code.data[0]!.full_name}.`];
  }
  if (cdl.data?.length) {
    errors.cdlNumber = [`CDL ${v.cdlState} ${v.cdlNumber} is already on file for ${cdl.data[0]!.full_name}.`];
  }
  return Object.keys(errors).length ? errors : null;
}

/** Maps a unique violation raised by the DB (race with the pre-check) to field errors. */
function uniqueViolation(error: unknown): ActionResult<never> | null {
  const e = error as DbErrorLike | null;
  if (e?.code !== "23505") return null;
  const text = `${e.message ?? ""} ${e.details ?? ""}`;
  if (text.includes("drivers_driver_code_key")) {
    return fail("CONFLICT", DUPLICATE_CODE, { driverCode: [DUPLICATE_CODE] });
  }
  if (text.includes("drivers_cdl_unique")) {
    return fail("CONFLICT", DUPLICATE_CDL, { cdlNumber: [DUPLICATE_CDL] });
  }
  return null;
}

export async function createDriver(input: DriverFormInput): Promise<ActionResult<{ id: string }>> {
  const auth = await authorizeAction("drivers.write");
  if (!auth.ok) return auth;
  const parsed = createDriverSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);

  const supabase = await createClient();
  const dupes = await findDuplicates(supabase, parsed.data);
  if (dupes) return fail("CONFLICT", Object.values(dupes)[0]![0]!, dupes);

  const { data, error } = await supabase.from("drivers").insert(toRow(parsed.data)).select("id").single();
  if (error) return uniqueViolation(error) ?? dbFailure(error);

  revalidateDrivers(data.id);
  return ok({ id: data.id });
}

export async function updateDriver(input: UpdateDriverInput): Promise<ActionResult<{ id: string }>> {
  const auth = await authorizeAction("drivers.write");
  if (!auth.ok) return auth;
  const parsed = updateDriverSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const { id, ...values } = parsed.data;

  const supabase = await createClient();
  const dupes = await findDuplicates(supabase, values, id);
  if (dupes) return fail("CONFLICT", Object.values(dupes)[0]![0]!, dupes);

  const { data, error } = await supabase.from("drivers").update(toRow(values)).eq("id", id).select("id");
  if (error) return uniqueViolation(error) ?? dbFailure(error);
  if (!data?.length) return fail("NOT_FOUND", "Driver not found, or you don't have permission to edit it.");

  revalidateDrivers(id);
  return ok({ id });
}

/**
 * Sets a driver inactive or terminated. The DB trigger
 * `end_assignments_on_driver_exit` ends every active assignment in the same
 * transaction; the result reports how many were ended.
 */
export async function deactivateDriver(
  input: DeactivateDriverInput,
): Promise<ActionResult<{ endedAssignments: number }>> {
  const auth = await authorizeAction("drivers.write");
  if (!auth.ok) return auth;
  const parsed = deactivateDriverSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const { driverId, status, terminationDate, reason } = parsed.data;

  const supabase = await createClient();
  const { data: current, error: readError } = await supabase
    .from("drivers")
    .select("id, employment_status, hire_date")
    .eq("id", driverId)
    .maybeSingle();
  if (readError) return dbFailure(readError);
  if (!current) return fail("NOT_FOUND", "Driver not found.");
  if (current.employment_status === status) {
    return fail("RULE", `This driver is already ${status}.`);
  }
  if (terminationDate && current.hire_date && terminationDate < current.hire_date) {
    return fail("VALIDATION", "Termination date can't be before the hire date.", {
      terminationDate: ["Termination date can't be before the hire date"],
    });
  }

  const { count: activeBefore } = await supabase
    .from("driver_assignments")
    .select("id", { count: "exact", head: true })
    .is("effective_to", null)
    .or(`driver_id.eq.${driverId},co_driver_id.eq.${driverId}`);

  const { data, error } = await supabase
    .from("drivers")
    .update({ employment_status: status, termination_date: terminationDate })
    .eq("id", driverId)
    .select("id");
  if (error) return dbFailure(error);
  if (!data?.length) return fail("FORBIDDEN", "You don't have permission to deactivate this driver.");

  await logAuditEvent(supabase, "driver.deactivated", {
    table: "drivers",
    recordId: driverId,
    context: { status, termination_date: terminationDate, reason, ended_assignments: activeBefore ?? 0 },
  });
  revalidateDrivers(driverId);
  return ok({ endedAssignments: activeBefore ?? 0 });
}

/**
 * Hard delete (admin only). Allowed only while the driver has no history:
 * every FK into drivers is ON DELETE RESTRICT, so the DB refuses otherwise.
 */
export async function deleteDriver(input: DeleteDriverInput): Promise<ActionResult> {
  const auth = await authorizeAction("drivers.delete");
  if (!auth.ok) return auth;
  const parsed = deleteDriverSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const { driverId } = parsed.data;

  const supabase = await createClient();
  const { data: driver } = await supabase
    .from("drivers")
    .select("driver_code, full_name")
    .eq("id", driverId)
    .maybeSingle();
  if (!driver) return fail("NOT_FOUND", "Driver not found.");

  const { data, error } = await supabase.from("drivers").delete().eq("id", driverId).select("id");
  if (error) {
    if ((error as DbErrorLike).code === "23503") {
      return fail("CONFLICT", "Driver has history; deactivate instead.");
    }
    return dbFailure(error);
  }
  if (!data?.length) return fail("FORBIDDEN", "You don't have permission to delete this driver.");

  await logAuditEvent(supabase, "driver.deleted", {
    table: "drivers",
    recordId: driverId,
    context: { driver_code: driver.driver_code, full_name: driver.full_name },
  });
  revalidateDrivers();
  return ok();
}
