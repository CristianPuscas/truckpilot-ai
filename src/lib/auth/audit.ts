import "server-only";

import { headers } from "next/headers";

import type { ServerSupabaseClient } from "@/lib/supabase/server";

/**
 * Writes a semantic audit event through the `log_audit_event` RPC
 * (SECURITY DEFINER; the actor is forced to auth.uid()). Best effort: an
 * audit failure is logged but never breaks the user action.
 */
export async function logAuditEvent(
  supabase: ServerSupabaseClient,
  action: string,
  options: { table?: string | null; recordId?: string | null; context?: Record<string, unknown> } = {},
): Promise<void> {
  try {
    const h = await headers();
    const context = {
      ...options.context,
      user_agent: h.get("user-agent")?.slice(0, 300) ?? null,
      ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? null,
    };
    const { error } = await supabase.rpc("log_audit_event", {
      p_action: action,
      p_table: options.table ?? undefined,
      p_record_id: options.recordId ?? undefined,
      p_context: context,
    });
    if (error) console.warn(`[audit] ${action} not recorded: ${error.code ?? ""} ${error.message}`);
  } catch (err) {
    console.warn(`[audit] ${action} not recorded`, err);
  }
}
