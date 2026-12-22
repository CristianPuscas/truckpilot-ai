"use client";

import { Archive, ArchiveRestore, Download, Eye, ShieldCheck, Trash2 } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { can } from "@/lib/auth/permissions";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { deleteDocument, setDocumentArchived } from "@/server/actions/documents";

import { documentFileHref } from "./document-cells";
import { DocumentPreviewSheet } from "./document-preview-sheet";
import { DocumentReviewDialog } from "./document-review-dialog";
import type { DocumentPermissions, DocumentRow, DocumentsContext } from "./types";

/** Dispatchers archive only their own pending uploads (RLS mirror); admin + safety any. */
export function canArchiveDocument(doc: DocumentRow, p: DocumentPermissions): boolean {
  if (p.role === "admin" || p.role === "safety") return true;
  return p.canUpload && doc.uploadedBy === p.userId && doc.reviewStatus === "pending";
}

/**
 * Shared preview / review / archive / delete wiring for the documents tables.
 * Returns row-menu items and the dialogs to render once.
 */
export function useDocumentActions({
  permissions,
  context,
  onChanged,
}: {
  permissions: DocumentPermissions;
  context: DocumentsContext;
  /** Called after a successful change (refresh the data source). */
  onChanged: () => void;
}) {
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<DocumentRow | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [reviewDoc, setReviewDoc] = useState<DocumentRow | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [deleteDoc, setDeleteDoc] = useState<DocumentRow | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const openPreview = useCallback((doc: DocumentRow) => {
    setPreviewDoc(doc);
    setPreviewId(doc.id);
    setPreviewOpen(true);
  }, []);

  /** Keeps the open preview in sync with refreshed rows. */
  const syncRows = useCallback(
    (rows: DocumentRow[]) => {
      if (!previewId) return;
      const fresh = rows.find((r) => r.id === previewId);
      if (fresh) setPreviewDoc(fresh);
    },
    [previewId],
  );

  function openReview(doc: DocumentRow) {
    setReviewDoc(doc);
    setReviewOpen(true);
  }

  function requestDelete(doc: DocumentRow) {
    setDeleteDoc(doc);
    setDeleteOpen(true);
  }

  async function toggleArchive(doc: DocumentRow) {
    const archived = !doc.archivedAt;
    const r = await setDocumentArchived({ id: doc.id, archived });
    if (!r.ok) {
      toast.error(r.error.message);
      return;
    }
    toast.success(archived ? "Document archived" : "Document restored", { description: doc.title });
    if (archived) setPreviewOpen(false);
    onChanged();
  }

  function menuItems(doc: DocumentRow): ReactNode {
    const archive = canArchiveDocument(doc, permissions);
    return (
      <>
        <DropdownMenuItem onSelect={() => openPreview(doc)}>
          <Eye aria-hidden />
          Preview
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <a href={documentFileHref(doc.id, true)}>
            <Download aria-hidden />
            Download
          </a>
        </DropdownMenuItem>
        {permissions.canReview || archive || permissions.canDelete ? <DropdownMenuSeparator /> : null}
        {permissions.canReview && !doc.archivedAt ? (
          <DropdownMenuItem onSelect={() => openReview(doc)}>
            <ShieldCheck aria-hidden />
            {doc.reviewStatus === "pending" ? "Review" : "Change review"}
          </DropdownMenuItem>
        ) : null}
        {archive ? (
          <DropdownMenuItem onSelect={() => void toggleArchive(doc)}>
            {doc.archivedAt ? <ArchiveRestore aria-hidden /> : <Archive aria-hidden />}
            {doc.archivedAt ? "Restore" : "Archive"}
          </DropdownMenuItem>
        ) : null}
        {permissions.canDelete ? (
          <DropdownMenuItem variant="destructive" onSelect={() => requestDelete(doc)}>
            <Trash2 aria-hidden />
            Delete
          </DropdownMenuItem>
        ) : null}
      </>
    );
  }

  const dialogs = (
    <>
      <DocumentPreviewSheet
        document={previewDoc}
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        context={context}
        canReview={permissions.canReview}
        canArchive={previewDoc ? canArchiveDocument(previewDoc, permissions) : false}
        canDelete={permissions.canDelete}
        canAnalyze={can(permissions.role, "ai.use")}
        canApplyAi={previewDoc ? canArchiveDocument(previewDoc, permissions) : false}
        onAiApplied={onChanged}
        onReview={openReview}
        onToggleArchive={(d) => void toggleArchive(d)}
        onDelete={requestDelete}
      />
      {permissions.canReview ? (
        <DocumentReviewDialog
          document={reviewDoc}
          open={reviewOpen}
          onOpenChange={setReviewOpen}
          onReviewed={() => onChanged()}
        />
      ) : null}
      {permissions.canDelete ? (
        <ConfirmDialog
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
          destructive
          title="Delete this document?"
          description={
            deleteDoc
              ? `“${deleteDoc.title}” and its file are removed permanently. The deletion is recorded in the audit log. Archive instead if you may need it later.`
              : undefined
          }
          confirmLabel="Delete document"
          onConfirm={async () => {
            if (!deleteDoc) return;
            const r = await deleteDocument({ id: deleteDoc.id });
            if (!r.ok) {
              toast.error(r.error.message);
              return false;
            }
            toast.success("Document deleted", { description: deleteDoc.title });
            setPreviewOpen(false);
            onChanged();
          }}
        />
      ) : null}
    </>
  );

  return { openPreview, menuItems, dialogs, syncRows };
}
