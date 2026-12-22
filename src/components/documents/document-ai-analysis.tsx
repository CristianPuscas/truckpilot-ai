"use client";

import { Check, Loader2, Sparkles } from "lucide-react";
import { useCallback, useEffect, useState, useTransition } from "react";
import { toast } from "sonner";

import { AI_VERIFY_NOTE } from "@/components/assistant/ai-status";
import { AiStatusNotice } from "@/components/assistant/ai-status-notice";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCalendarDate } from "@/domain/format";
import { EXTRACTION_FIELDS, type ExtractionValue, type FieldDef } from "@/lib/validation/document-analysis";
import {
  analyzeDocumentWithAi,
  applyDocumentAnalysisValue,
  getDocumentAnalyses,
  type AiAvailability,
  type DocumentAnalysesView,
  type StoredAnalysis,
} from "@/server/actions/document-analysis";
import type { ActionResult } from "@/lib/utils/action-result";

import type { DocumentRow } from "./types";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

function formatValue(def: FieldDef, value: ExtractionValue): string {
  if (value === null) return "—";
  if (def.kind === "boolean") return value ? "Present" : "Not present";
  if (def.kind === "money" && typeof value === "number") return money.format(value);
  if (def.kind === "date" && typeof value === "string") return formatCalendarDate(value);
  return String(value);
}

type Failure = { code: string; message: string } | null;

/**
 * "Analyze with AI" panel in the document preview sheet. Suggested values are
 * never written automatically: each applicable date has its own "Apply" button,
 * which runs an audited server action after the human click.
 */
export function DocumentAiAnalysis({
  doc,
  canApply,
  onApplied,
}: {
  doc: DocumentRow;
  canApply: boolean;
  onApplied?: () => void;
}) {
  const [loaded, setLoaded] = useState<{ docId: string; availability: AiAvailability; latest: StoredAnalysis | null } | null>(null);
  const [failure, setFailure] = useState<Failure>(null);
  const [analyzing, startAnalyze] = useTransition();
  const [applying, setApplying] = useState<string | null>(null);

  const receive = useCallback((documentId: string, r: ActionResult<DocumentAnalysesView>) => {
    if (!r.ok) {
      setFailure({ code: r.error.code === "FORBIDDEN" ? "FORBIDDEN" : "UPSTREAM", message: r.error.message });
      return;
    }
    setLoaded({ docId: documentId, availability: r.data.availability, latest: r.data.analyses[0] ?? null });
    const last = r.data.analyses[0];
    setFailure(last && last.status !== "completed" ? { code: last.errorCode ?? "UPSTREAM", message: last.errorMessage ?? "" } : null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    getDocumentAnalyses({ documentId: doc.id }).then(
      (r) => {
        if (!cancelled) receive(doc.id, r);
      },
      () => {
        if (!cancelled) setFailure({ code: "NETWORK", message: "" });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [doc.id, receive]);

  const current = loaded?.docId === doc.id ? loaded : null;
  const availability = current?.availability;
  const blockedCode = availability && !availability.configured ? "NOT_CONFIGURED" : availability && !availability.enabled ? "DISABLED" : null;
  const latestCompleted = current?.latest?.status === "completed" ? current.latest : null;

  function analyze() {
    startAnalyze(async () => {
      const r = await analyzeDocumentWithAi({ documentId: doc.id });
      if (!r.ok) {
        setFailure({ code: r.error.code === "FORBIDDEN" ? "FORBIDDEN" : r.error.code === "NOT_FOUND" ? "NOT_FOUND" : "UPSTREAM", message: r.error.message });
        return;
      }
      if (r.data.status === "completed") {
        setFailure(null);
        setLoaded((prev) => (prev ? { ...prev, latest: r.data.status === "completed" ? r.data.analysis : prev.latest } : prev));
        toast.success("Analysis ready", { description: "Review the suggested values before applying any." });
      } else {
        setFailure({ code: r.data.code, message: r.data.message });
      }
    });
  }

  async function apply(analysis: StoredAnalysis, def: FieldDef) {
    setApplying(def.key);
    const r = await applyDocumentAnalysisValue({ analysisId: analysis.id, field: def.key });
    setApplying(null);
    if (!r.ok) {
      toast.error(r.error.message);
      return;
    }
    toast.success(r.data.changed ? `${def.label} updated` : `${def.label} already matches`, {
      description: r.data.changed ? `Set to ${formatCalendarDate(r.data.value)} from the AI suggestion.` : undefined,
    });
    onApplied?.();
  }

  const extraction = latestCompleted?.extraction ?? null;
  const fields = extraction ? EXTRACTION_FIELDS[extraction.kind] : [];

  return (
    <section aria-labelledby={`ai-analysis-${doc.id}`} className="flex flex-col gap-3 rounded-lg border p-3" data-testid="document-ai-analysis">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`ai-analysis-${doc.id}`} className="flex items-center gap-1.5 text-sm font-medium">
          <Sparkles className="size-4 text-primary" aria-hidden />
          AI analysis
        </h3>
        <Button
          type="button"
          size="sm"
          variant={latestCompleted ? "outline" : "default"}
          onClick={analyze}
          disabled={!current || Boolean(blockedCode) || analyzing || Boolean(doc.archivedAt)}
          aria-busy={analyzing}
        >
          {analyzing ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />}
          {analyzing ? "Analyzing…" : latestCompleted ? "Analyze again" : "Analyze with AI"}
        </Button>
      </div>

      {!current && !failure ? (
        <div className="space-y-2" aria-hidden>
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : null}

      {blockedCode ? <AiStatusNotice code={blockedCode} compact /> : null}
      {!blockedCode && failure ? <AiStatusNotice code={failure.code} detail={failure.message} compact onRetry={analyze} /> : null}

      {extraction && latestCompleted ? (
        <div className="flex flex-col gap-2" data-testid="document-ai-suggestions">
          {extraction.summary ? <p className="text-xs text-muted-foreground">{extraction.summary}</p> : null}
          <dl className="flex flex-col divide-y rounded-md border">
            {fields.map((def) => {
              const value = extraction.fields[def.key] ?? null;
              const currentValue = def.applyTo === "expires_on" ? doc.expiresOn : def.applyTo === "issued_on" ? doc.issuedOn : null;
              const matches = def.applyTo && value !== null && currentValue === value;
              const canApplyField = canApply && def.applyTo && typeof value === "string" && !doc.archivedAt && !matches;
              return (
                <div key={def.key} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                  <div className="min-w-0">
                    <dt className="text-xs text-muted-foreground">{def.label}</dt>
                    <dd className="truncate text-sm">{formatValue(def, value)}</dd>
                  </div>
                  {matches ? (
                    <span className="inline-flex shrink-0 items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                      <Check className="size-3.5" aria-hidden />
                      Matches document
                    </span>
                  ) : canApplyField ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="shrink-0"
                      disabled={applying !== null}
                      onClick={() => void apply(latestCompleted, def)}
                      aria-label={`Apply ${def.label.toLowerCase()} ${formatValue(def, value)} to the document`}
                    >
                      {applying === def.key ? <Loader2 className="animate-spin" aria-hidden /> : null}
                      Apply
                    </Button>
                  ) : null}
                </div>
              );
            })}
          </dl>
          {extraction.issues.length ? (
            <ul className="list-disc pl-4 text-xs text-amber-800 dark:text-amber-300">
              {extraction.issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          ) : null}
          <p className="text-xs text-muted-foreground" data-testid="ai-verify-note">
            {AI_VERIFY_NOTE.replace("logs", "the document")} Suggestions are never saved to the document until you click Apply.
          </p>
        </div>
      ) : null}
    </section>
  );
}
