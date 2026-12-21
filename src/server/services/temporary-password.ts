import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Clears `app_metadata.must_change_password` with the service role (users
 * cannot write app_metadata). Callers MUST have verified that `userId` is the
 * signed-in user who just set a new password (see setPassword).
 * GoTrue merges app_metadata; a null value removes the key.
 */
export async function clearMustChangePassword(userId: string): Promise<{ ok: true } | { ok: false; code: string }> {
  const admin = createAdminClient();
  const { error } = await admin.auth.admin.updateUserById(userId, {
    app_metadata: { must_change_password: null },
  });
  if (error) return { ok: false, code: String(error.code ?? error.status ?? "unknown") };
  return { ok: true };
}
