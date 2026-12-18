import { createBrowserClient } from "@supabase/ssr";

import { getPublicEnv } from "@/lib/utils/env";

import type { Database } from "./database.types";

/**
 * Browser Supabase client (publishable key only; RLS applies).
 * Use sparingly: reads and mutations should go through server queries/actions.
 */
export function createClient() {
  const { supabaseUrl, supabasePublishableKey } = getPublicEnv();
  return createBrowserClient<Database>(supabaseUrl, supabasePublishableKey);
}
