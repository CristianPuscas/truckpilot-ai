"use server";

import { revalidatePath } from "next/cache";

import type { LoadFeasibility } from "@/components/loads/types";
import { checkTransition, isLoadStatus, LOAD_STATUS_LABELS, type LoadStatus } from "@/domain/loads/status";
import { authorizeAction } from "@/lib/auth/session";
import { createClient, type ServerSupabaseClient } from "@/lib/supabase/server";
import { fail, ok, validationFailure, type ActionError, type ActionResult } from "@/lib/utils/action-result";
import { dbFailure, type DbErrorLike } from "@/lib/utils/db-errors";
import {
  addLoadNoteSchema,
  assignLoadSchema,
  cancelLoadSchema,
  loadFeasibilityRequestSchema,
  loadFormSchema,
  loadValuesToRow,
  unassignLoadSchema,
  updateLoadSchema,
  updateLoadStatusSchema,
  type AddLoadNoteInput,
  type AssignLoadInput,
  type CancelLoadInput,
  type LoadFeasibilityRequest,
  type LoadFormInput,
  type UnassignLoadInput,
  type UpdateLoadInput,
  type UpdateLoadStatusInput,
} from "@/lib/validation/loads";
import { getLoad, getLoadFeasibility } from "@/server/queries/loads";

/**
 * Loads actions (ARCHITECTURE_PLAN §7 PHASE 4). Every write:
 * authorizeAction('loads.write' = admin, dispatcher; reopen = 'loads.reopen' =
 * admin) → zod (same schema as the form) → Supabase with the user's JWT, so
 * RLS and the transition trigger are the second line of defense → ActionResult
 * with user-safe messages → revalidate the loads, dashboard and driver pages.
 * Status changes and (un)assignment go through SECURITY INVOKER RPCs
 * (change_load_status / assign_load / unassign_load) so each is one
 * transaction and writes a load_status_history row with its actor and note.
 */

const NOT_FOUND = "Load not found, or you don't have access to it.";

type LoadState = { status: LoadStatus; hasAssignment: boolean; driverIds: string[] };

async function readState(supabase: ServerSupabaseClient, loadId: string): Promise<LoadState | null> {
  const [{ data: load }, { data: active }] = await Promise.all([
    supabase.from("loads").select("status").eq("id", loadId).maybeSingle(),
    supabase.from("load_assignments").select("driver_id, co_driver_id").eq("load_id", loadId).is("unassigned_at", null),
  ]);
  if (!load || !isLoadStatus(load.status)) return null;
  const driverIds = (active ?? []).flatMap((a) => [a.driver_id, a.co_driver_id]).filter((v): v is string => Boolean(v));
  return { status: load.status, hasAssignment: (active ?? []).length > 0, driverIds };
}

function revalidateLoad(loadId?: string | null, driverIds: Array<string | null | undefined> = []) {
  revalidatePath("/loads");
  if (loadId) revalidatePath(`/loads/${loadId}`);
  revalidatePath("/dashboard");
  revalidatePath("/drivers");
  for (const id of new Set(driverIds.filter(Boolean))) revalidatePath(`/drivers/${id}`);
}

function rpcFailure(error: unknown): { ok: false; error: ActionError } {
  const e = error as DbErrorLike | null;
  if (e?.code === "23505") {
    return fail("CONFLICT", "Someone else just changed this load's assignment. Refresh and try again.");
  }
  if (e?.code === "22023" && e.message) return fail("VALIDATION", e.message.slice(0, 200));
  return dbFailure(error);
}

// ---------------------------------------------------------------------------
// Create / update
// ---------------------------------------------------------------------------
export async function createLoad(input: LoadFormInput): Promise<ActionResult<{ id: string; loadNumber: string }>> {
  const auth = await authorizeAction("loads.write");
  if (!auth.ok) return auth;
  const parsed = loadFormSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("loads")
    .insert(loadValuesToRow(parsed.data))
    .select("id, load_number")
    .single();
  if (error) return dbFailure(error);

  revalidateLoad(data.id);
  return ok({ id: data.id, loadNumber: data.load_number });
}

export async function updateLoad(input: UpdateLoadInput): Promise<ActionResult<{ id: string }>> {
  const auth = await authorizeAction("loads.write");
  if (!auth.ok) return auth;
  const parsed = updateLoadSchema.safeParse(input);
  if (!parsed.success) {
    // Field errors come back keyed by the form field (drop the "values." prefix).
    const r = validationFailure(parsed.error);
    if (r.error.fieldErrors) {
      r.error.fieldErrors = Object.fromEntries(
        Object.entries(r.error.fieldErrors).map(([k, v]) => [k.replace(/^values\./, ""), v]),
      );
    }
    return r;
  }
  const { id, values } = parsed.data;

  const supabase = await createClient();
  const state = await readState(supabase, id);
  if (!state) return fail("NOT_FOUND", NOT_FOUND);
  if (state.status === "cancelled") {
    return fail("RULE", "A cancelled load can't be edited. Reopen it first (admin).");
  }

  const { data, error } = await supabase.from("loads").update(loadValuesToRow(values)).eq("id", id).select("id");
  if (error) return dbFailure(error);
  if (!data?.length) return fail("NOT_FOUND", NOT_FOUND);

  revalidateLoad(id, state.driverIds);
  return ok({ id });
}

// ---------------------------------------------------------------------------
// Assignment
// ---------------------------------------------------------------------------
export async function assignLoad(input: AssignLoadInput): Promise<ActionResult<{ assignmentId: string }>> {
  const auth = await authorizeAction("loads.write");
  if (!auth.ok) return auth;
  const parsed = assignLoadSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const v = parsed.data;

  const supabase = await createClient();
  const before = await readState(supabase, v.loadId);
  if (!before) return fail("NOT_FOUND", NOT_FOUND);
  if (before.status === "delivered") return fail("RULE", "A delivered load can't be reassigned.");
  if (before.status === "cancelled") {
    return fail("RULE", "A cancelled load must be reopened before it can be assigned.");
  }

  const { data, error } = await supabase.rpc("assign_load", {
    p_load_id: v.loadId,
    p_driver_id: v.driverId,
    p_truck_id: v.truckId ?? undefined,
    p_trailer_id: v.trailerId ?? undefined,
    p_co_driver_id: v.coDriverId ?? undefined,
    p_note: v.note ?? undefined,
  });
  if (error) return rpcFailure(error);

  revalidateLoad(v.loadId, [...before.driverIds, v.driverId, v.coDriverId]);
  return ok({ assignmentId: data as string });
}

export async function unassignLoad(input: UnassignLoadInput): Promise<ActionResult> {
  const auth = await authorizeAction("loads.write");
  if (!auth.ok) return auth;
  const parsed = unassignLoadSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const { loadId, note } = parsed.data;

  const supabase = await createClient();
  const before = await readState(supabase, loadId);
  if (!before) return fail("NOT_FOUND", NOT_FOUND);
  if (!before.hasAssignment) return fail("RULE", "This load has no driver assigned.");
  if (before.status !== "assigned" && before.status !== "dispatched") {
    return fail(
      "RULE",
      `A ${LOAD_STATUS_LABELS[before.status].toLowerCase()} load can't be unassigned. Reassign the driver instead.`,
    );
  }

  const { error } = await supabase.rpc("unassign_load", { p_load_id: loadId, p_note: note ?? undefined });
  if (error) return rpcFailure(error);

  revalidateLoad(loadId, before.driverIds);
  return ok();
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------
export async function updateLoadStatus(input: UpdateLoadStatusInput): Promise<ActionResult<{ status: LoadStatus }>> {
  const auth = await authorizeAction("loads.write");
  if (!auth.ok) return auth;
  const parsed = updateLoadStatusSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const { loadId, status, note } = parsed.data;
  // Reopening (cancelled → available) is admin-only ('loads.reopen'); everything else is loads.write.
  const isReopen = status === "available";

  const supabase = await createClient();
  const before = await readState(supabase, loadId);
  if (!before) return fail("NOT_FOUND", NOT_FOUND);
  if (isReopen && before.status === "assigned") {
    return fail("RULE", "Use Unassign to return an assigned load to available.");
  }
  if (isReopen && before.status === "cancelled") {
    const admin = await authorizeAction("loads.reopen");
    if (!admin.ok) return fail("FORBIDDEN", "Only an admin can reopen a cancelled load.");
  }
  const check = checkTransition(before.status, status, {
    hasAssignment: before.hasAssignment,
    isAdmin: auth.staff.role === "admin",
  });
  if (!check.ok) return fail(check.reason === "admin_only" ? "FORBIDDEN" : "RULE", check.message);

  const { error } = await supabase.rpc("change_load_status", {
    p_load_id: loadId,
    p_status: status,
    p_note: note ?? undefined,
  });
  if (error) return rpcFailure(error);

  revalidateLoad(loadId, before.driverIds);
  return ok({ status });
}

export async function cancelLoad(input: CancelLoadInput): Promise<ActionResult> {
  const auth = await authorizeAction("loads.write");
  if (!auth.ok) return auth;
  const parsed = cancelLoadSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error, "A cancellation reason is required.");
  const { loadId, reason } = parsed.data;

  const supabase = await createClient();
  const before = await readState(supabase, loadId);
  if (!before) return fail("NOT_FOUND", NOT_FOUND);
  const check = checkTransition(before.status, "cancelled", { hasAssignment: before.hasAssignment, isAdmin: false });
  if (!check.ok) {
    return fail(
      "RULE",
      check.reason === "same_status"
        ? "This load is already cancelled."
        : `A ${LOAD_STATUS_LABELS[before.status].toLowerCase()} load can't be cancelled.`,
    );
  }

  const { error } = await supabase.rpc("change_load_status", {
    p_load_id: loadId,
    p_status: "cancelled",
    p_note: reason,
  });
  if (error) return rpcFailure(error);

  revalidateLoad(loadId, before.driverIds);
  return ok();
}

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------
export async function addLoadNote(input: AddLoadNoteInput): Promise<ActionResult> {
  const auth = await authorizeAction("loads.write");
  if (!auth.ok) return auth;
  const parsed = addLoadNoteSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const { loadId, body } = parsed.data;

  const supabase = await createClient();
  const { error } = await supabase.from("load_notes").insert({ load_id: loadId, body, author_id: auth.staff.userId });
  if (error) {
    if ((error as DbErrorLike).code === "23503") return fail("NOT_FOUND", NOT_FOUND);
    return dbFailure(error);
  }
  revalidatePath(`/loads/${loadId}`);
  return ok();
}

// ---------------------------------------------------------------------------
// HOS feasibility (read-only estimate for the assign dialog)
// ---------------------------------------------------------------------------
export async function estimateLoadFeasibility(
  input: LoadFeasibilityRequest,
): Promise<ActionResult<LoadFeasibility>> {
  const auth = await authorizeAction();
  if (!auth.ok) return auth;
  const parsed = loadFeasibilityRequestSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const load = await getLoad(parsed.data.loadId);
  if (!load) return fail("NOT_FOUND", NOT_FOUND);
  const result = await getLoadFeasibility(load, parsed.data.driverId);
  if (!result) return fail("NOT_FOUND", "Driver not found.");
  return ok(result);
}
