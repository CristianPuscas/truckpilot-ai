"use server";

import { revalidatePath } from "next/cache";

import { logAuditEvent } from "@/lib/auth/audit";
import { authorizeAction } from "@/lib/auth/session";
import { createClient, type ServerSupabaseClient } from "@/lib/supabase/server";
import { fail, ok, validationFailure, type ActionResult } from "@/lib/utils/action-result";
import { dbFailure, mapDbErrorCode } from "@/lib/utils/db-errors";
import {
  changeEquipmentStatusSchema,
  EQUIPMENT_STATUS_LABELS,
  equipmentIdSchema,
  equipmentStatusSchema,
  trailerFormSchema,
  trailerValuesToRow,
  truckFormSchema,
  truckValuesToRow,
  type ChangeEquipmentStatusInput,
  type EquipmentKind,
  type EquipmentStatus,
  type TrailerFormInput,
  type TruckFormInput,
} from "@/lib/validation/fleet";
import { getEquipmentHistoryCounts } from "@/server/queries/fleet";

/**
 * Trucks and trailers mutations (plan §7 Phase 2). Every action:
 * authorizeAction('fleet.write' | 'fleet.delete') → zod (same schema as the dialog) → Supabase
 * with the user's JWT (RLS: admin + dispatcher write, admin deletes) →
 * audit (row trigger + semantic events) → revalidate.
 */

const TABLE: Record<EquipmentKind, "trucks" | "trailers"> = { truck: "trucks", trailer: "trailers" };
const NOUN: Record<EquipmentKind, string> = { truck: "truck", trailer: "trailer" };

function detailPath(kind: EquipmentKind, id: string): string {
  return kind === "truck" ? `/trucks/${id}` : `/trucks/trailers/${id}`;
}

function revalidateFleet(kind: EquipmentKind, id?: string) {
  revalidatePath("/trucks");
  if (id) revalidatePath(detailPath(kind, id));
  revalidatePath("/dashboard");
  revalidatePath("/drivers");
}

type DbError = { code?: string | null; message?: string | null; details?: string | null };

/** Unique violations → friendly CONFLICT with the field that collided. */
function conflictFailure(kind: EquipmentKind, error: DbError, unitNumber: string, vin: string | null) {
  const text = `${error.message ?? ""} ${error.details ?? ""}`;
  if (text.includes("unit_number")) {
    const msg = `A ${NOUN[kind]} with unit number ${unitNumber} already exists.`;
    return fail("CONFLICT", msg, { unitNumber: [msg] });
  }
  if (text.includes("vin")) {
    const msg = `Another ${NOUN[kind]} already has VIN ${vin ?? ""}.`.replace(" .", ".");
    return fail("CONFLICT", msg, { vin: [msg] });
  }
  return fail("CONFLICT", `A ${NOUN[kind]} with these details already exists.`);
}

function parseForm(kind: EquipmentKind, input: unknown) {
  if (kind === "truck") {
    const parsed = truckFormSchema.safeParse(input);
    return parsed.success ? { ok: true as const, row: truckValuesToRow(parsed.data), unit: parsed.data.unitNumber, vin: parsed.data.vin } : { ok: false as const, error: parsed.error };
  }
  const parsed = trailerFormSchema.safeParse(input);
  return parsed.success ? { ok: true as const, row: trailerValuesToRow(parsed.data), unit: parsed.data.unitNumber, vin: parsed.data.vin } : { ok: false as const, error: parsed.error };
}

async function createEquipment(
  kind: EquipmentKind,
  input: unknown,
  statusInput: unknown,
): Promise<ActionResult<{ id: string }>> {
  const auth = await authorizeAction("fleet.write");
  if (!auth.ok) return auth;
  const parsed = parseForm(kind, input);
  if (!parsed.ok) return validationFailure(parsed.error);
  const status = equipmentStatusSchema.safeParse(statusInput ?? "active");
  if (!status.success) return validationFailure(status.error);
  if (status.data === "retired") {
    return fail("VALIDATION", "A new unit can't start as retired.", { status: ["Choose another status"] });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from(TABLE[kind])
    .insert({ ...parsed.row, status: status.data } as never)
    .select("id")
    .single();
  if (error) {
    if (error.code === "23505") return conflictFailure(kind, error, parsed.unit, parsed.vin);
    return dbFailure(error);
  }
  const id = String((data as { id: string }).id);
  revalidateFleet(kind, id);
  return ok({ id });
}

async function updateEquipment(kind: EquipmentKind, id: unknown, input: unknown): Promise<ActionResult<{ id: string }>> {
  const auth = await authorizeAction("fleet.write");
  if (!auth.ok) return auth;
  const idParsed = equipmentIdSchema.safeParse({ id });
  if (!idParsed.success) return validationFailure(idParsed.error);
  const parsed = parseForm(kind, input);
  if (!parsed.ok) return validationFailure(parsed.error);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from(TABLE[kind])
    .update(parsed.row as never)
    .eq("id", idParsed.data.id)
    .select("id")
    .maybeSingle();
  if (error) {
    if (error.code === "23505") return conflictFailure(kind, error, parsed.unit, parsed.vin);
    return dbFailure(error);
  }
  if (!data) return fail("NOT_FOUND", `This ${NOUN[kind]} no longer exists.`);
  revalidateFleet(kind, idParsed.data.id);
  return ok({ id: idParsed.data.id });
}

async function activeAssignmentCount(
  supabase: ServerSupabaseClient,
  kind: EquipmentKind,
  id: string,
): Promise<number> {
  const { count, error } = await supabase
    .from("driver_assignments")
    .select("id", { count: "exact", head: true })
    .eq(kind === "truck" ? "truck_id" : "trailer_id", id)
    .is("effective_to", null);
  if (error) throw error;
  return count ?? 0;
}

async function changeStatus(kind: EquipmentKind, input: ChangeEquipmentStatusInput): Promise<ActionResult<{ status: EquipmentStatus }>> {
  const auth = await authorizeAction("fleet.write");
  if (!auth.ok) return auth;
  const parsed = changeEquipmentStatusSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const { id, status, reason } = parsed.data;

  const supabase = await createClient();
  const { data: current, error: readError } = await supabase
    .from(TABLE[kind])
    .select("id, unit_number, status")
    .eq("id", id)
    .maybeSingle();
  if (readError) return dbFailure(readError);
  if (!current) return fail("NOT_FOUND", `This ${NOUN[kind]} no longer exists.`);
  if (current.status === status) {
    return fail("VALIDATION", `${current.unit_number} is already ${EQUIPMENT_STATUS_LABELS[status].toLowerCase()}.`, {
      status: ["Choose a different status"],
    });
  }

  if (status === "retired") {
    try {
      if ((await activeAssignmentCount(supabase, kind, id)) > 0) {
        return fail(
          "RULE",
          `${current.unit_number} is assigned to a driver. End the assignment on the driver's page before retiring it.`,
        );
      }
    } catch (e) {
      return dbFailure(e);
    }
  }

  const { data, error } = await supabase
    .from(TABLE[kind])
    // The latest reason lives on the row (dispatchers can't read audit_logs);
    // the audit event below keeps the full history.
    .update({ status, status_reason: reason, status_changed_at: new Date().toISOString() })
    .eq("id", id)
    .select("id")
    .maybeSingle();
  if (error) return dbFailure(error);
  if (!data) return fail("NOT_FOUND", `This ${NOUN[kind]} no longer exists.`);

  await logAuditEvent(supabase, `${kind}.status_changed`, {
    table: TABLE[kind],
    recordId: id,
    context: { from: current.status, to: status, reason, unit_number: current.unit_number },
  });
  revalidateFleet(kind, id);
  return ok({ status });
}

async function deleteEquipment(kind: EquipmentKind, input: { id: string }): Promise<ActionResult<void>> {
  // fleet.delete (admin only, same as RLS); dispatchers retire instead.
  const auth = await authorizeAction("fleet.delete");
  if (!auth.ok) return auth;
  const parsed = equipmentIdSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const { id } = parsed.data;
  const hasHistoryMessage = `This ${NOUN[kind]} has history (assignments, loads or documents). Retire it instead.`;

  const supabase = await createClient();
  const { data: current, error: readError } = await supabase
    .from(TABLE[kind])
    .select("id, unit_number")
    .eq("id", id)
    .maybeSingle();
  if (readError) return dbFailure(readError);
  if (!current) return fail("NOT_FOUND", `This ${NOUN[kind]} no longer exists.`);

  try {
    const h = await getEquipmentHistoryCounts(supabase, kind, id);
    if (h.assignments + h.loads + h.documents > 0) return fail("RULE", hasHistoryMessage);
  } catch (e) {
    return dbFailure(e);
  }

  const { data, error } = await supabase.from(TABLE[kind]).delete().eq("id", id).select("id");
  if (error) {
    if (mapDbErrorCode(error) === "CONFLICT") return fail("RULE", hasHistoryMessage);
    return dbFailure(error);
  }
  if (!data || data.length === 0) return fail("NOT_FOUND", `This ${NOUN[kind]} no longer exists.`);

  await logAuditEvent(supabase, `${kind}.deleted`, {
    table: TABLE[kind],
    recordId: id,
    context: { unit_number: current.unit_number },
  });
  revalidateFleet(kind);
  return ok();
}

// ---------------------------------------------------------------------------
// Public server actions
// ---------------------------------------------------------------------------

export async function createTruck(input: TruckFormInput, status?: EquipmentStatus) {
  return createEquipment("truck", input, status);
}

export async function updateTruck(id: string, input: TruckFormInput) {
  return updateEquipment("truck", id, input);
}

export async function changeTruckStatus(input: ChangeEquipmentStatusInput) {
  return changeStatus("truck", input);
}

export async function deleteTruck(input: { id: string }) {
  return deleteEquipment("truck", input);
}

export async function createTrailer(input: TrailerFormInput, status?: EquipmentStatus) {
  return createEquipment("trailer", input, status);
}

export async function updateTrailer(id: string, input: TrailerFormInput) {
  return updateEquipment("trailer", id, input);
}

export async function changeTrailerStatus(input: ChangeEquipmentStatusInput) {
  return changeStatus("trailer", input);
}

export async function deleteTrailer(input: { id: string }) {
  return deleteEquipment("trailer", input);
}
