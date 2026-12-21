"use client";

import { AlertTriangle, Download, FileUp, Loader2, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { formatInTz } from "@/domain/format";
import { DUTY_STATUS_LABELS } from "@/lib/validation/duty-events";
import { ELD_CSV_COLUMNS, ELD_IMPORT_LIMITS, eldCsvTemplate } from "@/lib/validation/eld-import";
import { commitEldImport, previewEldImport } from "@/server/actions/duty-events";

import type { EldCommitResult, EldPreview } from "./correction-types";

const STATE_LABEL = { new: "New", duplicate: "Already imported", error: "Error" } as const;
const STATE_VARIANT = { new: "default", duplicate: "secondary", error: "destructive" } as const;

/**
 * ELD CSV import (admin and safety): choose a file → preview with row-level
 * errors → commit. Commit is refused while any row has an error; rows whose
 * source_ref was already imported for that driver are skipped (idempotent).
 */
export function EldImport({ onCommitted }: { onCommitted?: (r: EldCommitResult) => void }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [csv, setCsv] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [preview, setPreview] = useState<EldPreview | null>(null);
  const [result, setResult] = useState<EldCommitResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [previewing, startPreview] = useTransition();
  const [committing, startCommit] = useTransition();
  const busy = previewing || committing;

  async function onFile(file: File | undefined) {
    setPreview(null);
    setResult(null);
    setError(null);
    if (!file) {
      setCsv(null);
      setFileName(null);
      return;
    }
    if (file.size > ELD_IMPORT_LIMITS.maxBytes) {
      setCsv(null);
      setFileName(file.name);
      setError(`The file is ${Math.ceil(file.size / 1024)} KB; the limit is ${ELD_IMPORT_LIMITS.maxBytes / 1024} KB.`);
      return;
    }
    const text = await file.text();
    setCsv(text);
    setFileName(file.name);
    runPreview(text);
  }

  function runPreview(text = csv) {
    if (!text) return;
    startPreview(async () => {
      const r = await previewEldImport({ csv: text, fileName });
      if (!r.ok) {
        setError(r.error.message);
        setPreview(null);
        return;
      }
      setError(null);
      setPreview(r.data);
    });
  }

  function commit() {
    if (!csv) return;
    startCommit(async () => {
      const r = await commitEldImport({ csv, fileName });
      if (!r.ok) {
        setError(r.error.message);
        toast.error(r.error.message);
        return;
      }
      setResult(r.data);
      toast.success(`Imported ${r.data.inserted} event${r.data.inserted === 1 ? "" : "s"}`, {
        description: r.data.skipped ? `${r.data.skipped} already-imported row(s) skipped.` : undefined,
      });
      onCommitted?.(r.data);
      router.refresh();
      // Refresh the preview: every row is now "already imported".
      runPreview(csv);
    });
  }

  function downloadTemplate() {
    const blob = new Blob([eldCsvTemplate(Date.now())], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "eld-import-template.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  const canCommit = Boolean(preview && !preview.fileErrors.length && preview.errorRows === 0 && preview.newRows > 0);

  return (
    <div className="flex flex-col gap-4" data-testid="eld-import">
      <Field>
        <FieldLabel htmlFor="eld-file">ELD CSV file</FieldLabel>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            ref={fileRef}
            id="eld-file"
            type="file"
            accept=".csv,text/csv"
            className="max-w-sm"
            disabled={busy}
            onChange={(e) => void onFile(e.target.files?.[0])}
          />
          <Button type="button" variant="ghost" size="sm" onClick={downloadTemplate}>
            <Download aria-hidden /> Template
          </Button>
        </div>
        <FieldDescription>
          Columns: <span className="font-mono">{ELD_CSV_COLUMNS.join(",")}</span>. Times are ISO-8601 with a timezone
          (e.g. <span className="font-mono">2026-12-20T13:00:00Z</span>); status is off_duty, sleeper_berth, driving or
          on_duty_not_driving (OFF/SB/D/ON accepted). Up to {ELD_IMPORT_LIMITS.maxRows} rows and{" "}
          {ELD_IMPORT_LIMITS.maxBytes / 1024} KB. source_ref (the ELD record id) makes re-imports safe.
        </FieldDescription>
      </Field>

      {error ? (
        <Alert variant="destructive">
          <AlertTriangle aria-hidden />
          <AlertTitle>Import problem</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {previewing ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden /> Checking the file…
        </div>
      ) : null}

      {preview ? (
        <div className="flex flex-col gap-3" data-testid="eld-preview">
          {preview.fileErrors.length ? (
            <Alert variant="destructive">
              <AlertTriangle aria-hidden />
              <AlertTitle>The file cannot be imported</AlertTitle>
              <AlertDescription>
                <ul className="list-disc pl-4">
                  {preview.fileErrors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          ) : (
            <div className="flex flex-wrap items-center gap-2 text-[13px]" data-testid="eld-summary">
              <span className="text-muted-foreground">{preview.totalRows} rows:</span>
              <Badge>{preview.newRows} new</Badge>
              <Badge variant="secondary">{preview.duplicateRows} already imported</Badge>
              <Badge variant={preview.errorRows ? "destructive" : "outline"}>{preview.errorRows} with errors</Badge>
            </div>
          )}

          {preview.rows.length ? (
            <div className="max-h-80 overflow-auto rounded-md border">
              <table className="w-full text-[12.5px]">
                <thead className="sticky top-0 bg-muted">
                  <tr className="text-left text-xs text-muted-foreground">
                    <th className="px-2 py-1.5 font-medium">Line</th>
                    <th className="px-2 py-1.5 font-medium">Driver</th>
                    <th className="px-2 py-1.5 font-medium">Status</th>
                    <th className="px-2 py-1.5 font-medium">Started (driver time)</th>
                    <th className="px-2 py-1.5 font-medium">source_ref</th>
                    <th className="px-2 py-1.5 font-medium">Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {preview.rows.map((r) => (
                    <tr key={r.line} className={r.state === "error" ? "bg-red-50 dark:bg-red-950/30" : undefined}>
                      <td className="px-2 py-1 font-mono tabular-nums">{r.line}</td>
                      <td className="px-2 py-1">
                        <span className="font-mono">{r.driverCode || "—"}</span>
                        {r.driverName ? <span className="text-muted-foreground"> · {r.driverName}</span> : null}
                      </td>
                      <td className="px-2 py-1">{r.status ? DUTY_STATUS_LABELS[r.status] : "—"}</td>
                      <td className="px-2 py-1 font-mono whitespace-nowrap">
                        {r.startedAt
                          ? r.driverTimezone
                            ? formatInTz(r.startedAt, r.driverTimezone, "datetime24")
                            : r.startedAt
                          : "—"}
                      </td>
                      <td className="px-2 py-1 font-mono">{r.sourceRef || "—"}</td>
                      <td className="px-2 py-1">
                        <Badge variant={STATE_VARIANT[r.state]}>{STATE_LABEL[r.state]}</Badge>
                        {r.errors.length ? (
                          <ul className="mt-0.5 text-[11.5px] text-destructive" data-testid="eld-row-errors">
                            {r.errors.map((e) => (
                              <li key={e}>{e}</li>
                            ))}
                          </ul>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" onClick={commit} disabled={!canCommit || busy}>
              {committing ? <Loader2 className="animate-spin" aria-hidden /> : <Upload aria-hidden />}
              Import {preview.newRows} new event{preview.newRows === 1 ? "" : "s"}
            </Button>
            <Button type="button" variant="outline" onClick={() => runPreview()} disabled={!csv || busy}>
              Re-check
            </Button>
            {preview.errorRows > 0 ? (
              <span className="text-[13px] text-destructive">Fix the rows with errors and choose the file again.</span>
            ) : null}
          </div>
        </div>
      ) : null}

      {result ? (
        <p className="text-[13px] text-muted-foreground" data-testid="eld-result">
          Last import: {result.inserted} inserted, {result.skipped} skipped (already imported), {result.drivers} driver
          {result.drivers === 1 ? "" : "s"} recalculated.
        </p>
      ) : null}
    </div>
  );
}

/** EldImport in a dialog, opened by `trigger` (defaults to an "Import ELD CSV" button). */
export function EldImportDialog({ trigger }: { trigger?: ReactNode }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        {trigger ?? (
          <Button size="sm" variant="outline">
            <FileUp aria-hidden /> Import ELD CSV
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Import ELD duty-status events</DialogTitle>
          <DialogDescription>
            Preview first: nothing is written until you import. Imported events are appended with origin “ELD import”
            and never edited afterwards.
          </DialogDescription>
        </DialogHeader>
        <EldImport />
      </DialogContent>
    </Dialog>
  );
}
