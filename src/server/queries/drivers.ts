import "server-only";

import { cache } from "react";

import { parseTableParams, pageRange, type SortState } from "@/components/shared/data-table/search-params";
import {
  calendarDateInTimeZone,
  DEFAULT_CDL_EXPIRY_ALERT_DAYS,
  DEFAULT_DOC_EXPIRY_ALERT_DAYS,
} from "@/domain/compliance/expiry";
import { can } from "@/lib/auth/permissions";
import { requirePermission, requireStaff, type StaffSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/database.types";
import { uuidSchema } from "@/lib/validation/common";
import { EMPLOYMENT_STATUSES, normalizeCdlNumber, type EmploymentStatus } from "@/lib/validation/drivers";
import { getCompanySettings } from "@/server/queries/settings";
import type {
  AssignmentHistoryRow,
  AssignmentOptions,
  AuditEntry,
  DriverRow,
} from "@/components/drivers/types";

export type { AssignmentHistoryRow, AssignmentOptions, AuditEntry, DriverRow };

/**
 * Drivers module reads (ARCHITECTURE_PLAN §7 PHASE 2). Every query runs with
 * the signed-in user's JWT, so RLS applies (staff read; admin/safety write).
 */

type DriversListView = Database["public"]["Views"]["v_drivers_list"]["Row"];

// ---------------------------------------------------------------------------
// Company context: "today" in the home-terminal timezone + expiry thresholds
// ---------------------------------------------------------------------------
export type ComplianceContext = {
  timeZone: string;
  /** `YYYY-MM-DD` in the home-terminal timezone. */
  today: string;
  cdlAlertDays: number;
  docAlertDays: number;
};

export const getComplianceContext = cache(async (): Promise<ComplianceContext> => {
  await requireStaff();
  const settings = await getCompanySettings();
  const timeZone = settings?.homeTerminalTimezone ?? "America/Chicago";
  return {
    timeZone,
    today: calendarDateInTimeZone(new Date(), timeZone),
    cdlAlertDays: settings?.cdlExpiryAlertDays ?? DEFAULT_CDL_EXPIRY_ALERT_DAYS,
    docAlertDays: settings?.docExpiryAlertDays ?? DEFAULT_DOC_EXPIRY_ALERT_DAYS,
  };
});

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------
function mapDriverRow(r: DriversListView): DriverRow {
  return {
    id: r.id!,
    driverCode: r.driver_code!,
    fullName: r.full_name!,
    phone: r.phone,
    email: r.email,
    cdlNumber: r.cdl_number!,
    cdlState: r.cdl_state!,
    cdlClass: r.cdl_class,
    cdlExpiresOn: r.cdl_expires_on!,
    medicalCardExpiresOn: r.medical_card_expires_on,
    employmentStatus: (r.employment_status ?? "active") as EmploymentStatus,
    hireDate: r.hire_date,
    terminationDate: r.termination_date,
    timezone: r.timezone ?? "America/Chicago",
    homeState: r.home_state,
    dispatcherId: r.dispatcher_id,
    dispatcherName: r.dispatcher_name,
    notes: r.notes,
    createdAt: r.created_at!,
    updatedAt: r.updated_at!,
    assignmentId: r.assignment_id,
    assignmentRole: r.assignment_role === "primary" || r.assignment_role === "co_driver" ? r.assignment_role : null,
    truckId: r.truck_id,
    truckUnit: r.truck_unit,
    trailerId: r.trailer_id,
    trailerUnit: r.trailer_unit,
    coDriverId: r.co_driver_id,
    coDriverName: r.co_driver_name,
    currentStatus: r.current_status,
    statusSince: r.status_since,
    activityState: r.activity_state ?? "no_data",
    availability: r.availability ?? "inactive",
    activeLoadId: r.active_load_id,
    activeLoadNumber: r.active_load_number,
  };
}

// ---------------------------------------------------------------------------
// List: URL params → filtered, sorted, paged query on v_drivers_list
// ---------------------------------------------------------------------------
export const AVAILABILITY_VALUES = ["available", "on_load", "unavailable", "inactive"] as const;
export const ACTIVITY_VALUES = ["driving", "on_duty", "sleeper", "on_break", "off_duty", "no_data"] as const;
export const CDL_FILTER_VALUES = ["expiring", "expired"] as const;

/** Sortable column ids → v_drivers_list columns. */
const SORT_COLUMNS = {
  name: "full_name",
  code: "driver_code",
  cdl_expiry: "cdl_expires_on",
  status: "employment_status",
  equipment: "truck_unit",
  availability: "availability",
  dispatcher: "dispatcher_name",
} as const;
export type DriverSortId = keyof typeof SORT_COLUMNS;
export const DRIVER_SORTABLE = Object.keys(SORT_COLUMNS) as DriverSortId[];

export type DriversScope = "all" | "mine";

export type DriversListParams = {
  q: string;
  page: number;
  pageSize: number;
  sort: SortState;
  scope: DriversScope;
  status: EmploymentStatus[];
  availability: string[];
  activity: string[];
  cdl: string[];
  /** Dispatcher profile ids, plus "none" for drivers without a dispatcher. */
  dispatcher: string[];
};

type RawSearchParams = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Parses the Drivers list URL. Dispatchers default to "My drivers"
 * (`scope=all` opts out); other roles always see all drivers.
 */
export function parseDriversParams(raw: RawSearchParams, role: StaffSession["role"]): DriversListParams {
  const base = parseTableParams(raw, {
    sortable: DRIVER_SORTABLE,
    defaultSort: { id: "name", desc: false },
    filters: {
      status: EMPLOYMENT_STATUSES,
      availability: AVAILABILITY_VALUES,
      activity: ACTIVITY_VALUES,
      cdl: CDL_FILTER_VALUES,
    },
  });
  const dispatcher = Array.from(
    new Set(
      (first(raw.dispatcher) ?? "")
        .split(",")
        .map((v) => v.trim())
        .filter((v) => v === "none" || uuidSchema.safeParse(v).success),
    ),
  ).slice(0, 20);
  const scope: DriversScope = role === "dispatcher" && first(raw.scope) !== "all" ? "mine" : "all";
  return {
    q: base.q,
    page: base.page,
    pageSize: base.pageSize,
    sort: base.sort ?? { id: "name", desc: false },
    scope,
    status: base.filters.status as EmploymentStatus[],
    availability: base.filters.availability,
    activity: base.filters.activity,
    cdl: base.filters.cdl,
    dispatcher,
  };
}

/** Removes PostgREST filter syntax characters from a free-text search. */
export function sanitizeSearch(q: string): string {
  return q
    .replace(/[,()*%\\:"']/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
}

export type DriversListResult = { rows: DriverRow[]; total: number };

export async function listDrivers(params: DriversListParams): Promise<DriversListResult> {
  const staff = await requireStaff();
  const supabase = await createClient();
  let query = supabase.from("v_drivers_list").select("*", { count: "exact" });

  if (params.scope === "mine") query = query.eq("dispatcher_id", staff.userId);
  // Terminated drivers are hidden unless the status filter asks for them
  // (matches the dashboard's "Total drivers" = not terminated).
  if (params.status.length) query = query.in("employment_status", params.status);
  else query = query.neq("employment_status", "terminated");
  if (params.availability.length) query = query.in("availability", params.availability);
  if (params.activity.length) query = query.in("activity_state", params.activity);
  if (params.cdl.length) query = query.in("cdl_expiry_state", params.cdl);
  if (params.dispatcher.length) {
    const ids = params.dispatcher.filter((d) => d !== "none");
    const parts = [];
    if (ids.length) parts.push(`dispatcher_id.in.(${ids.join(",")})`);
    if (params.dispatcher.includes("none")) parts.push("dispatcher_id.is.null");
    query = query.or(parts.join(","));
  }

  const term = sanitizeSearch(params.q);
  if (term) {
    // CDL numbers are stored without spaces/hyphens, so "QAVA-10001" finds QAVA10001.
    const cdl = normalizeCdlNumber(term);
    query = query.or(
      [
        `full_name.ilike.*${term}*`,
        `driver_code.ilike.*${term}*`,
        ...(cdl ? [`cdl_number.ilike.*${cdl}*`] : []),
      ].join(","),
    );
  }

  const column = SORT_COLUMNS[params.sort.id as DriverSortId] ?? "full_name";
  query = query.order(column, { ascending: !params.sort.desc, nullsFirst: false });
  if (column !== "full_name") query = query.order("full_name", { ascending: true });
  query = query.order("id", { ascending: true });

  const [from, to] = pageRange(params.page, params.pageSize);
  const { data, error, count } = await query.range(from, to);
  if (error) {
    // Requesting a page past the end returns 416; fall back to an empty page.
    if (error.code === "PGRST103") return { rows: [], total: count ?? 0 };
    throw new Error(`drivers list: ${error.code ?? ""} ${error.message}`);
  }
  return { rows: (data ?? []).map(mapDriverRow), total: count ?? 0 };
}

// ---------------------------------------------------------------------------
// Dispatchers (filter options + driver form)
// ---------------------------------------------------------------------------
export type DispatcherOption = { id: string; fullName: string; isActive: boolean };

export const listDispatchers = cache(async (): Promise<DispatcherOption[]> => {
  await requireStaff();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("id, full_name, is_active")
    .eq("role", "dispatcher")
    .order("is_active", { ascending: false })
    .order("full_name");
  if (error) throw new Error(`dispatchers: ${error.message}`);
  return (data ?? []).map((p) => ({ id: p.id, fullName: p.full_name, isActive: p.is_active }));
});

// ---------------------------------------------------------------------------
// Detail
// ---------------------------------------------------------------------------
export const getDriver = cache(async (id: string): Promise<DriverRow | null> => {
  await requireStaff();
  if (!uuidSchema.safeParse(id).success) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.from("v_drivers_list").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(`driver: ${error.message}`);
  return data ? mapDriverRow(data) : null;
});

export async function listDriverAssignments(driverId: string): Promise<AssignmentHistoryRow[]> {
  await requireStaff();
  if (!uuidSchema.safeParse(driverId).success) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("driver_assignments")
    .select(
      `id, driver_id, co_driver_id, truck_id, trailer_id, effective_from, effective_to, notes,
       truck:trucks(unit_number),
       trailer:trailers(unit_number),
       driver:drivers!driver_assignments_driver_id_fkey(full_name),
       co_driver:drivers!driver_assignments_co_driver_id_fkey(full_name),
       creator:profiles!driver_assignments_created_by_fkey(full_name)`,
    )
    .or(`driver_id.eq.${driverId},co_driver_id.eq.${driverId}`)
    .order("effective_from", { ascending: false })
    .limit(200);
  if (error) throw new Error(`assignments: ${error.message}`);
  return (data ?? []).map((a) => {
    const isPrimary = a.driver_id === driverId;
    return {
      id: a.id,
      role: isPrimary ? "primary" : "co_driver",
      truckId: a.truck_id,
      truckUnit: a.truck?.unit_number ?? null,
      trailerId: a.trailer_id,
      trailerUnit: a.trailer?.unit_number ?? null,
      partnerId: isPrimary ? a.co_driver_id : a.driver_id,
      partnerName: (isPrimary ? a.co_driver?.full_name : a.driver?.full_name) ?? null,
      effectiveFrom: a.effective_from,
      effectiveTo: a.effective_to,
      notes: a.notes,
      createdByName: a.creator?.full_name ?? null,
    };
  });
}

// ---------------------------------------------------------------------------
// Assign-equipment dialog options
// ---------------------------------------------------------------------------
export async function getAssignmentOptions(driverId: string): Promise<AssignmentOptions> {
  await requireStaff();
  const supabase = await createClient();
  const [trucksRes, trailersRes, driversRes, activeRes] = await Promise.all([
    supabase.from("trucks").select("id, unit_number, status, make, model").neq("status", "retired").order("unit_number"),
    supabase.from("trailers").select("id, unit_number, status, trailer_type").neq("status", "retired").order("unit_number"),
    supabase
      .from("drivers")
      .select("id, full_name, driver_code")
      .eq("employment_status", "active")
      .neq("id", driverId)
      .order("full_name"),
    supabase
      .from("driver_assignments")
      .select("driver_id, co_driver_id, truck_id, trailer_id, driver:drivers!driver_assignments_driver_id_fkey(full_name)")
      .is("effective_to", null),
  ]);
  for (const r of [trucksRes, trailersRes, driversRes, activeRes]) {
    if (r.error) throw new Error(`assignment options: ${r.error.message}`);
  }
  const active = activeRes.data ?? [];
  const heldTruck = new Map<string, string>();
  const heldTrailer = new Map<string, string>();
  const primaries = new Set<string>();
  const coDriverOf = new Map<string, string>();
  for (const a of active) {
    if (a.driver_id === driverId) continue;
    const name = a.driver?.full_name ?? "another driver";
    if (a.truck_id) heldTruck.set(a.truck_id, name);
    if (a.trailer_id) heldTrailer.set(a.trailer_id, name);
    primaries.add(a.driver_id);
    if (a.co_driver_id) coDriverOf.set(a.co_driver_id, name);
  }
  const blockedStatus = (s: string) => s === "out_of_service" || s === "retired";
  return {
    trucks: (trucksRes.data ?? []).map((t) => ({
      id: t.id,
      label: t.unit_number,
      detail: [t.make, t.model].filter(Boolean).join(" ") || null,
      status: t.status,
      heldBy: heldTruck.get(t.id) ?? null,
      blocked: blockedStatus(t.status),
    })),
    trailers: (trailersRes.data ?? []).map((t) => ({
      id: t.id,
      label: t.unit_number,
      detail: t.trailer_type.replace(/_/g, " "),
      status: t.status,
      heldBy: heldTrailer.get(t.id) ?? null,
      blocked: blockedStatus(t.status),
    })),
    coDrivers: (driversRes.data ?? []).map((d) => ({
      id: d.id,
      label: d.full_name,
      detail: d.driver_code,
      unavailableReason: primaries.has(d.id)
        ? "has own assignment"
        : coDriverOf.has(d.id)
          ? `co-driver with ${coDriverOf.get(d.id)}`
          : null,
    })),
  };
}

// ---------------------------------------------------------------------------
// History tab: audit_logs for this driver (admin & safety only; RLS agrees)
// ---------------------------------------------------------------------------
const IGNORED_FIELDS = new Set(["updated_at", "updated_by", "created_at", "created_by"]);

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

export async function getDriverAuditHistory(driverId: string): Promise<AuditEntry[]> {
  const staff = await requirePermission("audit.read");
  if (!can(staff.role, "audit.read") || !uuidSchema.safeParse(driverId).success) return [];
  const supabase = await createClient();
  const columns = "id, occurred_at, actor_id, actor_role, action, table_name, record_id, changed_fields, old_data, new_data, context";
  const [driverRes, assignRes] = await Promise.all([
    supabase
      .from("audit_logs")
      .select(columns)
      .eq("table_name", "drivers")
      .eq("record_id", driverId)
      .order("occurred_at", { ascending: false })
      .limit(200),
    supabase
      .from("audit_logs")
      .select(columns)
      .eq("table_name", "driver_assignments")
      .or(
        [
          `new_data->>driver_id.eq.${driverId}`,
          `new_data->>co_driver_id.eq.${driverId}`,
          `old_data->>driver_id.eq.${driverId}`,
          `old_data->>co_driver_id.eq.${driverId}`,
        ].join(","),
      )
      .order("occurred_at", { ascending: false })
      .limit(200),
  ]);
  if (driverRes.error) throw new Error(`audit: ${driverRes.error.message}`);
  if (assignRes.error) throw new Error(`audit: ${assignRes.error.message}`);

  const rows = [...(driverRes.data ?? []), ...(assignRes.data ?? [])]
    .sort((a, b) => (a.occurred_at < b.occurred_at ? 1 : a.occurred_at > b.occurred_at ? -1 : b.id - a.id))
    .slice(0, 200);

  const actorIds = Array.from(new Set(rows.map((r) => r.actor_id).filter((v): v is string => Boolean(v))));
  const names = new Map<string, string>();
  if (actorIds.length) {
    const { data } = await supabase.from("profiles").select("id, full_name").in("id", actorIds);
    for (const p of data ?? []) names.set(p.id, p.full_name);
  }

  return rows.map((r) => {
    const oldData = asRecord(r.old_data);
    const newData = asRecord(r.new_data);
    const fields = (r.changed_fields ?? []).filter((f) => !IGNORED_FIELDS.has(f));
    return {
      id: r.id,
      occurredAt: r.occurred_at,
      actorName: r.actor_id ? (names.get(r.actor_id) ?? "Former user") : null,
      actorRole: r.actor_role,
      action: r.action,
      tableName: r.table_name,
      changes: fields.map((field) => ({ field, from: oldData?.[field] ?? null, to: newData?.[field] ?? null })),
      context: asRecord(r.context) ?? {},
      newData,
      oldData,
    };
  });
}
