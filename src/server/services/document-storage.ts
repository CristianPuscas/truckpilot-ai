import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { STORAGE_PATH_REGEX } from "@/lib/validation/documents";

/**
 * Storage housekeeping for the documents bucket (ARCHITECTURE_PLAN §3.6).
 *
 * Uses the service-role client because uploaders (dispatcher, safety) may not
 * delete objects under the storage policies (delete = admin only). Callers
 * MUST have authorized the request and proven the object is theirs (an
 * upload intent they own) before calling `removeUploadedObject`.
 */

export const DOCUMENTS_BUCKET = "documents";

/** Removes one uploaded object (orphan cleanup after a failed / cancelled upload). Best effort. */
export async function removeUploadedObject(path: string): Promise<boolean> {
  if (!STORAGE_PATH_REGEX.test(path)) return false;
  try {
    const admin = createAdminClient();
    const { error } = await admin.storage.from(DOCUMENTS_BUCKET).remove([path]);
    if (error) {
      console.warn(`[documents] orphan object not removed: ${error.message}`);
      return false;
    }
    return true;
  } catch (err) {
    console.warn("[documents] orphan object not removed", err);
    return false;
  }
}

/**
 * Purges expired upload intents (anyone's) and their objects, if any were
 * uploaded but never finalized. Bounded per call; runs opportunistically when a
 * new upload starts, until the Phase 7 cleanup job. Never throws.
 */
export async function purgeExpiredUploadIntents(limit = 25): Promise<number> {
  try {
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("document_upload_intents")
      .select("id, storage_path")
      .lt("expires_at", new Date().toISOString())
      .order("expires_at", { ascending: true })
      .limit(limit);
    if (error || !data?.length) return 0;
    const paths = data.map((d) => d.storage_path).filter((p) => STORAGE_PATH_REGEX.test(p));
    // Only objects that never became a document (a documents row keeps its file).
    const { data: kept } = await admin.from("documents").select("storage_path").in("storage_path", paths);
    const keep = new Set((kept ?? []).map((k) => k.storage_path));
    const orphans = paths.filter((p) => !keep.has(p));
    if (orphans.length) await admin.storage.from(DOCUMENTS_BUCKET).remove(orphans);
    await admin
      .from("document_upload_intents")
      .delete()
      .in(
        "id",
        data.map((d) => d.id),
      );
    return data.length;
  } catch (err) {
    console.warn("[documents] expired upload intents not purged", err);
    return 0;
  }
}
