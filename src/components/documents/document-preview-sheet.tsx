"use client";

import { Archive, ArchiveRestore, Download, ExternalLink, FileWarning, ShieldCheck, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { formatCalendarDate, formatInTz } from "@/domain/format";
import { DOCUMENT_TYPE_LABELS, formatFileSize } from "@/lib/validation/documents";

import {
  documentFileHref,
  DocumentExpiryCell,
  DocumentTypeLabel,
  LinkedEntities,
  ReviewStatusBadge,
} from "./document-cells";
import { DocumentAiAnalysis } from "./document-ai-analysis";
import type { DocumentRow, DocumentsContext } from "./types";

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  );
}

/**
 * Side sheet with the file preview (PDF in an <iframe>, images in an <img>)
 * and the document's metadata and actions. The file URL is same-origin
 * (/documents/{id}/file); that route authorizes the viewer and redirects to a
 * Storage URL signed for one minute, generated fresh on every request.
 */
export function DocumentPreviewSheet({
  document: doc,
  open,
  onOpenChange,
  context,
  canReview,
  canArchive,
  canDelete,
  canAnalyze = false,
  canApplyAi = false,
  onReview,
  onToggleArchive,
  onDelete,
  onAiApplied,
}: {
  document: DocumentRow | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  context: DocumentsContext;
  canReview: boolean;
  canArchive: boolean;
  canDelete: boolean;
  /** "Analyze with AI" (ai.use roles). */
  canAnalyze?: boolean;
  /** Apply AI-suggested dates (same rule as editing the document). */
  canApplyAi?: boolean;
  onReview?: (doc: DocumentRow) => void;
  onToggleArchive?: (doc: DocumentRow) => void;
  onDelete?: (doc: DocumentRow) => void;
  onAiApplied?: () => void;
}) {
  // Image loads retry twice (each request signs a fresh URL) before showing an error.
  const [imageTry, setImageTry] = useState<{ id: string; attempt: number } | null>(null);
  const attempt = doc && imageTry?.id === doc.id ? imageTry.attempt : 0;
  const imageFailed = attempt > 2;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-5xl" data-testid="document-preview-sheet">
        {doc ? (
          <>
            <SheetHeader className="border-b pr-12">
              <SheetTitle className="flex flex-wrap items-center gap-2 text-base">
                <span className="break-all">{doc.title}</span>
              </SheetTitle>
              <SheetDescription asChild>
                <div className="flex flex-wrap items-center gap-2">
                  <DocumentTypeLabel type={doc.documentType} long />
                  <ReviewStatusBadge doc={doc} />
                  <span className="text-xs">
                    {doc.fileName} · {formatFileSize(doc.sizeBytes)}
                  </span>
                </div>
              </SheetDescription>
            </SheetHeader>

            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 lg:flex-row">
              <div className="flex min-h-[420px] flex-1 items-center justify-center overflow-hidden rounded-lg border bg-muted/40">
                {doc.mimeType === "application/pdf" ? (
                  <iframe
                    key={doc.id}
                    src={documentFileHref(doc.id)}
                    title={`Preview of ${doc.title}`}
                    className="h-[70vh] min-h-[420px] w-full bg-white"
                    data-testid="document-preview-pdf"
                  />
                ) : imageFailed ? (
                  <div className="flex flex-col items-center gap-2 p-6 text-center text-sm text-muted-foreground">
                    <FileWarning className="size-6" aria-hidden />
                    The file for this document couldn&apos;t be loaded. It may be missing from storage.
                  </div>
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element -- private, short-lived signed URL; no optimizer
                  <img
                    key={`${doc.id}-${attempt}`}
                    src={attempt ? `${documentFileHref(doc.id)}?try=${attempt}` : documentFileHref(doc.id)}
                    alt={doc.title}
                    className="max-h-[75vh] w-auto max-w-full object-contain shadow-sm"
                    data-testid="document-preview-image"
                    onError={() => setImageTry({ id: doc.id, attempt: attempt + 1 })}
                  />
                )}
              </div>

              <div className="flex shrink-0 flex-col gap-4 lg:w-72">
              <dl className="grid grid-cols-2 content-start gap-x-4 gap-y-3 lg:grid-cols-1">
                <Item label="Type">{DOCUMENT_TYPE_LABELS[doc.documentType]}</Item>
                <Item label="Linked to">
                  <LinkedEntities doc={doc} />
                </Item>
                <Item label="Issued">{doc.issuedOn ? formatCalendarDate(doc.issuedOn) : "—"}</Item>
                <Item label="Expires">
                  <DocumentExpiryCell doc={doc} ctx={context} layout="inline" />
                </Item>
                <Item label="Uploaded">
                  {formatInTz(doc.uploadedAt, context.timeZone, "datetime")}
                  <span className="block text-xs text-muted-foreground">by {doc.uploaderName ?? "Unknown user"}</span>
                </Item>
                <Item label="Review">
                  {doc.reviewedAt ? (
                    <>
                      {doc.reviewStatus === "approved" ? "Approved" : doc.reviewStatus === "rejected" ? "Rejected" : "Reset"} by{" "}
                      {doc.reviewerName ?? "Unknown user"}
                      <span className="block text-xs text-muted-foreground">
                        {formatInTz(doc.reviewedAt, context.timeZone, "datetime")}
                      </span>
                    </>
                  ) : (
                    <span className="text-muted-foreground">Not reviewed yet</span>
                  )}
                  {doc.reviewNote ? (
                    <p className="mt-1 rounded-md bg-muted px-2 py-1 text-xs whitespace-pre-wrap" data-testid="document-review-note">
                      {doc.reviewNote}
                    </p>
                  ) : null}
                </Item>
                {doc.archivedAt ? (
                  <Item label="Archived">{formatInTz(doc.archivedAt, context.timeZone, "datetime")}</Item>
                ) : null}
                {doc.notes ? (
                  <Item label="Notes">
                    <p className="whitespace-pre-wrap">{doc.notes}</p>
                  </Item>
                ) : null}
              </dl>
              {canAnalyze ? <DocumentAiAnalysis doc={doc} canApply={canApplyAi} onApplied={onAiApplied} /> : null}
              </div>
            </div>

            <SheetFooter className="flex-row flex-wrap justify-end gap-2 border-t">
              <Button asChild variant="outline" size="sm">
                <a href={documentFileHref(doc.id)} target="_blank" rel="noopener noreferrer">
                  <ExternalLink aria-hidden />
                  Open
                </a>
              </Button>
              <Button asChild variant="outline" size="sm">
                <a href={documentFileHref(doc.id, true)} rel="noopener noreferrer">
                  <Download aria-hidden />
                  Download
                </a>
              </Button>
              {canArchive && onToggleArchive ? (
                <Button variant="outline" size="sm" onClick={() => onToggleArchive(doc)}>
                  {doc.archivedAt ? <ArchiveRestore aria-hidden /> : <Archive aria-hidden />}
                  {doc.archivedAt ? "Restore" : "Archive"}
                </Button>
              ) : null}
              {canDelete && onDelete ? (
                <Button variant="destructive" size="sm" onClick={() => onDelete(doc)}>
                  <Trash2 aria-hidden />
                  Delete
                </Button>
              ) : null}
              {canReview && onReview && !doc.archivedAt ? (
                <Button size="sm" onClick={() => onReview(doc)}>
                  <ShieldCheck aria-hidden />
                  {doc.reviewStatus === "pending" ? "Review" : "Change review"}
                </Button>
              ) : null}
            </SheetFooter>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
