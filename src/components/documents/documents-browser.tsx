"use client";

import { FileText } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

import { DataTable, DataTableToolbar, type DataTableColumn, type SortState } from "@/components/shared/data-table";
import { EmptyState } from "@/components/shared/empty-state";
import { DOCUMENT_TYPE_LABELS, DOCUMENT_TYPES, REVIEW_STATUS_LABELS, REVIEW_STATUSES } from "@/lib/validation/documents";

import {
  DocumentExpiryCell,
  DocumentTitleCell,
  DocumentTypeLabel,
  LinkedEntities,
  ReviewStatusBadge,
  UploadedCell,
} from "./document-cells";
import { DocumentUploadDialog } from "./document-upload-dialog";
import type { DocumentPermissions, DocumentRow, DocumentsContext } from "./types";
import { useDocumentActions } from "./use-document-actions";

const EXPIRY_OPTIONS = [
  { value: "expired", label: "Expired" },
  { value: "expiring", label: "Expiring soon" },
  { value: "valid", label: "Valid" },
  { value: "none", label: "No expiry date" },
];
const LINK_OPTIONS = [
  { value: "driver", label: "Driver" },
  { value: "load", label: "Load" },
  { value: "truck", label: "Truck" },
  { value: "trailer", label: "Trailer" },
  { value: "none", label: "Company (no link)" },
];
const ARCHIVE_OPTIONS = [
  { value: "include", label: "Include archived" },
  { value: "only", label: "Archived only" },
];

/** The /documents page table: URL-driven search, filters, sort and paging (server-side). */
export function DocumentsBrowser({
  rows,
  total,
  page,
  pageSize,
  sort,
  isFiltered,
  context,
  permissions,
  initialDocument,
}: {
  rows: DocumentRow[];
  total: number;
  page: number;
  pageSize: number;
  sort: SortState;
  isFiltered: boolean;
  context: DocumentsContext;
  permissions: DocumentPermissions;
  /** From `?doc=<id>` (e.g. an expiry notification): opened on load. */
  initialDocument: DocumentRow | null;
}) {
  const router = useRouter();
  const actions = useDocumentActions({ permissions, context, onChanged: () => router.refresh() });
  const { syncRows, openPreview } = actions;

  useEffect(() => {
    syncRows(rows);
  }, [rows, syncRows]);

  const openedInitial = useRef(false);
  useEffect(() => {
    if (initialDocument && !openedInitial.current) {
      openedInitial.current = true;
      openPreview(initialDocument);
    }
  }, [initialDocument, openPreview]);

  const columns: DataTableColumn<DocumentRow>[] = [
    {
      id: "title",
      header: "Document",
      enableSorting: true,
      className: "min-w-56 max-w-80",
      cell: (d) => <DocumentTitleCell doc={d} onOpen={openPreview} />,
    },
    { id: "type", header: "Type", enableSorting: true, cell: (d) => <DocumentTypeLabel type={d.documentType} /> },
    {
      id: "linked",
      header: "Linked to",
      className: "min-w-36",
      cell: (d) => <LinkedEntities doc={d} />,
    },
    {
      id: "uploaded",
      header: "Uploaded",
      enableSorting: true,
      className: "hidden md:table-cell",
      cell: (d) => <UploadedCell doc={d} ctx={context} />,
    },
    {
      id: "expires",
      header: "Expires",
      enableSorting: true,
      cell: (d) => <DocumentExpiryCell doc={d} ctx={context} />,
    },
    { id: "review", header: "Review", enableSorting: true, cell: (d) => <ReviewStatusBadge doc={d} /> },
  ];

  const filters = [
    { param: "type", title: "Type", options: DOCUMENT_TYPES.map((t) => ({ value: t, label: DOCUMENT_TYPE_LABELS[t] })) },
    { param: "expiry", title: "Expiry", options: EXPIRY_OPTIONS },
    { param: "review", title: "Review", options: REVIEW_STATUSES.map((s) => ({ value: s, label: REVIEW_STATUS_LABELS[s] })) },
    { param: "linked", title: "Linked to", options: LINK_OPTIONS },
    { param: "archived", title: "Archived", options: ARCHIVE_OPTIONS },
  ];

  return (
    <div className="flex flex-col gap-3" data-testid="documents-browser">
      <DataTableToolbar
        searchPlaceholder="Search title, file, driver, load, unit…"
        filters={filters}
        actions={permissions.canUpload ? <DocumentUploadDialog /> : null}
      />
      <DataTable
        columns={columns}
        data={rows}
        getRowId={(d) => d.id}
        total={total}
        page={page}
        pageSize={pageSize}
        sort={sort}
        isFiltered={isFiltered}
        rowActions={actions.menuItems}
        emptyState={
          <EmptyState
            icon={FileText}
            title="No documents yet"
            description={
              permissions.canUpload
                ? "Upload BOLs, PODs, rate confirmations, CDLs, medical cards, insurance and inspection reports."
                : "Uploaded documents appear here."
            }
            action={permissions.canUpload ? <DocumentUploadDialog /> : undefined}
          />
        }
      />
      {actions.dialogs}
    </div>
  );
}
