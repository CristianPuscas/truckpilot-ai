import "server-only";

import { createClient as createSupabaseClient } from "@supabase/supabase-js";

import { getPublicEnv } from "@/lib/utils/env";
import { getServerEnv } from "@/server/env";

import type { Database } from "./database.types";

/**
 * Service-role Supabase client. BYPASSES ROW LEVEL SECURITY.
 *
 * Allowed importers only (enforced by ESLint): src/server/services/**,
 * src/server/actions/users.ts and scripts/**. Always authorize the caller
 * (requireRole / authorizeAction) BEFORE using this client.
 */
export function createAdminClient() {
  const { supabaseUrl } = getPublicEnv();
  const { supabaseSecretKey } = getServerEnv();
  return createSupabaseClient<Database>(supabaseUrl, supabaseSecretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export type AdminSupabaseClient = ReturnType<typeof createAdminClient>;
