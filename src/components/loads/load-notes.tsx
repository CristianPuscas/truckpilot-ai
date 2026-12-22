"use client";

import { Loader2, MessageSquarePlus } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { formatInTz } from "@/domain/format";
import { addLoadNote } from "@/server/actions/loads";

import type { LoadNote } from "./types";

/** Append-only dispatcher notes (load_notes). Admin and Dispatch add; everyone reads. */
export function LoadNotes({
  loadId,
  notes,
  canWrite,
  timeZone,
}: {
  loadId: string;
  notes: LoadNote[];
  canWrite: boolean;
  timeZone: string;
}) {
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!body.trim()) {
      setError("Write a note");
      return;
    }
    startTransition(async () => {
      const r = await addLoadNote({ loadId, body });
      if (!r.ok) {
        const fieldError = r.error.fieldErrors?.body?.[0];
        if (fieldError) setError(fieldError);
        else toast.error(r.error.message);
        return;
      }
      setBody("");
      setError(null);
      toast.success("Note added");
    });
  }

  return (
    <div className="space-y-4" data-testid="load-notes">
      {canWrite ? (
        <form onSubmit={submit} className="space-y-2" aria-label="Add a note">
          <Field data-invalid={Boolean(error)}>
            <FieldLabel htmlFor="load-note-body" className="sr-only">
              Note
            </FieldLabel>
            <Textarea
              id="load-note-body"
              rows={2}
              maxLength={2000}
              placeholder="Add a note for dispatch (appointment changes, driver calls, lumper receipts…)"
              value={body}
              onChange={(e) => {
                setBody(e.target.value);
                if (error) setError(null);
              }}
              aria-invalid={Boolean(error)}
            />
            {error ? <FieldError>{error}</FieldError> : null}
          </Field>
          <Button type="submit" size="sm" variant="outline" disabled={pending}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : <MessageSquarePlus aria-hidden />}
            Add note
          </Button>
        </form>
      ) : null}
      {notes.length ? (
        <ul className="space-y-3">
          {notes.map((n) => (
            <li key={n.id} className="rounded-md border bg-muted/30 px-3 py-2" data-testid="load-note">
              <p className="text-sm whitespace-pre-wrap">{n.body}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {n.authorName ?? "Unknown"} · {formatInTz(n.createdAt, timeZone, "datetime")}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No notes yet.</p>
      )}
    </div>
  );
}
