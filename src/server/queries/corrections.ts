import "server-only";

import type { CorrectionEventValues, CorrectionQueue, CorrectionView } from "@/components/hos/correction-types";
import { can } from "@/lib/auth/permissions";
import { requireStaff } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/database.types";
import type { CorrectionStatus } from "@/lib/validation/corrections";

/**
 * Duty-event corrections for the review queue and the driver HOS page
 * (ARCHITECTURE_PLAN §7 PHASE 3: every correction shows original, proposed,
 * reason, requester, status and timestamps). Reads with the user's JWT (RLS).
 */

const SELECT = `id, kind, status, driver_id, target_event_id, original_snapshot,
  proposed_status, proposed_started_at, proposed_special_category, proposed_adverse_driving,
  proposed_location_text, proposed_notes, reason, requested_by, requested_at,
  reviewed_by, reviewed_at, review_note, applied_event_id, cancelled_at,
  driver:drivers!duty_event_corrections_driver_id_fkey(full_name, driver_code, timezone),
  requester:profiles!duty_event_corrections_requested_by_fkey(full_name),
  reviewer:profiles!duty_event_corrections_reviewed_by_fkey(full_name)`;

function snapshotValues(j: Json | null): CorrectionEventValues | null {
  if (!j || typeof j !== "object" || Array.isArray(j)) return null;
  const o = j as Record<string, Json | undefined>;
  const str = (k: string) => (typeof o[k] === "string" ? (o[k] as string) : null);
  return {
    status: str("status") as CorrectionEventValues["status"],
    startedAt: str("started_at"),
    specialCategory: (str("special_category") ?? "none") as CorrectionEventValues["specialCategory"],
    adverseDriving: o.adverse_driving === true,
    locationText: str("location_text"),
    notes: str("notes"),
    origin: str("origin"),
  };
}

type Row = {
  id: string;
  kind: CorrectionView["kind"];
  status: CorrectionView["status"];
  driver_id: string;
  target_event_id: string | null;
  original_snapshot: Json | null;
  proposed_status: CorrectionEventValues["status"];
  proposed_started_at: string | null;
  proposed_special_category: CorrectionEventValues["specialCategory"];
  proposed_adverse_driving: boolean | null;
  proposed_location_text: string | null;
  proposed_notes: string | null;
  reason: string;
  requested_by: string;
  requested_at: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  applied_event_id: string | null;
  cancelled_at: string | null;
  driver: { full_name: string; driver_code: string; timezone: string } | null;
  requester: { full_name: string } | null;
  reviewer: { full_name: string } | null;
};

function toView(r: Row): CorrectionView {
  return {
    id: r.id,
    kind: r.kind,
    status: r.status,
    driver: {
      id: r.driver_id,
      fullName: r.driver?.full_name ?? "Unknown driver",
      driverCode: r.driver?.driver_code ?? "",
      timezone: r.driver?.timezone ?? "UTC",
    },
    targetEventId: r.target_event_id,
    original: snapshotValues(r.original_snapshot),
    proposed:
      r.kind === "void"
        ? null
        : {
            status: r.proposed_status,
            startedAt: r.proposed_started_at,
            specialCategory: r.proposed_special_category ?? "none",
            adverseDriving: r.proposed_adverse_driving ?? false,
            locationText: r.proposed_location_text,
            notes: r.proposed_notes,
          },
    reason: r.reason,
    requestedBy: { id: r.requested_by, name: r.requester?.full_name ?? "Unknown user" },
    requestedAt: r.requested_at,
    reviewedBy: r.reviewed_by ? { id: r.reviewed_by, name: r.reviewer?.full_name ?? "Unknown user" } : null,
    reviewedAt: r.reviewed_at,
    reviewNote: r.review_note,
    appliedEventId: r.applied_event_id,
    cancelledAt: r.cancelled_at,
  };
}

export type CorrectionFilter = {
  driverId?: string;
  /** Only these drivers (e.g. the drivers a dispatcher dispatches). */
  driverIds?: string[];
  /** Only requests made by this user. */
  requestedBy?: string;
  status?: CorrectionStatus | "all";
  limit?: number;
};

export async function listCorrections(opts: CorrectionFilter = {}): Promise<CorrectionView[]> {
  await requireStaff();
  if (opts.driverIds && opts.driverIds.length === 0) return [];
  const supabase = await createClient();
  let q = supabase.from("duty_event_corrections").select(SELECT);
  if (opts.driverId) q = q.eq("driver_id", opts.driverId);
  if (opts.driverIds) q = q.in("driver_id", opts.driverIds);
  if (opts.requestedBy) q = q.eq("requested_by", opts.requestedBy);
  if (opts.status && opts.status !== "all") q = q.eq("status", opts.status);
  const { data, error } = await q
    .order("status", { ascending: true }) // enum order: pending first
    .order("requested_at", { ascending: false })
    .limit(Math.min(Math.max(opts.limit ?? 50, 1), 200));
  if (error) throw new Error(`duty_event_corrections: ${error.message}`);
  return ((data ?? []) as unknown as Row[]).map(toView);
}

/** Everything the corrections list / review queue component needs. */
export async function getCorrectionQueue(opts: CorrectionFilter = {}): Promise<CorrectionQueue> {
  const staff = await requireStaff();
  const supabase = await createClient();
  const [corrections, settings] = await Promise.all([
    listCorrections(opts),
    supabase.from("company_settings").select("require_independent_correction_review").eq("id", 1).maybeSingle(),
  ]);
  return {
    corrections,
    currentUserId: staff.userId,
    canReview: can(staff.role, "corrections.review"),
    requireIndependentReview: settings.data?.require_independent_correction_review ?? true,
  };
}

export async function countPendingCorrections(driverId?: string): Promise<number> {
  return (await countCorrectionsByStatus({ driverId })).pending;
}

/** Counts per status for a filter (exact, not limited): the corrections view's filter badges. */
export async function countCorrectionsByStatus(
  opts: Omit<CorrectionFilter, "status" | "limit"> = {},
): Promise<Record<CorrectionStatus, number>> {
  await requireStaff();
  const statuses = ["pending", "approved", "rejected", "cancelled"] as const;
  if (opts.driverIds && opts.driverIds.length === 0) return { pending: 0, approved: 0, rejected: 0, cancelled: 0 };
  const supabase = await createClient();
  const counts = await Promise.all(
    statuses.map(async (status) => {
      let q = supabase.from("duty_event_corrections").select("id", { count: "exact", head: true }).eq("status", status);
      if (opts.driverId) q = q.eq("driver_id", opts.driverId);
      if (opts.driverIds) q = q.in("driver_id", opts.driverIds);
      if (opts.requestedBy) q = q.eq("requested_by", opts.requestedBy);
      const { count, error } = await q;
      if (error) throw new Error(`duty_event_corrections: ${error.message}`);
      return [status, count ?? 0] as const;
    }),
  );
  return Object.fromEntries(counts) as Record<CorrectionStatus, number>;
}

/** Ids of the drivers a dispatcher dispatches (dashboard scope "mine"). */
export async function listDispatchedDriverIds(dispatcherId: string): Promise<string[]> {
  await requireStaff();
  const supabase = await createClient();
  const { data, error } = await supabase.from("drivers").select("id").eq("dispatcher_id", dispatcherId);
  if (error) throw new Error(`drivers: ${error.message}`);
  return (data ?? []).map((d) => d.id);
}
