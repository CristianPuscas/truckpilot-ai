import "server-only";

import { createServerClient } from "@supabase/ssr";
import { io } from "next/cache";
import { cookies } from "next/headers";

import { getPublicEnv } from "@/lib/utils/env";

import type { Database } from "./database.types";

/**
 * Request-scoped Supabase client for Server Components, Server Actions and
 * Route Handlers. Uses the signed-in user's JWT, so every query is subject
 * to RLS. Create a new client per request; never share one across requests.
 *
 * With Cache Components, call this only inside a <Suspense> boundary (or in
 * actions/route handlers) because it reads cookies().
 */
export async function createClient() {
  const cookieStore = await cookies();
  // Supabase Auth reads the current time (JWT expiry checks). Mark that as
  // request-time IO so Cache Components never tries to prerender it.
  // Resolves immediately during requests, actions and route handlers.
  await io();
  const { supabaseUrl, supabasePublishableKey } = getPublicEnv();

  return createServerClient<Database>(supabaseUrl, supabasePublishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Called from a Server Component, where cookies are read-only.
          // The proxy (src/proxy.ts) refreshes the session, so this is safe to ignore.
        }
      },
    },
  });
}

export type ServerSupabaseClient = Awaited<ReturnType<typeof createClient>>;
