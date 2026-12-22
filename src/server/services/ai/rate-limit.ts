import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import type { Database } from "@/lib/supabase/database.types";

/**
 * Per-user rate limit for the AI assistant: 30 requests per user per sliding hour,
 * counted in the database (public.ai_consume_request, SECURITY DEFINER, keyed on
 * auth.uid()), so it holds across server instances and restarts.
 */
export const AI_REQUESTS_PER_HOUR = 30;

const resultSchema = z.object({
  allowed: z.boolean(),
  limit: z.coerce.number(),
  used: z.coerce.number(),
  remaining: z.coerce.number(),
  reset_at: z.string().nullable().optional(),
});

export type RateLimitResult = { allowed: boolean; remaining: number; resetAt: string | null };

/** Consumes one request for the signed-in user. Throws on database errors (caller fails closed). */
export async function consumeAiRequest(
  supabase: SupabaseClient<Database>,
  limit: number = AI_REQUESTS_PER_HOUR,
): Promise<RateLimitResult> {
  const { data, error } = await supabase.rpc("ai_consume_request", { p_limit: limit });
  if (error) throw new Error(`ai_consume_request: ${error.code ?? ""} ${error.message}`);
  const r = resultSchema.parse(data);
  return { allowed: r.allowed, remaining: r.remaining, resetAt: r.reset_at ?? null };
}
