import { FileImage, FileText } from "lucide-react";
import Link from "next/link";

import { ExpiryDate } from "@/components/drivers/expiry-badge";
import { StatusBadge } from "@/components/shared/status-badge";
import { formatInTz } from "@/domain/format";
import { cn } from "@/lib/utils";
import {
  DOCUMENT_TYPE_LABELS,
  DOCUMENT_TYPE_SHORT,
  expiryThresholdDays,
  REVIEW_STATUS_LABELS,
} from "@/lib/validation/documents";

import type { DocumentRow, DocumentsContext } from "./types";

/**
 * Shared cell renderers for the /documents table, the embedded
 * DocumentsTable and the preview sheet. Isomorphic (no hooks).
 */

export function DocumentFileIcon({ mimeType, className }: { mimeType: string; className?: string }) {
  const Icon = mimeType === "application/pdf" ? FileText : FileImage;
  return (
    <span
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-md ring-1 ring-inset",
        mimeType === "application/pdf" ? "bg-red-50 text-red-700 ring-red-600/15" : "bg-sky-50 text-sky-700 ring-sky-600/15",
        className,
      )}
      aria-hidden
    >
      <Icon className="size-4" />
    </span>
  );
}

/** Title + type + file name; the title opens the preview. */
export function DocumentTitleCell({ doc, onOpen }: { doc: DocumentRow; onOpen?: (doc: DocumentRow) => void }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <DocumentFileIcon mimeType={doc.mimeType} />
      <div className="flex min-w-0 flex-col">
        {onOpen ? (
          <button
            type="button"
            onClick={() => onOpen(doc)}
            className="truncate text-left font-medium text-foreground hover:underline"
            title={doc.title}
          >
            {doc.title}
          </button>
        ) : (
          <span className="truncate font-medium">{doc.title}</span>
        )}
        <span className="truncate text-xs text-muted-foreground" title={doc.fileName}>
          {doc.fileName}
        </span>
      </div>
    </div>
  );
}

export function DocumentTypeLabel({ type, long = false }: { type: DocumentRow["documentType"]; long?: boolean }) {
  return (
    <span className="inline-flex h-5 items-center rounded-md bg-secondary px-2 text-xs font-medium whitespace-nowrap text-secondary-foreground">
      {long ? DOCUMENT_TYPE_LABELS[type] : DOCUMENT_TYPE_SHORT[type]}
    </span>
  );
}

/** Links to the driver / load / truck / trailer the document belongs to. `hide` skips the page's own entity. */
export function LinkedEntities({
  doc,
  hide,
  className,
}: {
  doc: DocumentRow;
  hide?: "driver" | "load" | "truck" | "trailer";
  className?: string;
}) {
  const items = [
    doc.driver && hide !== "driver"
      ? { key: "driver", href: `/drivers/${doc.driver.id}`, label: doc.driver.name, prefix: "Driver" }
      : null,
    doc.load && hide !== "load" ? { key: "load", href: `/loads/${doc.load.id}`, label: doc.load.number, prefix: "Load", mono: true } : null,
    doc.truck && hide !== "truck" ? { key: "truck", href: `/trucks/${doc.truck.id}`, label: doc.truck.unit, prefix: "Truck", mono: true } : null,
    doc.trailer && hide !== "trailer"
      ? { key: "trailer", href: `/trucks/trailers/${doc.trailer.id}`, label: doc.trailer.unit, prefix: "Trailer", mono: true }
      : null,
  ].filter(Boolean) as { key: string; href: string; label: string; prefix: string; mono?: boolean }[];

  if (!items.length) {
    return (
      <span className={cn("text-sm text-muted-foreground", className)}>
        {hide ? "—" : "Company"}
      </span>
    );
  }
  return (
    <ul className={cn("flex flex-col gap-0.5 text-sm", className)}>
      {items.map((i) => (
        <li key={i.key} className="truncate">
          <span className="text-xs text-muted-foreground">{i.prefix} </span>
          <Link href={i.href} className={cn("hover:underline", i.mono && "font-mono text-xs")}>
            {i.label}
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function DocumentExpiryCell({
  doc,
  ctx,
  layout = "stack",
}: {
  doc: DocumentRow;
  ctx: DocumentsContext;
  layout?: "stack" | "inline";
}) {
  return (
    <ExpiryDate
      date={doc.expiresOn}
      today={ctx.today}
      thresholdDays={expiryThresholdDays(doc.documentType, ctx)}
      layout={layout}
      emptyLabel="No expiry"
    />
  );
}

export function ReviewStatusBadge({ doc }: { doc: Pick<DocumentRow, "reviewStatus" | "archivedAt"> }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <StatusBadge
        domain="approval"
        value={doc.reviewStatus}
        label={doc.reviewStatus === "pending" ? "Pending" : REVIEW_STATUS_LABELS[doc.reviewStatus]}
      />
      {doc.archivedAt ? <StatusBadge domain="equipment" value="retired" label="Archived" dot={false} /> : null}
    </span>
  );
}

export function UploadedCell({ doc, ctx }: { doc: DocumentRow; ctx: DocumentsContext }) {
  return (
    <div className="flex flex-col text-sm">
      <span className="whitespace-nowrap tabular-nums">{formatInTz(doc.uploadedAt, ctx.timeZone, "short")}</span>
      <span className="truncate text-xs text-muted-foreground">{doc.uploaderName ?? "Unknown user"}</span>
    </div>
  );
}

/** Same-origin file URL; the route redirects to a short-lived signed Storage URL. */
export function documentFileHref(id: string, download = false): string {
  return `/documents/${id}/file${download ? "?download=1" : ""}`;
}
