"use client";

import { FileUp, Loader2, Upload, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  checkFileFacts,
  contentMismatchMessage,
  DOCUMENT_ACCEPT,
  DOCUMENT_TYPE_LABELS,
  DOCUMENT_TYPES,
  EXPIRING_TYPES,
  fileExtension,
  formatFileSize,
  requiredLinkMessage,
  sniffMimeType,
  SNIFF_BYTES,
  type AllowedMimeType,
  type DocumentType,
} from "@/lib/validation/documents";
import {
  cancelDocumentUpload,
  createDocumentUpload,
  finalizeDocumentUpload,
  type DocumentUploadTicket,
} from "@/server/actions/documents";

import { DocumentFileIcon } from "./document-cells";
import { LinkCombobox } from "./link-combobox";
import type { DocumentLinkOptions, DocumentLinkProps } from "./types";

/**
 * Upload dialog (ARCHITECTURE_PLAN §3.6 signed-upload flow):
 *  1. pre-checks the file here (extension, size, browser type, magic bytes);
 *  2. `createDocumentUpload` validates the metadata on the server and returns a
 *     signed upload URL for a server-chosen path;
 *  3. the browser PUTs the file straight to Storage (progress shown);
 *  4. `finalizeDocumentUpload` verifies the stored object (size, real type) and
 *     creates the documents row. Any failure or cancel removes the object.
 * No keys or secrets are used here; the signed URL is valid for one path only.
 *
 * Pass `driverId` / `loadId` / `truckId` / `trailerId` to pin links (shown
 * read-only); other links can still be picked.
 */
export type DocumentUploadDialogProps = DocumentLinkProps & {
  /** Element that opens the dialog. Defaults to an "Upload document" button. */
  trigger?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Preselected document type (e.g. "bol" on a load). */
  defaultType?: DocumentType;
  /** Called with the new document id after a successful upload. */
  onUploaded?: (documentId: string) => void;
};

type Phase = "idle" | "preparing" | "uploading" | "verifying";
type Errors = Partial<Record<"file" | "documentType" | "title" | "driverId" | "loadId" | "truckId" | "trailerId" | "issuedOn" | "expiresOn" | "notes" | "_form", string>>;

const EMPTY_OPTIONS: DocumentLinkOptions = { drivers: [], loads: [], trucks: [], trailers: [] };

/** PUTs the file to the signed upload URL with progress; resolves on 2xx. */
function putToSignedUrl(
  ticket: DocumentUploadTicket,
  file: File,
  onProgress: (pct: number) => void,
  xhrRef: { current: XMLHttpRequest | null },
): Promise<void> {
  return new Promise((resolve, reject) => {
    const body = new FormData();
    body.append("cacheControl", "3600");
    // Send with the validated MIME type, whatever the browser guessed.
    body.append("", file.slice(0, file.size, ticket.mimeType), file.name);
    const xhr = new XMLHttpRequest();
    xhrRef.current = xhr;
    xhr.open("PUT", ticket.signedUrl);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      xhrRef.current = null;
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else {
        let message = `Storage rejected the file (HTTP ${xhr.status}).`;
        try {
          const parsed = JSON.parse(xhr.responseText) as { message?: string };
          if (parsed.message) message = `Storage rejected the file: ${parsed.message}`;
        } catch {
          // keep the generic message
        }
        reject(new Error(message));
      }
    };
    xhr.onerror = () => {
      xhrRef.current = null;
      reject(new Error("The upload failed. Check your connection and try again."));
    };
    xhr.onabort = () => {
      xhrRef.current = null;
      reject(new DOMException("Upload cancelled", "AbortError"));
    };
    xhr.send(body);
  });
}

function titleFromFileName(name: string): string {
  const ext = fileExtension(name);
  const stem = ext ? name.slice(0, -(ext.length + 1)) : name;
  return stem.replace(/[_]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
}

export function DocumentUploadDialog({
  driverId,
  loadId,
  truckId,
  trailerId,
  trigger,
  open: controlledOpen,
  onOpenChange,
  defaultType = "other",
  onUploaded,
}: DocumentUploadDialogProps) {
  const router = useRouter();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;

  const fixed = { driverId: driverId ?? null, loadId: loadId ?? null, truckId: truckId ?? null, trailerId: trailerId ?? null };
  const [file, setFile] = useState<File | null>(null);
  const [mimeType, setMimeType] = useState<AllowedMimeType | null>(null);
  const [documentType, setDocumentType] = useState<DocumentType>(defaultType);
  const [title, setTitle] = useState("");
  const [titleTouched, setTitleTouched] = useState(false);
  const [links, setLinks] = useState(fixed);
  const [issuedOn, setIssuedOn] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [notes, setNotes] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [options, setOptions] = useState<DocumentLinkOptions>(EMPTY_OPTIONS);
  const [optionsState, setOptionsState] = useState<"loading" | "ready" | "error">("loading");

  const inputRef = useRef<HTMLInputElement>(null);
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const ticketRef = useRef<DocumentUploadTicket | null>(null);
  const busy = phase !== "idle";

  function reset() {
    setFile(null);
    setMimeType(null);
    setDocumentType(defaultType);
    setTitle("");
    setTitleTouched(false);
    setLinks(fixed);
    setIssuedOn("");
    setExpiresOn("");
    setNotes("");
    setErrors({});
    setPhase("idle");
    setProgress(0);
  }

  // Link pickers load lazily the first time the dialog opens.
  const optionsStarted = useRef(false);
  useEffect(() => {
    if (!open || optionsStarted.current) return;
    optionsStarted.current = true;
    fetch("/documents/link-options", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        setOptions((await res.json()) as DocumentLinkOptions);
        setOptionsState("ready");
      })
      .catch(() => setOptionsState("error"));
  }, [open]);

  function setOpen(next: boolean) {
    if (!next && busy) {
      // Closing mid-upload cancels it and removes whatever reached storage.
      xhrRef.current?.abort();
      const t = ticketRef.current;
      if (t) void cancelDocumentUpload({ intentId: t.intentId });
      ticketRef.current = null;
    }
    if (!next) reset();
    if (controlledOpen === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  }

  async function chooseFile(next: File | null) {
    setErrors((e) => ({ ...e, file: undefined, _form: undefined }));
    if (!next) return;
    const facts = checkFileFacts(next.name, next.size, next.type);
    if (!facts.ok) {
      setFile(null);
      setMimeType(null);
      setErrors((e) => ({ ...e, file: facts.message }));
      return;
    }
    const head = new Uint8Array(await next.slice(0, SNIFF_BYTES).arrayBuffer());
    const mismatch = contentMismatchMessage(facts.mimeType, sniffMimeType(head));
    if (mismatch) {
      setFile(null);
      setMimeType(null);
      setErrors((e) => ({ ...e, file: mismatch }));
      return;
    }
    setFile(next);
    setMimeType(facts.mimeType);
    if (!titleTouched || !title.trim()) setTitle(titleFromFileName(next.name));
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    if (busy) return;
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) void chooseFile(dropped);
  }

  async function submit() {
    const nextErrors: Errors = {};
    if (!file || !mimeType) nextErrors.file = errors.file ?? "Choose a PDF, JPG, PNG or WebP file";
    if (!title.trim()) nextErrors.title = "Title is required";
    if (issuedOn && expiresOn && expiresOn < issuedOn) nextErrors.expiresOn = "Expiry date can't be before the issue date";
    const linkIssue = requiredLinkMessage(documentType, links);
    if (linkIssue) nextErrors[linkIssue.field as keyof Errors] = linkIssue.message;
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length || !file || !mimeType) return;

    setPhase("preparing");
    setProgress(0);
    const res = await createDocumentUpload({
      documentType,
      title,
      fileName: file.name,
      mimeType,
      sizeBytes: file.size,
      driverId: links.driverId,
      loadId: links.loadId,
      truckId: links.truckId,
      trailerId: links.trailerId,
      issuedOn: issuedOn || null,
      expiresOn: expiresOn || null,
      notes,
    });
    if (!res.ok) {
      const fe: Errors = {};
      for (const [k, v] of Object.entries(res.error.fieldErrors ?? {})) {
        const key = (k === "fileName" || k === "mimeType" || k === "sizeBytes" ? "file" : k) as keyof Errors;
        if (v?.[0]) fe[key] = v[0];
      }
      setErrors({ ...fe, _form: Object.keys(fe).length ? undefined : res.error.message });
      setPhase("idle");
      return;
    }
    const ticket = res.data;
    ticketRef.current = ticket;

    try {
      setPhase("uploading");
      await putToSignedUrl(ticket, file, setProgress, xhrRef);
    } catch (err) {
      ticketRef.current = null;
      await cancelDocumentUpload({ intentId: ticket.intentId });
      if (err instanceof DOMException && err.name === "AbortError") return;
      setErrors({ _form: err instanceof Error ? err.message : "The upload failed." });
      setPhase("idle");
      return;
    }

    setPhase("verifying");
    const fin = await finalizeDocumentUpload({ intentId: ticket.intentId });
    ticketRef.current = null;
    if (!fin.ok) {
      setErrors(fin.error.fieldErrors?.file?.[0] ? { file: fin.error.fieldErrors.file[0] } : { _form: fin.error.message });
      if (fin.error.fieldErrors?.file) {
        setFile(null);
        setMimeType(null);
      }
      setPhase("idle");
      return;
    }
    toast.success("Document uploaded", { description: `${title.trim()} is pending review.` });
    onUploaded?.(fin.data.id);
    router.refresh();
    if (controlledOpen === undefined) setUncontrolledOpen(false);
    onOpenChange?.(false);
    reset();
  }

  const linkFields: { key: "driverId" | "loadId" | "truckId" | "trailerId"; label: string; options: keyof DocumentLinkOptions; noun: string }[] = [
    { key: "driverId", label: "Driver", options: "drivers", noun: "driver" },
    { key: "loadId", label: "Load", options: "loads", noun: "load" },
    { key: "truckId", label: "Truck", options: "trucks", noun: "truck" },
    { key: "trailerId", label: "Trailer", options: "trailers", noun: "trailer" },
  ];
  const showExpiryFirst = EXPIRING_TYPES.includes(documentType);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {trigger !== null ? (
        <DialogTrigger asChild>
          {trigger ?? (
            <Button size="sm">
              <Upload aria-hidden />
              Upload document
            </Button>
          )}
        </DialogTrigger>
      ) : null}
      <DialogContent
        className="max-h-[92vh] overflow-y-auto sm:max-w-xl"
        data-testid="document-upload-dialog"
        onInteractOutside={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>Upload document</DialogTitle>
          <DialogDescription>
            PDF, JPG, PNG or WebP up to 20 MB. Files go straight to private storage; Admin or Safety review them.
          </DialogDescription>
        </DialogHeader>

        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
          noValidate
        >
          <Field data-invalid={Boolean(errors.file)}>
            <FieldLabel htmlFor="document-file">File *</FieldLabel>
            <div
              role="button"
              tabIndex={0}
              aria-label="Choose a file or drop it here"
              data-testid="document-dropzone"
              data-dragging={dragging || undefined}
              onClick={() => !busy && inputRef.current?.click()}
              onKeyDown={(e) => {
                if ((e.key === "Enter" || e.key === " ") && !busy) {
                  e.preventDefault();
                  inputRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                if (!busy) setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={cn(
                "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-6 text-center transition-colors",
                dragging ? "border-primary bg-primary/5" : "border-border bg-muted/30 hover:bg-muted/50",
                errors.file && "border-destructive",
                busy && "cursor-default opacity-70",
              )}
            >
              {file && mimeType ? (
                <div className="flex w-full items-center gap-3 text-left">
                  <DocumentFileIcon mimeType={mimeType} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{file.name}</p>
                    <p className="text-xs text-muted-foreground">{formatFileSize(file.size)}</p>
                  </div>
                  {!busy ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Remove file"
                      onClick={(e) => {
                        e.stopPropagation();
                        setFile(null);
                        setMimeType(null);
                      }}
                    >
                      <X aria-hidden />
                    </Button>
                  ) : null}
                </div>
              ) : (
                <>
                  <FileUp className="size-6 text-muted-foreground" aria-hidden />
                  <p className="text-sm">
                    <span className="font-medium text-foreground">Click to choose</span>{" "}
                    <span className="text-muted-foreground">or drag a file here</span>
                  </p>
                  <p className="text-xs text-muted-foreground">PDF, JPG, PNG, WebP · max 20 MB</p>
                </>
              )}
            </div>
            <input
              ref={inputRef}
              id="document-file"
              type="file"
              accept={DOCUMENT_ACCEPT}
              className="sr-only"
              tabIndex={-1}
              disabled={busy}
              onChange={(e) => {
                void chooseFile(e.target.files?.[0] ?? null);
                e.target.value = "";
              }}
            />
            {errors.file ? <FieldError data-testid="document-file-error">{errors.file}</FieldError> : null}
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field data-invalid={Boolean(errors.documentType)}>
              <FieldLabel htmlFor="document-type">Document type *</FieldLabel>
              <Select value={documentType} onValueChange={(v) => setDocumentType(v as DocumentType)} disabled={busy}>
                <SelectTrigger id="document-type" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DOCUMENT_TYPES.map((t) => (
                    <SelectItem key={t} value={t}>
                      {DOCUMENT_TYPE_LABELS[t]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {errors.documentType ? <FieldError>{errors.documentType}</FieldError> : null}
            </Field>
            <Field data-invalid={Boolean(errors.title)}>
              <FieldLabel htmlFor="document-title">Title *</FieldLabel>
              <Input
                id="document-title"
                value={title}
                maxLength={200}
                disabled={busy}
                aria-invalid={Boolean(errors.title)}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setTitleTouched(true);
                }}
                placeholder="e.g. BOL — Dallas pickup"
              />
              {errors.title ? <FieldError>{errors.title}</FieldError> : null}
            </Field>
          </div>

          <fieldset className="flex flex-col gap-3 rounded-lg border p-3">
            <legend className="px-1 text-xs font-medium text-muted-foreground">Linked to</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {linkFields.map((f) => {
                const pinned = Boolean(fixed[f.key]);
                const pinnedLabel =
                  options[f.options].find((o) => o.id === fixed[f.key])?.label ?? (optionsState === "ready" ? "This record" : "Loading…");
                return (
                  <Field key={f.key} data-invalid={Boolean(errors[f.key])}>
                    <FieldLabel htmlFor={`document-link-${f.key}`}>{f.label}</FieldLabel>
                    {pinned ? (
                      <div
                        id={`document-link-${f.key}`}
                        className="flex h-8 items-center rounded-md border bg-muted/50 px-2.5 text-sm"
                        title="Set by the page you are on"
                      >
                        <span className="truncate">{pinnedLabel}</span>
                      </div>
                    ) : (
                      <LinkCombobox
                        id={`document-link-${f.key}`}
                        value={links[f.key]}
                        onChange={(v) => {
                          setLinks((l) => ({ ...l, [f.key]: v }));
                          setErrors((e) => ({ ...e, [f.key]: undefined, truckId: f.key === "trailerId" ? undefined : e.truckId }));
                        }}
                        options={options[f.options]}
                        placeholder={`No ${f.noun}`}
                        searchPlaceholder={`Search ${f.noun}s…`}
                        emptyLabel={optionsState === "error" ? "Couldn't load the list." : `No ${f.noun}s found.`}
                        loading={optionsState === "loading"}
                        disabled={busy}
                        invalid={Boolean(errors[f.key])}
                      />
                    )}
                    {errors[f.key] ? <FieldError>{errors[f.key]}</FieldError> : null}
                  </Field>
                );
              })}
            </div>
            <FieldDescription>
              Leave all empty for company documents. CDL and medical cards need a driver; BOL, POD and rate
              confirmations a load; registration and inspection reports a truck or trailer.
            </FieldDescription>
          </fieldset>

          <div className={cn("grid gap-4 sm:grid-cols-2", showExpiryFirst && "[&>*:first-child]:order-2")}>
            <Field data-invalid={Boolean(errors.issuedOn)}>
              <FieldLabel htmlFor="document-issued">Issued on</FieldLabel>
              <Input id="document-issued" type="date" value={issuedOn} disabled={busy} onChange={(e) => setIssuedOn(e.target.value)} />
              {errors.issuedOn ? <FieldError>{errors.issuedOn}</FieldError> : null}
            </Field>
            <Field data-invalid={Boolean(errors.expiresOn)}>
              <FieldLabel htmlFor="document-expires">Expires on{showExpiryFirst ? " (recommended)" : ""}</FieldLabel>
              <Input
                id="document-expires"
                type="date"
                value={expiresOn}
                disabled={busy}
                aria-invalid={Boolean(errors.expiresOn)}
                onChange={(e) => {
                  setExpiresOn(e.target.value);
                  setErrors((er) => ({ ...er, expiresOn: undefined }));
                }}
              />
              {errors.expiresOn ? <FieldError>{errors.expiresOn}</FieldError> : null}
            </Field>
          </div>

          <Field data-invalid={Boolean(errors.notes)}>
            <FieldLabel htmlFor="document-notes">Notes</FieldLabel>
            <Textarea id="document-notes" rows={2} maxLength={2000} value={notes} disabled={busy} onChange={(e) => setNotes(e.target.value)} />
            {errors.notes ? <FieldError>{errors.notes}</FieldError> : null}
          </Field>

          {busy ? (
            <div className="flex flex-col gap-1.5" aria-live="polite">
              <Progress value={phase === "preparing" ? 0 : phase === "verifying" ? 100 : progress} />
              <p className="text-xs text-muted-foreground">
                {phase === "preparing"
                  ? "Preparing a secure upload…"
                  : phase === "uploading"
                    ? `Uploading… ${progress}%`
                    : "Verifying the file…"}
              </p>
            </div>
          ) : null}
          {errors._form ? (
            <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" data-testid="document-upload-error">
              {errors._form}
            </p>
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Upload aria-hidden />}
              Upload
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
