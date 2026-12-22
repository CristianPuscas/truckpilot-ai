"use server";

import { createHash, randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";

import { logAuditEvent } from "@/lib/auth/audit";
import { authorizeAction } from "@/lib/auth/session";
import { createClient, type ServerSupabaseClient } from "@/lib/supabase/server";
import { fail, ok, validationFailure, type ActionResult } from "@/lib/utils/action-result";
import { dbFailure, mapDbErrorCode } from "@/lib/utils/db-errors";
import {
  archiveDocumentSchema,
  buildStoragePath,
  contentMismatchMessage,
  documentIdSchema,
  documentUploadSchema,
  MAX_DOCUMENT_BYTES,
  reviewDocumentSchema,
  sniffMimeType,
  uploadIntentIdSchema,
  type AllowedMimeType,
  type DocumentUploadInput,
  type ReviewDocumentInput,
} from "@/lib/validation/documents";
import { DOCUMENTS_BUCKET, purgeExpiredUploadIntents, removeUploadedObject } from "@/server/services/document-storage";

/**
 * Documents mutations (ARCHITECTURE_PLAN §3.6, §6.6, §7 PHASE 4). Every action:
 * authorizeAction(permission) → zod → Supabase with the user's JWT (RLS +
 * storage policies) → audit → revalidate. File bytes never pass through Next:
 * the browser uploads straight to Storage with a signed upload URL for a
 * server-chosen path, then `finalizeDocumentUpload` verifies the object.
 */

/** Concurrent pending uploads one user may hold. */
const MAX_PENDING_UPLOADS = 10;

type Links = { driver_id: string | null; load_id: string | null; truck_id: string | null; trailer_id: string | null };

function revalidateDocuments(links?: Partial<Links>) {
  revalidatePath("/documents");
  revalidatePath("/dashboard");
  if (links?.driver_id) revalidatePath(`/drivers/${links.driver_id}`);
  if (links?.load_id) revalidatePath(`/loads/${links.load_id}`);
  if (links?.truck_id) revalidatePath(`/trucks/${links.truck_id}`);
  if (links?.trailer_id) revalidatePath(`/trucks/trailers/${links.trailer_id}`);
}

/** Each provided link must point at a row the user can read. */
async function checkLinks(
  supabase: ServerSupabaseClient,
  links: { driverId: string | null; loadId: string | null; truckId: string | null; trailerId: string | null },
): Promise<Record<string, string[]> | null> {
  const checks = [
    { key: "driverId", table: "drivers" as const, id: links.driverId, msg: "This driver no longer exists" },
    { key: "loadId", table: "loads" as const, id: links.loadId, msg: "This load no longer exists" },
    { key: "truckId", table: "trucks" as const, id: links.truckId, msg: "This truck no longer exists" },
    { key: "trailerId", table: "trailers" as const, id: links.trailerId, msg: "This trailer no longer exists" },
  ].filter((c) => c.id);
  const results = await Promise.all(
    checks.map((c) => supabase.from(c.table).select("id").eq("id", c.id!).maybeSingle()),
  );
  const errors: Record<string, string[]> = {};
  results.forEach((r, i) => {
    if (r.error) throw r.error;
    if (!r.data) errors[checks[i]!.key] = [checks[i]!.msg];
  });
  return Object.keys(errors).length ? errors : null;
}

// ---------------------------------------------------------------------------
// 1. createDocumentUpload: validate → server-chosen path → intent → signed upload URL
// ---------------------------------------------------------------------------
export type DocumentUploadTicket = {
  intentId: string;
  path: string;
  /** Signed upload URL (Storage) and its token; valid for this one path only. */
  signedUrl: string;
  token: string;
  mimeType: AllowedMimeType;
  expiresAt: string;
};

export async function createDocumentUpload(input: DocumentUploadInput): Promise<ActionResult<DocumentUploadTicket>> {
  const auth = await authorizeAction("documents.upload");
  if (!auth.ok) return auth;
  const parsed = documentUploadSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const v = parsed.data;

  const supabase = await createClient();
  try {
    const linkErrors = await checkLinks(supabase, v);
    if (linkErrors) return fail("VALIDATION", "A linked record no longer exists.", linkErrors);
  } catch (e) {
    return dbFailure(e);
  }

  await purgeExpiredUploadIntents();
  const { count, error: countError } = await supabase
    .from("document_upload_intents")
    .select("id", { count: "exact", head: true })
    .gt("expires_at", new Date().toISOString());
  if (countError) return dbFailure(countError);
  if ((count ?? 0) >= MAX_PENDING_UPLOADS) {
    return fail("RULE", "You have too many uploads in progress. Finish or cancel them, then try again.");
  }

  const intentId = randomUUID();
  const path = buildStoragePath(v.documentType, v, intentId, v.fileName, v.mimeType);
  const { data: intent, error: intentError } = await supabase
    .from("document_upload_intents")
    .insert({
      id: intentId,
      storage_path: path,
      document_type: v.documentType,
      title: v.title,
      file_name: v.fileName,
      mime_type: v.mimeType,
      size_bytes: v.sizeBytes,
      driver_id: v.driverId,
      load_id: v.loadId,
      truck_id: v.truckId,
      trailer_id: v.trailerId,
      issued_on: v.issuedOn,
      expires_on: v.expiresOn,
      notes: v.notes,
      created_by: auth.staff.userId,
    })
    .select("id, expires_at")
    .single();
  if (intentError) return dbFailure(intentError);

  // Storage checks the docs_insert policy (live intent for this exact path) here.
  const { data: signed, error: signError } = await supabase.storage.from(DOCUMENTS_BUCKET).createSignedUploadUrl(path);
  if (signError || !signed) {
    await supabase.from("document_upload_intents").delete().eq("id", intentId);
    console.warn(`[documents] signed upload URL failed: ${signError?.message ?? "no data"}`);
    return fail("UNKNOWN", "Couldn't prepare the upload. Please try again.");
  }

  return ok({
    intentId,
    path,
    signedUrl: signed.signedUrl,
    token: signed.token,
    mimeType: v.mimeType,
    expiresAt: intent.expires_at,
  });
}

// ---------------------------------------------------------------------------
// 2. finalizeDocumentUpload: verify object (exists, size, magic bytes) → documents row
// ---------------------------------------------------------------------------
type IntentRow = {
  id: string;
  storage_path: string;
  document_type: string;
  title: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  driver_id: string | null;
  load_id: string | null;
  truck_id: string | null;
  trailer_id: string | null;
  issued_on: string | null;
  expires_on: string | null;
  notes: string | null;
  expires_at: string;
};

async function discardUpload(supabase: ServerSupabaseClient, intent: Pick<IntentRow, "id" | "storage_path">) {
  await removeUploadedObject(intent.storage_path);
  await supabase.from("document_upload_intents").delete().eq("id", intent.id);
}

export async function finalizeDocumentUpload(input: { intentId: string }): Promise<ActionResult<{ id: string }>> {
  const auth = await authorizeAction("documents.upload");
  if (!auth.ok) return auth;
  const parsed = uploadIntentIdSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);

  const supabase = await createClient();
  // RLS: only the caller's own intents are visible.
  const { data: intent, error: readError } = await supabase
    .from("document_upload_intents")
    .select(
      "id, storage_path, document_type, title, file_name, mime_type, size_bytes, driver_id, load_id, truck_id, trailer_id, issued_on, expires_on, notes, expires_at",
    )
    .eq("id", parsed.data.intentId)
    .maybeSingle();
  if (readError) return dbFailure(readError);
  if (!intent) return fail("NOT_FOUND", "This upload has expired or was already finished. Upload the file again.");
  if (Date.parse(intent.expires_at) <= Date.now()) {
    await discardUpload(supabase, intent);
    return fail("RULE", "The upload took too long and expired. Upload the file again.");
  }

  const { data: blob, error: downloadError } = await supabase.storage.from(DOCUMENTS_BUCKET).download(intent.storage_path);
  if (downloadError || !blob) {
    await discardUpload(supabase, intent);
    return fail("NOT_FOUND", "The file didn't reach storage. Upload it again.");
  }

  const bytes = new Uint8Array(await blob.arrayBuffer());
  const fileError = (message: string) => fail("VALIDATION", message, { file: [message] });
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_DOCUMENT_BYTES) {
    await discardUpload(supabase, intent);
    return fileError(bytes.byteLength === 0 ? "The file is empty." : "Files can be at most 20 MB.");
  }
  if (bytes.byteLength !== Number(intent.size_bytes)) {
    await discardUpload(supabase, intent);
    return fileError("The stored file size doesn't match the selected file. Upload it again.");
  }
  const mismatch = contentMismatchMessage(intent.mime_type as AllowedMimeType, sniffMimeType(bytes));
  if (mismatch) {
    await discardUpload(supabase, intent);
    return fileError(mismatch);
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");

  const { error: insertError } = await supabase.from("documents").insert({
    id: intent.id,
    document_type: intent.document_type as never,
    title: intent.title,
    storage_bucket: DOCUMENTS_BUCKET,
    storage_path: intent.storage_path,
    file_name: intent.file_name,
    mime_type: intent.mime_type,
    size_bytes: intent.size_bytes,
    sha256,
    driver_id: intent.driver_id,
    load_id: intent.load_id,
    truck_id: intent.truck_id,
    trailer_id: intent.trailer_id,
    issued_on: intent.issued_on,
    expires_on: intent.expires_on,
    notes: intent.notes,
    uploaded_by: auth.staff.userId,
  });
  if (insertError) {
    if (insertError.code === "23505") {
      // Finalized concurrently (double submit): the document exists, keep its file.
      const { data: existing } = await supabase.from("documents").select("id").eq("id", intent.id).maybeSingle();
      if (existing) {
        await supabase.from("document_upload_intents").delete().eq("id", intent.id);
        return ok({ id: intent.id });
      }
    }
    await discardUpload(supabase, intent);
    return dbFailure(insertError);
  }
  await supabase.from("document_upload_intents").delete().eq("id", intent.id);

  revalidateDocuments(intent);
  return ok({ id: intent.id });
}

// ---------------------------------------------------------------------------
// 3. cancelDocumentUpload: the dialog was closed or the browser upload failed
// ---------------------------------------------------------------------------
export async function cancelDocumentUpload(input: { intentId: string }): Promise<ActionResult<void>> {
  const auth = await authorizeAction("documents.upload");
  if (!auth.ok) return auth;
  const parsed = uploadIntentIdSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);

  const supabase = await createClient();
  const { data: intent, error } = await supabase
    .from("document_upload_intents")
    .select("id, storage_path")
    .eq("id", parsed.data.intentId)
    .maybeSingle();
  if (error) return dbFailure(error);
  if (!intent) return ok();
  const { data: doc } = await supabase.from("documents").select("id").eq("storage_path", intent.storage_path).maybeSingle();
  if (doc) {
    await supabase.from("document_upload_intents").delete().eq("id", intent.id);
    return ok();
  }
  await discardUpload(supabase, intent);
  return ok();
}

// ---------------------------------------------------------------------------
// Review (admin, safety), archive, delete (admin)
// ---------------------------------------------------------------------------
const DOC_READ = "id, title, document_type, storage_path, review_status, archived_at, uploaded_by, driver_id, load_id, truck_id, trailer_id";

export async function reviewDocument(input: ReviewDocumentInput): Promise<ActionResult<{ reviewStatus: "approved" | "rejected" }>> {
  const auth = await authorizeAction("documents.review");
  if (!auth.ok) return auth;
  const parsed = reviewDocumentSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const { id, decision, note } = parsed.data;

  const supabase = await createClient();
  const { data: current, error: readError } = await supabase.from("documents").select(DOC_READ).eq("id", id).maybeSingle();
  if (readError) return dbFailure(readError);
  if (!current) return fail("NOT_FOUND", "This document no longer exists.");
  if (current.archived_at) return fail("RULE", "This document is archived. Restore it before reviewing.");

  const { data, error } = await supabase
    .from("documents")
    .update({ review_status: decision, review_note: note || null })
    .eq("id", id)
    .select("id")
    .maybeSingle();
  if (error) return dbFailure(error);
  if (!data) return fail("NOT_FOUND", "This document no longer exists.");

  await logAuditEvent(supabase, "document.reviewed", {
    table: "documents",
    recordId: id,
    context: { from: current.review_status, to: decision, note: note || null, title: current.title },
  });
  revalidateDocuments(current);
  return ok({ reviewStatus: decision });
}

export async function setDocumentArchived(input: { id: string; archived: boolean }): Promise<ActionResult<{ archived: boolean }>> {
  const auth = await authorizeAction("documents.upload");
  if (!auth.ok) return auth;
  const parsed = archiveDocumentSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const { id, archived } = parsed.data;

  const supabase = await createClient();
  const { data: current, error: readError } = await supabase.from("documents").select(DOC_READ).eq("id", id).maybeSingle();
  if (readError) return dbFailure(readError);
  if (!current) return fail("NOT_FOUND", "This document no longer exists.");
  // RLS mirror (§3.2): dispatchers change only their own uploads while pending review.
  if (auth.staff.role === "dispatcher" && (current.uploaded_by !== auth.staff.userId || current.review_status !== "pending")) {
    return fail("FORBIDDEN", "Dispatchers can archive only their own uploads that are still pending review.");
  }
  if (Boolean(current.archived_at) === archived) return ok({ archived });

  const { data, error } = await supabase
    .from("documents")
    .update({ archived_at: archived ? new Date().toISOString() : null })
    .eq("id", id)
    .select("id")
    .maybeSingle();
  if (error) return dbFailure(error);
  if (!data) return fail("FORBIDDEN", "You don't have permission to change this document.");

  await logAuditEvent(supabase, archived ? "document.archived" : "document.restored", {
    table: "documents",
    recordId: id,
    context: { title: current.title },
  });
  revalidateDocuments(current);
  return ok({ archived });
}

export async function deleteDocument(input: { id: string }): Promise<ActionResult<void>> {
  const auth = await authorizeAction("documents.delete");
  if (!auth.ok) return auth;
  const parsed = documentIdSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const { id } = parsed.data;

  const supabase = await createClient();
  const { data: current, error: readError } = await supabase.from("documents").select(DOC_READ).eq("id", id).maybeSingle();
  if (readError) return dbFailure(readError);
  if (!current) return fail("NOT_FOUND", "This document no longer exists.");

  // Row first (FK-restricted by safety reviews), then the file: a failed row delete leaves both intact.
  const { data, error } = await supabase.from("documents").delete().eq("id", id).select("id");
  if (error) {
    if (mapDbErrorCode(error) === "CONFLICT") {
      return fail("RULE", "A safety review references this document. Archive it instead.");
    }
    return dbFailure(error);
  }
  if (!data || data.length === 0) return fail("NOT_FOUND", "This document no longer exists.");

  // Admins may delete objects under the storage policy; fall back to the service client.
  const { data: removed, error: removeError } = await supabase.storage.from(DOCUMENTS_BUCKET).remove([current.storage_path]);
  const fileRemoved = !removeError && (removed?.length ?? 0) > 0 ? true : await removeUploadedObject(current.storage_path);

  await logAuditEvent(supabase, "document.deleted", {
    table: "documents",
    recordId: id,
    context: {
      title: current.title,
      document_type: current.document_type,
      storage_path: current.storage_path,
      file_removed: fileRemoved,
    },
  });
  revalidateDocuments(current);
  return ok();
}
