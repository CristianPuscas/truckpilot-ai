"use client";

import { Check, Loader2, X } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { DOCUMENT_TYPE_LABELS } from "@/lib/validation/documents";
import { reviewDocument } from "@/server/actions/documents";

import { ReviewStatusBadge } from "./document-cells";
import type { DocumentRow } from "./types";

/** Approve or reject a document with a note (admin and safety; rejecting requires a note). */
export function DocumentReviewDialog({
  document: doc,
  open,
  onOpenChange,
  onReviewed,
}: {
  document: DocumentRow | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReviewed?: (status: "approved" | "rejected") => void;
}) {
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function change(next: boolean) {
    if (pending) return;
    if (next) {
      setNote(doc?.reviewNote ?? "");
      setNoteError(null);
    }
    onOpenChange(next);
  }

  function decide(decision: "approved" | "rejected") {
    if (!doc) return;
    if (decision === "rejected" && !note.trim()) {
      setNoteError("Explain why the document is rejected");
      return;
    }
    startTransition(async () => {
      const r = await reviewDocument({ id: doc.id, decision, note });
      if (!r.ok) {
        if (r.error.fieldErrors?.note?.[0]) setNoteError(r.error.fieldErrors.note[0]);
        toast.error(r.error.message);
        return;
      }
      toast.success(decision === "approved" ? "Document approved" : "Document rejected", { description: doc.title });
      onOpenChange(false);
      setNote("");
      onReviewed?.(decision);
    });
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className="sm:max-w-md" data-testid="document-review-dialog">
        <DialogHeader>
          <DialogTitle>Review document</DialogTitle>
          <DialogDescription>
            {doc ? (
              <>
                {doc.title} · {DOCUMENT_TYPE_LABELS[doc.documentType]}
              </>
            ) : null}
          </DialogDescription>
        </DialogHeader>
        {doc ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            Current status <ReviewStatusBadge doc={doc} />
          </div>
        ) : null}
        <Field data-invalid={Boolean(noteError)}>
          <FieldLabel htmlFor="document-review-note">Review note</FieldLabel>
          <Textarea
            id="document-review-note"
            rows={3}
            maxLength={1000}
            value={note}
            disabled={pending}
            onChange={(e) => {
              setNote(e.target.value);
              setNoteError(null);
            }}
            placeholder="e.g. Signature and dates checked against the original"
          />
          <FieldDescription>Required to reject; optional to approve.</FieldDescription>
          {noteError ? <FieldError>{noteError}</FieldError> : null}
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => change(false)} disabled={pending}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" onClick={() => decide("rejected")} disabled={pending}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : <X aria-hidden />}
            Reject
          </Button>
          <Button type="button" onClick={() => decide("approved")} disabled={pending}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />}
            Approve
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
