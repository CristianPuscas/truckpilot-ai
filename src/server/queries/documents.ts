import "server-only";

import { cache } from "react";

import { parseTableParams, pageRange, type SortState } from "@/components/shared/data-table/search-params";
import type { DocumentLinkOptions, DocumentRow, DocumentsContext } from "@/components/documents/types";
import { requireStaff } from "@/lib/auth/session";
import type { Database } from "@/lib/supabase/database.types";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation/common";
import {
  DOCUMENT_TYPES,
  EXPIRY_FILTER_VALUES,
  isAllowedMimeType,
  LINK_KINDS,
  REVIEW_STATUSES,
  type DocumentExpiryState,
  type DocumentType,
  type LinkedDocumentsFilter,
  type ReviewStatus,
} from "@/lib/validation/documents";
import { getComplianceContext, sanitizeSearch } from "@/server/queries/drivers";

/**
 * Documents reads (ARCHITECTURE_PLAN §7 PHASE 4). Every query runs with the
 * signed-in user's JWT, so documents RLS applies (staff read).
 */

type DocumentsListView = Database["public"]["Views"]["v_documents_list"]["Row"];

export const DOCUMENT_COLUMNS =
  "id, document_type, title, file_name, mime_type, size_bytes, driver_id, driver_name, driver_code, load_id, load_number, truck_id, truck_unit, trailer_id, trailer_unit, issued_on, expires_on, expiry_days_remaining, expiry_state, review_status, reviewer_name, reviewed_at, review_note, uploaded_by, uploader_name, uploaded_at, archived_at, notes";

type ListRow = Pick<
  DocumentsListView,
  | "id"
  | "document_type"
  | "title"
  | "file_name"
  | "mime_type"
  | "size_bytes"
  | "driver_id"
  | "driver_name"
  | "driver_code"
  | "load_id"
  | "load_number"
  | "truck_id"
  | "truck_unit"
  | "trailer_id"
  | "trailer_unit"
  | "issued_on"
  | "expires_on"
  | "expiry_days_remaining"
  | "expiry_state"
  | "review_status"
  | "reviewer_name"
  | "reviewed_at"
  | "review_note"
  | "uploaded_by"
  | "uploader_name"
  | "uploaded_at"
  | "archived_at"
  | "notes"
>;

export function mapDocumentRow(r: ListRow): DocumentRow {
  const mime = r.mime_type ?? "application/pdf";
  return {
    id: r.id!,
    documentType: (r.document_type ?? "other") as DocumentType,
    title: r.title ?? "",
    fileName: r.file_name ?? "",
    mimeType: isAllowedMimeType(mime) ? mime : "application/pdf",
    sizeBytes: Number(r.size_bytes ?? 0),
    driver: r.driver_id ? { id: r.driver_id, name: r.driver_name ?? "Driver", code: r.driver_code } : null,
    load: r.load_id ? { id: r.load_id, number: r.load_number ?? "Load" } : null,
    truck: r.truck_id ? { id: r.truck_id, unit: r.truck_unit ?? "Truck" } : null,
    trailer: r.trailer_id ? { id: r.trailer_id, unit: r.trailer_unit ?? "Trailer" } : null,
    issuedOn: r.issued_on,
    expiresOn: r.expires_on,
    expiryState: ((EXPIRY_FILTER_VALUES as readonly string[]).includes(r.expiry_state ?? "")
      ? r.expiry_state
      : "none") as DocumentExpiryState,
    expiryDaysRemaining: r.expiry_days_remaining,
    reviewStatus: (r.review_status ?? "pending") as ReviewStatus,
    reviewerName: r.reviewer_name,
    reviewedAt: r.reviewed_at,
    reviewNote: r.review_note,
    uploadedBy: r.uploaded_by ?? "",
    uploaderName: r.uploader_name,
    uploadedAt: r.uploaded_at ?? new Date(0).toISOString(),
    archivedAt: r.archived_at,
    notes: r.notes,
  };
}

export const getDocumentsContext = cache(async (): Promise<DocumentsContext> => {
  const c = await getComplianceContext();
  return { timeZone: c.timeZone, today: c.today, cdlAlertDays: c.cdlAlertDays, docAlertDays: c.docAlertDays };
});

// ---------------------------------------------------------------------------
// /documents list: URL params → filtered, sorted, paged query on v_documents_list
// ---------------------------------------------------------------------------
const SORT_COLUMNS = {
  uploaded: "uploaded_at",
  title: "title",
  type: "document_type",
  expires: "expires_on",
  review: "review_status",
} as const;
export type DocumentSortId = keyof typeof SORT_COLUMNS;
export const DOCUMENT_SORTABLE = Object.keys(SORT_COLUMNS) as DocumentSortId[];
export const ARCHIVE_FILTER_VALUES = ["include", "only"] as const;

export type DocumentsListParams = {
  q: string;
  page: number;
  pageSize: number;
  sort: SortState;
  type: DocumentType[];
  expiry: DocumentExpiryState[];
  review: ReviewStatus[];
  linked: string[];
  archived: string[];
  /** `?doc=<id>` opens that document's preview. */
  doc: string | null;
};

type RawSearchParams = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function parseDocumentsParams(raw: RawSearchParams): DocumentsListParams {
  const base = parseTableParams(raw, {
    sortable: DOCUMENT_SORTABLE,
    defaultSort: { id: "uploaded", desc: true },
    filters: {
      type: DOCUMENT_TYPES,
      expiry: EXPIRY_FILTER_VALUES,
      review: REVIEW_STATUSES,
      linked: LINK_KINDS,
      archived: ARCHIVE_FILTER_VALUES,
    },
  });
  const doc = first(raw.doc);
  return {
    q: base.q,
    page: base.page,
    pageSize: base.pageSize,
    sort: base.sort ?? { id: "uploaded", desc: true },
    type: base.filters.type as DocumentType[],
    expiry: base.filters.expiry as DocumentExpiryState[],
    review: base.filters.review as ReviewStatus[],
    linked: base.filters.linked,
    archived: base.filters.archived,
    doc: doc && uuidSchema.safeParse(doc).success ? doc.toLowerCase() : null,
  };
}

export type DocumentsListResult = { rows: DocumentRow[]; total: number };

const LINK_COLUMN: Record<string, string> = {
  driver: "driver_id",
  load: "load_id",
  truck: "truck_id",
  trailer: "trailer_id",
};

export async function listDocuments(params: DocumentsListParams): Promise<DocumentsListResult> {
  await requireStaff();
  const supabase = await createClient();
  let query = supabase.from("v_documents_list").select(DOCUMENT_COLUMNS, { count: "exact" });

  if (params.archived.includes("only")) query = query.not("archived_at", "is", null);
  else if (!params.archived.includes("include")) query = query.is("archived_at", null);
  if (params.type.length) query = query.in("document_type", params.type);
  if (params.expiry.length) query = query.in("expiry_state", params.expiry);
  if (params.review.length) query = query.in("review_status", params.review);
  if (params.linked.length) {
    const parts = params.linked.map((k) =>
      k === "none"
        ? "and(driver_id.is.null,load_id.is.null,truck_id.is.null,trailer_id.is.null)"
        : `${LINK_COLUMN[k]}.not.is.null`,
    );
    query = query.or(parts.join(","));
  }
  const term = sanitizeSearch(params.q).toLowerCase();
  if (term) query = query.ilike("search_text", `%${term}%`);

  const column = SORT_COLUMNS[params.sort.id as DocumentSortId] ?? "uploaded_at";
  query = query.order(column, { ascending: !params.sort.desc, nullsFirst: false });
  if (column !== "uploaded_at") query = query.order("uploaded_at", { ascending: false });
  query = query.order("id", { ascending: true });

  const [from, to] = pageRange(params.page, params.pageSize);
  const { data, error, count } = await query.range(from, to);
  if (error) {
    if (error.code === "PGRST103") return { rows: [], total: count ?? 0 };
    throw new Error(`documents list: ${error.code ?? ""} ${error.message}`);
  }
  return { rows: ((data ?? []) as ListRow[]).map(mapDocumentRow), total: count ?? 0 };
}

/** Cap for the embedded per-entity tables (driver / load / equipment pages). */
export const LINKED_DOCUMENTS_LIMIT = 200;

/** Documents linked to one driver / load / truck / trailer, newest first. */
export async function listLinkedDocuments(
  filter: LinkedDocumentsFilter,
): Promise<{ rows: DocumentRow[]; truncated: boolean }> {
  await requireStaff();
  const supabase = await createClient();
  let query = supabase.from("v_documents_list").select(DOCUMENT_COLUMNS);
  if (filter.driverId) query = query.eq("driver_id", filter.driverId);
  if (filter.loadId) query = query.eq("load_id", filter.loadId);
  if (filter.truckId) query = query.eq("truck_id", filter.truckId);
  if (filter.trailerId) query = query.eq("trailer_id", filter.trailerId);
  if (!filter.includeArchived) query = query.is("archived_at", null);
  const { data, error } = await query
    .order("uploaded_at", { ascending: false })
    .order("id", { ascending: true })
    .limit(LINKED_DOCUMENTS_LIMIT + 1);
  if (error) throw new Error(`linked documents: ${error.code ?? ""} ${error.message}`);
  const rows = ((data ?? []) as ListRow[]).map(mapDocumentRow);
  return { rows: rows.slice(0, LINKED_DOCUMENTS_LIMIT), truncated: rows.length > LINKED_DOCUMENTS_LIMIT };
}

export const getDocumentRow = cache(async (id: string): Promise<DocumentRow | null> => {
  await requireStaff();
  if (!uuidSchema.safeParse(id).success) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.from("v_documents_list").select(DOCUMENT_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw new Error(`document: ${error.code ?? ""} ${error.message}`);
  return data ? mapDocumentRow(data as ListRow) : null;
});

// ---------------------------------------------------------------------------
// Link pickers for the upload dialog (bounded lists)
// ---------------------------------------------------------------------------
const LINK_OPTION_LIMIT = 500;

export async function getDocumentLinkOptions(): Promise<DocumentLinkOptions> {
  await requireStaff();
  const supabase = await createClient();
  const [drivers, loads, trucks, trailers] = await Promise.all([
    supabase
      .from("drivers")
      .select("id, full_name, driver_code, employment_status")
      .neq("employment_status", "terminated")
      .order("full_name")
      .limit(LINK_OPTION_LIMIT),
    supabase
      .from("loads")
      .select("id, load_number, status, pickup_city, pickup_state, delivery_city, delivery_state")
      .order("created_at", { ascending: false })
      .limit(LINK_OPTION_LIMIT),
    supabase.from("trucks").select("id, unit_number, status").neq("status", "retired").order("unit_number").limit(LINK_OPTION_LIMIT),
    supabase.from("trailers").select("id, unit_number, status").neq("status", "retired").order("unit_number").limit(LINK_OPTION_LIMIT),
  ]);
  for (const r of [drivers, loads, trucks, trailers]) {
    if (r.error) throw new Error(`document link options: ${r.error.code ?? ""} ${r.error.message}`);
  }
  return {
    drivers: (drivers.data ?? []).map((d) => ({
      id: d.id,
      label: d.full_name,
      detail: d.driver_code,
      inactive: d.employment_status !== "active",
    })),
    loads: (loads.data ?? []).map((l) => ({
      id: l.id,
      label: l.load_number,
      detail: `${l.pickup_city}, ${l.pickup_state} → ${l.delivery_city}, ${l.delivery_state}`,
      inactive: l.status === "cancelled",
    })),
    trucks: (trucks.data ?? []).map((t) => ({ id: t.id, label: t.unit_number, inactive: t.status !== "active" })),
    trailers: (trailers.data ?? []).map((t) => ({ id: t.id, label: t.unit_number, inactive: t.status !== "active" })),
  };
}
