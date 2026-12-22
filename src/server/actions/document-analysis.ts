"use server";

import { revalidatePath } from "next/cache";

import { logAuditEvent } from "@/lib/auth/audit";
import { authorizeAction } from "@/lib/auth/session";
import { createClient, type ServerSupabaseClient } from "@/lib/supabase/server";
import { fail, ok, validationFailure, type ActionResult } from "@/lib/utils/action-result";
import { dbFailure } from "@/lib/utils/db-errors";
import {
  analyzeDocumentSchema,
  applicableField,
  applyAnalysisValueSchema,
  isValidIsoDate,
  readStoredExtraction,
  type ApplyAnalysisValueInput,
  type ApplyTarget,
} from "@/lib/validation/document-analysis";
import { getAiStatus, getAnthropic, isAiConfigured } from "@/server/services/ai/client";
import {
  analyzeDocument,
  listDocumentAnalyses,
  type AnalysisFailureCode,
  type StoredAnalysis,
} from "@/server/services/ai/document-analysis";

/**
 * AI document analysis actions (ARCHITECTURE_PLAN §7 PHASE 6).
 *  - analyzeDocumentWithAi: `ai.use` roles; the service downloads the file with the
 *    caller's session and records the attempt in document_analyses (append-only).
 *  - getDocumentAnalyses: latest analyses + AI status for the preview sheet.
 *  - applyDocumentAnalysisValue: a human applies ONE suggested date to the document.
 *    The value comes from the stored analysis (never from the browser), the update runs
 *    with the caller's JWT under the documents RLS (admin/safety, or a dispatcher's own
 *    pending upload) and is audited as `document.ai_value_applied`.
 */

export type { StoredAnalysis };
export type AiAvailability = { configured: boolean; enabled: boolean };

async function availability(supabase: ServerSupabaseClient): Promise<AiAvailability> {
  const s = await getAiStatus(supabase);
  return { configured: s.configured, enabled: s.enabled };
}

export type DocumentAnalysesView = { availability: AiAvailability; analyses: StoredAnalysis[] };

export async function getDocumentAnalyses(input: { documentId: string }): Promise<ActionResult<DocumentAnalysesView>> {
  const auth = await authorizeAction("ai.use");
  if (!auth.ok) return auth;
  const parsed = analyzeDocumentSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const supabase = await createClient();
  try {
    const [status, analyses] = await Promise.all([
      availability(supabase),
      listDocumentAnalyses(supabase, parsed.data.documentId, readStoredExtraction, 5),
    ]);
    return ok({ availability: status, analyses });
  } catch (e) {
    return dbFailure(e);
  }
}

export type AnalyzeResult =
  | { status: "completed"; analysis: StoredAnalysis }
  | { status: "failed"; code: AnalysisFailureCode | "DISABLED"; message: string; analysis: StoredAnalysis | null };

export async function analyzeDocumentWithAi(input: { documentId: string }): Promise<ActionResult<AnalyzeResult>> {
  const auth = await authorizeAction("ai.use");
  if (!auth.ok) return auth;
  const parsed = analyzeDocumentSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);

  const supabase = await createClient();
  let status: AiAvailability;
  try {
    status = await availability(supabase);
  } catch (e) {
    return dbFailure(e);
  }
  if (!status.configured) {
    return ok({
      status: "failed",
      code: "NOT_CONFIGURED",
      message: "AI assistant not configured (set ANTHROPIC_API_KEY on the server).",
      analysis: null,
    });
  }
  if (!status.enabled) {
    return ok({ status: "failed", code: "DISABLED", message: "AI features are turned off in Settings.", analysis: null });
  }

  let outcome;
  try {
    outcome = await analyzeDocument({
      supabase,
      userId: auth.staff.userId,
      documentId: parsed.data.documentId,
      client: isAiConfigured() ? getAnthropic() : null,
    });
  } catch (e) {
    return dbFailure(e);
  }
  if (!outcome.ok && outcome.code === "NOT_FOUND") return fail("NOT_FOUND", outcome.message);

  // Audit the attempt (no document content, only the outcome).
  await logAuditEvent(supabase, "ai.document_analyzed", {
    table: "documents",
    recordId: parsed.data.documentId,
    context: {
      analysis_id: outcome.ok ? outcome.analysis.id : (outcome.analysis?.id ?? null),
      outcome: outcome.ok ? "completed" : outcome.code,
    },
  });

  if (outcome.ok) return ok({ status: "completed", analysis: outcome.analysis });
  return ok({ status: "failed", code: outcome.code, message: outcome.message, analysis: outcome.analysis ?? null });
}

const DOC_COLUMNS = "id, title, review_status, archived_at, uploaded_by, issued_on, expires_on, driver_id, load_id, truck_id, trailer_id";

export async function applyDocumentAnalysisValue(
  input: ApplyAnalysisValueInput,
): Promise<ActionResult<{ column: ApplyTarget; value: string; changed: boolean }>> {
  const auth = await authorizeAction("documents.upload");
  if (!auth.ok) return auth;
  const parsed = applyAnalysisValueSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const { analysisId, field } = parsed.data;

  const supabase = await createClient();
  const { data: analysis, error: analysisError } = await supabase
    .from("document_analyses")
    .select("id, document_id, status, model, extracted")
    .eq("id", analysisId)
    .maybeSingle();
  if (analysisError) return dbFailure(analysisError);
  if (!analysis) return fail("NOT_FOUND", "This analysis no longer exists.");
  const extraction = analysis.status === "completed" ? readStoredExtraction(analysis.extracted) : null;
  if (!extraction) return fail("RULE", "This analysis has no values to apply.");
  const def = applicableField(extraction.kind, field);
  if (!def) return fail("VALIDATION", "This value can't be applied to the document.");
  const value = extraction.fields[field];
  if (typeof value !== "string" || !isValidIsoDate(value)) return fail("RULE", "The AI found no valid date for this field.");

  const { data: doc, error: docError } = await supabase.from("documents").select(DOC_COLUMNS).eq("id", analysis.document_id).maybeSingle();
  if (docError) return dbFailure(docError);
  if (!doc) return fail("NOT_FOUND", "This document no longer exists.");
  if (doc.archived_at) return fail("RULE", "This document is archived. Restore it before changing it.");
  // RLS mirror (§3.2): dispatchers change only their own uploads while pending review.
  if (auth.staff.role === "dispatcher" && (doc.uploaded_by !== auth.staff.userId || doc.review_status !== "pending")) {
    return fail("FORBIDDEN", "Dispatchers can change only their own uploads that are still pending review.");
  }

  const column = def.applyTo;
  const before = doc[column];
  if (before === value) return ok({ column, value, changed: false });
  const other = column === "expires_on" ? doc.issued_on : doc.expires_on;
  if (other && (column === "expires_on" ? value < other : value > other)) {
    return fail(
      "RULE",
      column === "expires_on"
        ? "The suggested expiry date is before the document's issued date. Check the document."
        : "The suggested issued date is after the document's expiry date. Check the document.",
    );
  }

  const patch = column === "expires_on" ? { expires_on: value } : { issued_on: value };
  const { data: updated, error: updateError } = await supabase
    .from("documents")
    .update(patch)
    .eq("id", doc.id)
    .select("id")
    .maybeSingle();
  if (updateError) return dbFailure(updateError);
  if (!updated) return fail("FORBIDDEN", "You don't have permission to change this document.");

  await logAuditEvent(supabase, "document.ai_value_applied", {
    table: "documents",
    recordId: doc.id,
    context: { analysis_id: analysis.id, model: analysis.model, field, column, from: before, to: value, title: doc.title },
  });

  revalidatePath("/documents");
  revalidatePath("/dashboard");
  if (doc.driver_id) revalidatePath(`/drivers/${doc.driver_id}`);
  if (doc.load_id) revalidatePath(`/loads/${doc.load_id}`);
  if (doc.truck_id) revalidatePath(`/trucks/${doc.truck_id}`);
  if (doc.trailer_id) revalidatePath(`/trucks/trailers/${doc.trailer_id}`);
  return ok({ column, value, changed: true });
}
