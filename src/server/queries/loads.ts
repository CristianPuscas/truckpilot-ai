import "server-only";

import { TZDate } from "@date-fns/tz";
import { cache } from "react";

import type {
  DriverLoadRow,
  LoadAssignmentEntry,
  LoadAssignOptions,
  LoadFeasibility,
  LoadHistoryEntry,
  LoadNote,
  LoadRow,
} from "@/components/loads/types";
import { parseTableParams, pageRange, type SortState } from "@/components/shared/data-table/search-params";
import { isCalendarDate } from "@/domain/compliance/expiry";
import { assessLoadFeasibility, feasibilityHosFromResult } from "@/domain/loads/feasibility";
import { isLoadStatus, LOAD_STATUSES, type LoadStatus } from "@/domain/loads/status";
import { requireStaff, type StaffSession } from "@/lib/auth/session";
import type { Database } from "@/lib/supabase/database.types";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation/common";
import { getDriverHos } from "@/server/queries/hos";
import { getCompanySettings } from "@/server/queries/settings";

export type {
  DriverLoadRow,
  LoadAssignmentEntry,
  LoadAssignOptions,
  LoadFeasibility,
  LoadHistoryEntry,
  LoadNote,
  LoadRow,
};

/**
 * Loads module reads (ARCHITECTURE_PLAN §7 PHASE 4). Every query runs with the
 * signed-in user's JWT, so RLS applies (staff read; admin/dispatcher write).
 * HOS numbers for the feasibility estimate come from the engine via
 * `getDriverHos` — nothing here re-derives hours.
 */

type LoadsListView = Database["public"]["Views"]["v_loads_list"]["Row"];

const num = (v: number | string | null | undefined): number | null => {
  if (v === null || v === undefined) return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

export function mapLoadRow(r: LoadsListView): LoadRow {
  return {
    id: r.id!,
    loadNumber: r.load_number!,
    status: (isLoadStatus(r.status) ? r.status : "available") as LoadStatus,
    brokerName: r.broker_name!,
    brokerMc: r.broker_mc,
    brokerReference: r.broker_reference,
    pickupFacility: r.pickup_facility,
    pickupAddress: r.pickup_address!,
    pickupCity: r.pickup_city!,
    pickupState: r.pickup_state!,
    pickupPostalCode: r.pickup_postal_code,
    pickupAt: r.pickup_at!,
    pickupTimezone: r.pickup_timezone ?? "America/Chicago",
    deliveryFacility: r.delivery_facility,
    deliveryAddress: r.delivery_address!,
    deliveryCity: r.delivery_city!,
    deliveryState: r.delivery_state!,
    deliveryPostalCode: r.delivery_postal_code,
    deliveryAt: r.delivery_at!,
    deliveryTimezone: r.delivery_timezone ?? "America/Chicago",
    actualPickupAt: r.actual_pickup_at,
    actualDeliveryAt: r.actual_delivery_at,
    rateCents: Number(r.rate_cents ?? 0),
    miles: num(r.miles),
    deadheadMiles: num(r.deadhead_miles),
    commodity: r.commodity,
    weightLbs: r.weight_lbs,
    equipmentType: r.equipment_type,
    specialInstructions: r.special_instructions,
    cancelledReason: r.cancelled_reason,
    createdAt: r.created_at!,
    updatedAt: r.updated_at!,
    assignmentId: r.assignment_id,
    driverId: r.driver_id,
    driverName: r.driver_name,
    driverCode: r.driver_code,
    driverDispatcherId: r.driver_dispatcher_id,
    coDriverId: r.co_driver_id,
    coDriverName: r.co_driver_name,
    truckId: r.truck_id,
    truckUnit: r.truck_unit,
    trailerId: r.trailer_id,
    trailerUnit: r.trailer_unit,
    assignedAt: r.assigned_at,
    ratePerMile: num(r.rate_per_mile),
    isOverdue: r.is_overdue === true,
  };
}

// ---------------------------------------------------------------------------
// List: URL params → filtered, sorted, paged query on v_loads_list
// ---------------------------------------------------------------------------
const SORT_COLUMNS = {
  number: "load_number",
  pickup: "pickup_at",
  delivery: "delivery_at",
  rate: "rate_cents",
  miles: "miles",
  rpm: "rate_per_mile",
  status: "status",
  driver: "driver_name",
  broker: "broker_name",
} as const;
export type LoadSortId = keyof typeof SORT_COLUMNS;
export const LOAD_SORTABLE = Object.keys(SORT_COLUMNS) as LoadSortId[];
const DEFAULT_SORT: SortState = { id: "pickup", desc: true };

export type LoadsScope = "all" | "mine";

export type LoadsListParams = {
  q: string;
  page: number;
  pageSize: number;
  sort: SortState;
  scope: LoadsScope;
  status: LoadStatus[];
  /** Driver ids (current assignment). */
  driver: string[];
  /** Pickup date range, `YYYY-MM-DD` in the home-terminal timezone (inclusive). */
  from: string | null;
  to: string | null;
  /** Delivered on or after this local day (`YYYY-MM-DD`, home-terminal timezone): the dashboard's "Completed loads" window. */
  deliveredFrom: string | null;
};

type RawSearchParams = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Parses the Loads list URL. Dispatchers default to "My drivers" (loads whose
 * current driver they dispatch, plus unassigned loads — the shared pool);
 * `scope=all` opts out. Other roles always see every load.
 */
export function parseLoadsParams(raw: RawSearchParams, role: StaffSession["role"]): LoadsListParams {
  const base = parseTableParams(raw, {
    sortable: LOAD_SORTABLE,
    defaultSort: DEFAULT_SORT,
    filters: { status: LOAD_STATUSES },
  });
  const driver = Array.from(
    new Set(
      (first(raw.driver) ?? "")
        .split(",")
        .map((v) => v.trim())
        .filter((v) => uuidSchema.safeParse(v).success),
    ),
  ).slice(0, 20);
  const date = (v: string | undefined) => (v && isCalendarDate(v) ? v : null);
  let from = date(first(raw.from));
  let to = date(first(raw.to));
  if (from && to && from > to) [from, to] = [to, from];
  const deliveredFrom = date(first(raw.delivered_from));
  return {
    q: base.q,
    page: base.page,
    pageSize: base.pageSize,
    sort: base.sort ?? DEFAULT_SORT,
    scope: role === "dispatcher" && first(raw.scope) !== "all" ? "mine" : "all",
    status: base.filters.status as LoadStatus[],
    driver,
    from,
    to,
    deliveredFrom,
  };
}

/** Removes PostgREST filter syntax characters from a free-text search. */
export function sanitizeLoadSearch(q: string): string {
  return q
    .replace(/[,()*%\\:"']/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
}

/** Start of a local calendar day in `timeZone` as a UTC ISO instant. */
export function localDayStartIso(date: string, timeZone: string, addDays = 0): string {
  const [y, m, d] = date.split("-").map(Number);
  return new TZDate(y!, m! - 1, d! + addDays, 0, 0, 0, timeZone).toISOString();
}

// The PostgREST builder type is deep; keep the filter helper loosely typed.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Filterable = any;

function applyFilters(
  query: Filterable,
  params: LoadsListParams,
  ctx: { userId: string; timeZone: string },
  { includeStatus }: { includeStatus: boolean },
): Filterable {
  let q = query;
  if (params.scope === "mine") q = q.or(`driver_dispatcher_id.eq.${ctx.userId},assignment_id.is.null`);
  if (includeStatus && params.status.length) q = q.in("status", params.status);
  if (params.driver.length) q = q.in("driver_id", params.driver);
  if (params.from) q = q.gte("pickup_at", localDayStartIso(params.from, ctx.timeZone));
  if (params.to) q = q.lt("pickup_at", localDayStartIso(params.to, ctx.timeZone, 1));
  if (params.deliveredFrom) q = q.gte("actual_delivery_at", localDayStartIso(params.deliveredFrom, ctx.timeZone));
  const term = sanitizeLoadSearch(params.q);
  if (term) {
    q = q.or(
      [
        `load_number.ilike.*${term}*`,
        `broker_name.ilike.*${term}*`,
        `broker_reference.ilike.*${term}*`,
        `pickup_city.ilike.*${term}*`,
        `delivery_city.ilike.*${term}*`,
      ].join(","),
    );
  }
  return q;
}

export type LoadsListResult = {
  rows: LoadRow[];
  total: number;
  /** Counts per status for the current search/scope/driver/date filters (status filter ignored). */
  counts: Record<LoadStatus, number>;
  countAll: number;
  timeZone: string;
};

export async function listLoads(params: LoadsListParams): Promise<LoadsListResult> {
  const staff = await requireStaff();
  const settings = await getCompanySettings();
  const timeZone = settings?.homeTerminalTimezone ?? "America/Chicago";
  const ctx = { userId: staff.userId, timeZone };
  const supabase = await createClient();

  let query = applyFilters(supabase.from("v_loads_list").select("*", { count: "exact" }), params, ctx, {
    includeStatus: true,
  });
  const column = SORT_COLUMNS[params.sort.id as LoadSortId] ?? "pickup_at";
  query = query.order(column, { ascending: !params.sort.desc, nullsFirst: false });
  if (column !== "pickup_at") query = query.order("pickup_at", { ascending: false });
  query = query.order("load_number", { ascending: false });
  const [from, to] = pageRange(params.page, params.pageSize);

  const countQuery = (status: LoadStatus | null) => {
    let q = applyFilters(supabase.from("v_loads_list").select("id", { count: "exact", head: true }), params, ctx, {
      includeStatus: false,
    });
    if (status) q = q.eq("status", status);
    return q as PromiseLike<{ count: number | null; error: { message: string } | null }>;
  };

  const [listRes, allRes, ...statusRes] = await Promise.all([
    query.range(from, to) as PromiseLike<{
      data: LoadsListView[] | null;
      error: { code?: string; message: string } | null;
      count: number | null;
    }>,
    countQuery(null),
    ...LOAD_STATUSES.map((s) => countQuery(s)),
  ]);

  const counts = Object.fromEntries(LOAD_STATUSES.map((s, i) => [s, statusRes[i]?.count ?? 0])) as Record<
    LoadStatus,
    number
  >;
  if (listRes.error) {
    if (listRes.error.code === "PGRST103") {
      return { rows: [], total: listRes.count ?? 0, counts, countAll: allRes.count ?? 0, timeZone };
    }
    throw new Error(`loads list: ${listRes.error.code ?? ""} ${listRes.error.message}`);
  }
  return {
    rows: (listRes.data ?? []).map(mapLoadRow),
    total: listRes.count ?? 0,
    counts,
    countAll: allRes.count ?? 0,
    timeZone,
  };
}

// ---------------------------------------------------------------------------
// Driver filter options
// ---------------------------------------------------------------------------
export type LoadDriverFilterOption = { id: string; fullName: string; driverCode: string; isMine: boolean };

export const listLoadDriverFilterOptions = cache(async (): Promise<LoadDriverFilterOption[]> => {
  const staff = await requireStaff();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("drivers")
    .select("id, full_name, driver_code, dispatcher_id")
    .neq("employment_status", "terminated")
    .order("full_name");
  if (error) throw new Error(`load driver options: ${error.message}`);
  return (data ?? []).map((d) => ({
    id: d.id,
    fullName: d.full_name,
    driverCode: d.driver_code,
    isMine: d.dispatcher_id === staff.userId,
  }));
});

// ---------------------------------------------------------------------------
// Detail
// ---------------------------------------------------------------------------
export const getLoad = cache(async (id: string): Promise<LoadRow | null> => {
  await requireStaff();
  if (!uuidSchema.safeParse(id).success) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.from("v_loads_list").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(`load: ${error.message}`);
  return data ? mapLoadRow(data) : null;
});

export async function listLoadHistory(loadId: string): Promise<LoadHistoryEntry[]> {
  await requireStaff();
  if (!uuidSchema.safeParse(loadId).success) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("load_status_history")
    .select("id, from_status, to_status, changed_at, note, actor:profiles!load_status_history_changed_by_fkey(full_name)")
    .eq("load_id", loadId)
    .order("changed_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(200);
  if (error) throw new Error(`load history: ${error.message}`);
  return (data ?? []).map((h) => ({
    id: h.id,
    fromStatus: h.from_status,
    toStatus: h.to_status,
    changedAt: h.changed_at,
    changedByName: h.actor?.full_name ?? null,
    note: h.note,
  }));
}

export async function listLoadAssignments(loadId: string): Promise<LoadAssignmentEntry[]> {
  await requireStaff();
  if (!uuidSchema.safeParse(loadId).success) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("load_assignments")
    .select(
      `id, driver_id, assigned_at, unassigned_at, note,
       driver:drivers!load_assignments_driver_id_fkey(full_name),
       co_driver:drivers!load_assignments_co_driver_id_fkey(full_name),
       truck:trucks(unit_number),
       trailer:trailers(unit_number),
       assigner:profiles!load_assignments_assigned_by_fkey(full_name),
       unassigner:profiles!load_assignments_unassigned_by_fkey(full_name)`,
    )
    .eq("load_id", loadId)
    .order("assigned_at", { ascending: false })
    .limit(100);
  if (error) throw new Error(`load assignments: ${error.message}`);
  return (data ?? []).map((a) => ({
    id: a.id,
    driverId: a.driver_id,
    driverName: a.driver?.full_name ?? "Unknown driver",
    coDriverName: a.co_driver?.full_name ?? null,
    truckUnit: a.truck?.unit_number ?? null,
    trailerUnit: a.trailer?.unit_number ?? null,
    assignedAt: a.assigned_at,
    assignedByName: a.assigner?.full_name ?? null,
    unassignedAt: a.unassigned_at,
    unassignedByName: a.unassigner?.full_name ?? null,
    note: a.note,
  }));
}

export async function listLoadNotes(loadId: string): Promise<LoadNote[]> {
  await requireStaff();
  if (!uuidSchema.safeParse(loadId).success) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("load_notes")
    .select("id, body, created_at, author:profiles!load_notes_author_id_fkey(full_name)")
    .eq("load_id", loadId)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(`load notes: ${error.message}`);
  return (data ?? []).map((n) => ({
    id: n.id,
    body: n.body,
    createdAt: n.created_at,
    authorName: n.author?.full_name ?? null,
  }));
}

// ---------------------------------------------------------------------------
// Assign dialog options: active drivers with their current equipment
// ---------------------------------------------------------------------------
export async function getLoadAssignOptions(): Promise<LoadAssignOptions> {
  const staff = await requireStaff();
  const supabase = await createClient();
  const [driversRes, trucksRes, trailersRes] = await Promise.all([
    supabase
      .from("v_drivers_list")
      .select(
        "id, full_name, driver_code, assignment_role, truck_id, truck_unit, trailer_id, trailer_unit, co_driver_id, availability, active_load_number, dispatcher_id",
      )
      .eq("employment_status", "active")
      .order("full_name"),
    supabase.from("trucks").select("id, unit_number, status, make, model").neq("status", "retired").order("unit_number"),
    supabase.from("trailers").select("id, unit_number, status, trailer_type").neq("status", "retired").order("unit_number"),
  ]);
  for (const r of [driversRes, trucksRes, trailersRes]) {
    if (r.error) throw new Error(`load assign options: ${r.error.message}`);
  }
  const blocked = (s: string) => s === "out_of_service" || s === "retired";
  return {
    drivers: (driversRes.data ?? []).map((d) => ({
      id: d.id!,
      label: d.full_name!,
      code: d.driver_code!,
      truckId: d.truck_id,
      truckUnit: d.truck_unit,
      trailerId: d.trailer_id,
      trailerUnit: d.trailer_unit,
      coDriverId: d.assignment_role === "primary" ? d.co_driver_id : null,
      availability: d.availability ?? "available",
      activeLoadNumber: d.active_load_number,
      isMine: d.dispatcher_id === staff.userId,
    })),
    trucks: (trucksRes.data ?? []).map((t) => ({
      id: t.id,
      label: t.unit_number,
      detail: [t.make, t.model].filter(Boolean).join(" ") || null,
      status: t.status,
      blocked: blocked(t.status),
    })),
    trailers: (trailersRes.data ?? []).map((t) => ({
      id: t.id,
      label: t.unit_number,
      detail: t.trailer_type.replace(/_/g, " "),
      status: t.status,
      blocked: blocked(t.status),
    })),
  };
}

// ---------------------------------------------------------------------------
// HOS feasibility (estimate) for a load and a driver
// ---------------------------------------------------------------------------
export async function getLoadFeasibility(
  load: Pick<LoadRow, "miles" | "pickupAt">,
  driverId: string,
): Promise<LoadFeasibility | null> {
  await requireStaff();
  if (!uuidSchema.safeParse(driverId).success) return null;
  const [hos, settings] = await Promise.all([getDriverHos(driverId), getCompanySettings()]);
  if (!hos) return null;
  const result = assessLoadFeasibility({
    miles: load.miles,
    avgSpeedMph: settings?.planningAvgSpeedMph ?? 50,
    pickupAt: Date.parse(load.pickupAt),
    hos: feasibilityHosFromResult(hos.result),
  });
  return {
    driverId,
    driverName: hos.driver.fullName,
    timeZone: hos.driver.timezone,
    result,
    hosHeadline: hos.result.currentStatus ? hos.result.explain.headline : null,
    asOf: hos.result.asOf,
  };
}

// ---------------------------------------------------------------------------
// Driver detail → Loads tab (current and past, primary or co-driver)
// ---------------------------------------------------------------------------
export async function listDriverLoads(driverId: string): Promise<DriverLoadRow[]> {
  await requireStaff();
  if (!uuidSchema.safeParse(driverId).success) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("load_assignments")
    .select(
      `id, driver_id, assigned_at, unassigned_at,
       truck:trucks(unit_number),
       trailer:trailers(unit_number),
       load:loads!inner(id, load_number, status, pickup_city, pickup_state, pickup_at, pickup_timezone,
                        delivery_city, delivery_state, delivery_at, delivery_timezone, rate_cents, miles)`,
    )
    .or(`driver_id.eq.${driverId},co_driver_id.eq.${driverId}`)
    .order("assigned_at", { ascending: false })
    .limit(300);
  if (error) throw new Error(`driver loads: ${error.message}`);
  return (data ?? []).map((a) => ({
    assignmentId: a.id,
    loadId: a.load.id,
    loadNumber: a.load.load_number,
    status: a.load.status,
    role: a.driver_id === driverId ? "primary" : "co_driver",
    pickupCity: a.load.pickup_city,
    pickupState: a.load.pickup_state,
    pickupAt: a.load.pickup_at,
    pickupTimezone: a.load.pickup_timezone,
    deliveryCity: a.load.delivery_city,
    deliveryState: a.load.delivery_state,
    deliveryAt: a.load.delivery_at,
    deliveryTimezone: a.load.delivery_timezone,
    rateCents: Number(a.load.rate_cents),
    miles: num(a.load.miles),
    truckUnit: a.truck?.unit_number ?? null,
    trailerUnit: a.trailer?.unit_number ?? null,
    assignedAt: a.assigned_at,
    unassignedAt: a.unassigned_at,
    current: a.unassigned_at === null,
  }));
}
