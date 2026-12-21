import "server-only";

import { cache } from "react";

import { parseTableParams, pageRange, type TableParams } from "@/components/shared/data-table/search-params";
import { addDays, calendarDateInTimeZone } from "@/domain/compliance/expiry";
import { can } from "@/lib/auth/permissions";
import { requireStaff } from "@/lib/auth/session";
import { createClient, type ServerSupabaseClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation/common";
import {
  COMPLIANCE_FILTERS,
  EQUIPMENT_STATUSES,
  FLEET_SORTABLE,
  sanitizeFleetSearch,
  type AssignmentHistoryRow,
  type AuditEntry,
  type CurrentDriver,
  type EquipmentBase,
  type EquipmentDetail,
  type EquipmentHistoryCounts,
  type EquipmentKind,
  type EquipmentRow,
  type EquipmentStatus,
  type FleetContext,
  type TrailerRow,
  type TrailerType,
  type TruckRow,
} from "@/lib/validation/fleet";

export type {
  AssignmentHistoryRow,
  AuditEntry,
  CurrentDriver,
  EquipmentDetail,
  EquipmentHistoryCounts,
  EquipmentRow,
  FleetContext,
  TrailerRow,
  TruckRow,
} from "@/lib/validation/fleet";
import { getCompanySettings } from "@/server/queries/settings";

/**
 * Trucks and trailers reads (plan §7 Phase 2). Every query uses the signed-in
 * user's JWT, so RLS applies (staff read; admin/dispatcher write).
 */

const TABLE: Record<EquipmentKind, "trucks" | "trailers"> = { truck: "trucks", trailer: "trailers" };

/** Company timezone, today's date there and the expiry alert window. Per request. */
export const getFleetContext = cache(async (): Promise<FleetContext> => {
  await requireStaff();
  const settings = await getCompanySettings();
  const timeZone = settings?.homeTerminalTimezone ?? "America/Chicago";
  return {
    timeZone,
    today: calendarDateInTimeZone(new Date(), timeZone),
    alertDays: settings?.docExpiryAlertDays ?? 30,
  };
});

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

const COMMON_COLUMNS =
  "id, unit_number, vin, make, model, model_year, license_plate, plate_state, status, status_reason, status_changed_at, annual_inspection_due_on, registration_expires_on, notes, created_at, updated_at";
const TRUCK_COLUMNS = `${COMMON_COLUMNS}, odometer_miles, eld_device_serial`;
const TRAILER_COLUMNS = `${COMMON_COLUMNS}, trailer_type, length_ft`;

type Raw = Record<string, unknown>;
const s = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function mapBase(r: Raw): EquipmentBase {
  return {
    id: String(r.id),
    unitNumber: String(r.unit_number),
    vin: s(r.vin),
    make: s(r.make),
    model: s(r.model),
    modelYear: n(r.model_year),
    licensePlate: s(r.license_plate),
    plateState: s(r.plate_state),
    status: (EQUIPMENT_STATUSES as readonly string[]).includes(String(r.status))
      ? (r.status as EquipmentStatus)
      : "active",
    statusReason: s(r.status_reason),
    statusChangedAt: s(r.status_changed_at),
    annualInspectionDueOn: s(r.annual_inspection_due_on),
    registrationExpiresOn: s(r.registration_expires_on),
    notes: s(r.notes),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapTruck(r: Raw): TruckRow {
  return { ...mapBase(r), kind: "truck", odometerMiles: n(r.odometer_miles), eldDeviceSerial: s(r.eld_device_serial) };
}

function mapTrailer(r: Raw): TrailerRow {
  return {
    ...mapBase(r),
    kind: "trailer",
    trailerType: (s(r.trailer_type) ?? "other") as TrailerType,
    lengthFt: n(r.length_ft),
  };
}

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

export type FleetFilterKey = "status" | "compliance";

export function parseFleetParams(raw: Record<string, string | string[] | undefined>): TableParams<FleetFilterKey> {
  return parseTableParams<FleetFilterKey>(raw, {
    sortable: FLEET_SORTABLE,
    defaultSort: { id: "unit", desc: false },
    filters: { status: EQUIPMENT_STATUSES, compliance: COMPLIANCE_FILTERS },
  });
}

const SORT_COLUMN: Record<(typeof FLEET_SORTABLE)[number], string> = {
  unit: "unit_number",
  year: "model_year",
  status: "status",
  inspection: "annual_inspection_due_on",
  registration: "registration_expires_on",
};

export type FleetListResult<T extends EquipmentRow> = {
  rows: Array<T & { currentDrivers: CurrentDriver[] }>;
  total: number;
};

async function currentDriversFor(
  supabase: ServerSupabaseClient,
  kind: EquipmentKind,
  ids: string[],
): Promise<Map<string, CurrentDriver[]>> {
  const result = new Map<string, CurrentDriver[]>();
  if (ids.length === 0) return result;
  const column = kind === "truck" ? "truck_id" : "trailer_id";
  const { data, error } = await supabase
    .from("v_driver_current_assignment")
    .select("driver_id, assignment_role, truck_id, truck_unit, trailer_id, trailer_unit, effective_from")
    .in(column, ids);
  if (error) throw new Error(`current assignments: ${error.code ?? error.message}`);
  const rows = data ?? [];
  const driverIds = Array.from(new Set(rows.map((r) => r.driver_id).filter((v): v is string => Boolean(v))));
  const names = new Map<string, { fullName: string; driverCode: string }>();
  if (driverIds.length) {
    const { data: drivers, error: dErr } = await supabase
      .from("drivers")
      .select("id, full_name, driver_code")
      .in("id", driverIds);
    if (dErr) throw new Error(`drivers: ${dErr.code ?? dErr.message}`);
    for (const d of drivers ?? []) names.set(d.id, { fullName: d.full_name, driverCode: d.driver_code });
  }
  for (const r of rows) {
    const equipmentId = kind === "truck" ? r.truck_id : r.trailer_id;
    if (!equipmentId || !r.driver_id) continue;
    const name = names.get(r.driver_id);
    const list = result.get(equipmentId) ?? [];
    list.push({
      driverId: r.driver_id,
      fullName: name?.fullName ?? "Unknown driver",
      driverCode: name?.driverCode ?? "",
      role: r.assignment_role === "co_driver" ? "co_driver" : "primary",
      pairedUnit: kind === "truck" ? (r.trailer_unit ?? null) : (r.truck_unit ?? null),
      pairedId: kind === "truck" ? (r.trailer_id ?? null) : (r.truck_id ?? null),
      since: String(r.effective_from),
    });
    result.set(equipmentId, list);
  }
  for (const list of result.values()) list.sort((a, b) => (a.role === b.role ? 0 : a.role === "primary" ? -1 : 1));
  return result;
}

async function listEquipment<T extends EquipmentRow>(
  kind: EquipmentKind,
  params: TableParams<FleetFilterKey>,
): Promise<FleetListResult<T>> {
  await requireStaff();
  const ctx = await getFleetContext();
  const supabase = await createClient();
  const table = TABLE[kind];

  let query = supabase
    .from(table)
    .select(kind === "truck" ? TRUCK_COLUMNS : TRAILER_COLUMNS, { count: "exact" });

  const tokens = sanitizeFleetSearch(params.q).split(" ").filter(Boolean).slice(0, 4);
  for (const t of tokens) {
    const like = `*${t}*`;
    query = query.or(
      [
        `unit_number.ilike.${like}`,
        `vin.ilike.${like}`,
        `license_plate.ilike.${like}`,
        `make.ilike.${like}`,
        `model.ilike.${like}`,
      ].join(","),
    );
  }

  if (params.filters.status.length) query = query.in("status", params.filters.status as EquipmentStatus[]);

  const compliance = new Set(params.filters.compliance);
  if (compliance.size) {
    const today = ctx.today;
    const limit = addDays(today, ctx.alertDays);
    const parts: string[] = [];
    for (const col of ["annual_inspection_due_on", "registration_expires_on"]) {
      if (compliance.has("overdue") && compliance.has("due_soon")) parts.push(`${col}.lte.${limit}`);
      else if (compliance.has("overdue")) parts.push(`${col}.lt.${today}`);
      else parts.push(`and(${col}.gte.${today},${col}.lte.${limit})`);
    }
    query = query.or(parts.join(","));
  }

  const sort = params.sort ?? { id: "unit", desc: false };
  const column = SORT_COLUMN[sort.id as keyof typeof SORT_COLUMN] ?? "unit_number";
  query = query.order(column, { ascending: !sort.desc, nullsFirst: false });
  if (column !== "unit_number") query = query.order("unit_number", { ascending: true });

  const [from, to] = pageRange(params.page, params.pageSize);
  const { data, error, count } = await query.range(from, to);
  if (error) {
    // Out-of-range page (PGRST103) → behave like an empty page.
    if (error.code === "PGRST103") return { rows: [], total: count ?? 0 };
    throw new Error(`Failed to load ${table} (${error.code ?? "unknown"})`);
  }

  const mapped = ((data ?? []) as unknown as Raw[]).map((r) => (kind === "truck" ? mapTruck(r) : mapTrailer(r))) as T[];
  const drivers = await currentDriversFor(
    supabase,
    kind,
    mapped.map((r) => r.id),
  );
  return {
    rows: mapped.map((r) => ({ ...r, currentDrivers: drivers.get(r.id) ?? [] })),
    total: count ?? 0,
  };
}

export async function listTrucks(params: TableParams<FleetFilterKey>) {
  return listEquipment<TruckRow>("truck", params);
}

export async function listTrailers(params: TableParams<FleetFilterKey>) {
  return listEquipment<TrailerRow>("trailer", params);
}

/** Total trucks / trailers (for the tab labels). */
export async function getFleetCounts(): Promise<{ trucks: number; trailers: number }> {
  await requireStaff();
  const supabase = await createClient();
  const [t, tr] = await Promise.all([
    supabase.from("trucks").select("id", { count: "exact", head: true }),
    supabase.from("trailers").select("id", { count: "exact", head: true }),
  ]);
  return { trucks: t.count ?? 0, trailers: tr.count ?? 0 };
}

// ---------------------------------------------------------------------------
// Detail
// ---------------------------------------------------------------------------

async function loadAssignments(
  supabase: ServerSupabaseClient,
  kind: EquipmentKind,
  id: string,
): Promise<AssignmentHistoryRow[]> {
  const column = kind === "truck" ? "truck_id" : "trailer_id";
  const { data, error } = await supabase
    .from("driver_assignments")
    .select("id, driver_id, co_driver_id, truck_id, trailer_id, effective_from, effective_to, notes")
    .eq(column, id)
    .order("effective_from", { ascending: false })
    .limit(100);
  if (error) throw new Error(`assignments: ${error.code ?? error.message}`);
  const rows = data ?? [];
  const driverIds = new Set<string>();
  const pairedIds = new Set<string>();
  for (const r of rows) {
    driverIds.add(r.driver_id);
    if (r.co_driver_id) driverIds.add(r.co_driver_id);
    const paired = kind === "truck" ? r.trailer_id : r.truck_id;
    if (paired) pairedIds.add(paired);
  }
  const [driversRes, pairedRes] = await Promise.all([
    driverIds.size
      ? supabase.from("drivers").select("id, full_name, driver_code").in("id", [...driverIds])
      : Promise.resolve({ data: [] as Array<{ id: string; full_name: string; driver_code: string }>, error: null }),
    pairedIds.size
      ? supabase
          .from(kind === "truck" ? "trailers" : "trucks")
          .select("id, unit_number")
          .in("id", [...pairedIds])
      : Promise.resolve({ data: [] as Array<{ id: string; unit_number: string }>, error: null }),
  ]);
  if (driversRes.error) throw new Error(`drivers: ${driversRes.error.code ?? driversRes.error.message}`);
  if (pairedRes.error) throw new Error(`units: ${pairedRes.error.code ?? pairedRes.error.message}`);
  const drivers = new Map((driversRes.data ?? []).map((d) => [d.id, d]));
  const units = new Map((pairedRes.data ?? []).map((u) => [u.id, u.unit_number]));

  return rows.map((r) => {
    const paired = kind === "truck" ? r.trailer_id : r.truck_id;
    const d = drivers.get(r.driver_id);
    const co = r.co_driver_id ? drivers.get(r.co_driver_id) : undefined;
    return {
      id: r.id,
      driverId: r.driver_id,
      driverName: d?.full_name ?? "Unknown driver",
      driverCode: d?.driver_code ?? "",
      coDriverId: r.co_driver_id,
      coDriverName: co?.full_name ?? null,
      pairedId: paired ?? null,
      pairedUnit: paired ? (units.get(paired) ?? null) : null,
      effectiveFrom: r.effective_from,
      effectiveTo: r.effective_to,
      notes: r.notes,
    };
  });
}

/** Rows that reference this unit (FK `on delete restrict`): any → retire, never delete. */
export async function getEquipmentHistoryCounts(
  supabase: ServerSupabaseClient,
  kind: EquipmentKind,
  id: string,
): Promise<EquipmentHistoryCounts> {
  const column = kind === "truck" ? "truck_id" : "trailer_id";
  const [a, l, d] = await Promise.all([
    supabase.from("driver_assignments").select("id", { count: "exact", head: true }).eq(column, id),
    supabase.from("load_assignments").select("id", { count: "exact", head: true }).eq(column, id),
    supabase.from("documents").select("id", { count: "exact", head: true }).eq(column, id),
  ]);
  for (const r of [a, l, d]) {
    if (r.error) throw new Error(`history check: ${r.error.code ?? r.error.message}`);
  }
  return { assignments: a.count ?? 0, loads: l.count ?? 0, documents: d.count ?? 0 };
}

async function loadAudit(
  supabase: ServerSupabaseClient,
  kind: EquipmentKind,
  id: string,
): Promise<AuditEntry[]> {
  const { data, error } = await supabase
    .from("audit_logs")
    .select("id, occurred_at, actor_id, actor_role, action, changed_fields, context, old_data, new_data")
    .eq("table_name", TABLE[kind])
    .eq("record_id", id)
    .order("occurred_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(100);
  if (error) throw new Error(`audit: ${error.code ?? error.message}`);
  const rows = data ?? [];
  const actorIds = Array.from(new Set(rows.map((r) => r.actor_id).filter((v): v is string => Boolean(v))));
  const actors = new Map<string, string>();
  if (actorIds.length) {
    const { data: profiles } = await supabase.from("profiles").select("id, full_name").in("id", actorIds);
    for (const p of profiles ?? []) actors.set(p.id, p.full_name);
  }
  const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
  return rows.map((r) => ({
    id: Number(r.id),
    occurredAt: r.occurred_at,
    actorName: r.actor_id ? (actors.get(r.actor_id) ?? "Former user") : null,
    actorRole: r.actor_role ?? null,
    action: r.action,
    changedFields: (r.changed_fields ?? []).filter((f) => f !== "updated_at" && f !== "updated_by"),
    context: obj(r.context) ?? {},
    oldData: obj(r.old_data),
    newData: obj(r.new_data),
  }));
}

async function getEquipment<T extends EquipmentRow>(kind: EquipmentKind, id: string): Promise<EquipmentDetail<T> | null> {
  const staff = await requireStaff();
  if (!uuidSchema.safeParse(id).success) return null;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from(TABLE[kind])
    .select(kind === "truck" ? TRUCK_COLUMNS : TRAILER_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`${TABLE[kind]} lookup (${error.code ?? "unknown"})`);
  if (!data) return null;
  const equipment = (kind === "truck" ? mapTruck(data as unknown as Raw) : mapTrailer(data as unknown as Raw)) as T;

  const [current, assignments, history, audit] = await Promise.all([
    currentDriversFor(supabase, kind, [id]),
    loadAssignments(supabase, kind, id),
    getEquipmentHistoryCounts(supabase, kind, id),
    can(staff.role, "audit.read") ? loadAudit(supabase, kind, id) : Promise.resolve(null),
  ]);

  return { equipment, currentDrivers: current.get(id) ?? [], assignments, history, audit };
}

export const getTruckDetail = cache((id: string) => getEquipment<TruckRow>("truck", id));
export const getTrailerDetail = cache((id: string) => getEquipment<TrailerRow>("trailer", id));
