import "server-only";

import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/database.types";
import { getAiStatus } from "@/server/services/ai/client";
import { isRequestContextText } from "@/server/services/ai/system-prompt";

/**
 * Read side of the AI assistant for the UI (own conversations only — RLS
 * `user_id = auth.uid()` for every role, admin included).
 */

export { getAiStatus };

export type AiConversationSummary = {
  id: string;
  title: string;
  driverId: string | null;
  driverName: string | null;
  driverCode: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AiToolChip = { name: string; label: string; ok: boolean };

/** One bubble of the chat transcript (raw API rows merged per turn). */
export type AiDisplayMessage = {
  /** ai_messages.id of the row that produced the bubble (last row of an assistant turn). */
  id: number;
  role: "user" | "assistant";
  /** Markdown text (user: the question; assistant: the answer). */
  text: string;
  /** Tool chips of an assistant turn, in call order. */
  tools: AiToolChip[];
  /** Set when the turn failed: REFUSAL, MAX_TOKENS, UPSTREAM, ... */
  errorCode: string | null;
  stopReason: string | null;
  createdAt: string;
};

export async function listAiConversations(limit = 50): Promise<AiConversationSummary[]> {
  await requirePermission("ai.use");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ai_conversations")
    .select("id, title, driver_id, created_at, updated_at, driver:drivers(full_name, driver_code)")
    .order("updated_at", { ascending: false })
    .limit(Math.min(Math.max(limit, 1), 200));
  if (error) throw new Error(`ai_conversations: ${error.message}`);
  return (data ?? []).map((c) => {
    const d = c.driver as { full_name: string; driver_code: string } | null;
    return {
      id: c.id,
      title: c.title,
      driverId: c.driver_id,
      driverName: d?.full_name ?? null,
      driverCode: d?.driver_code ?? null,
      createdAt: c.created_at,
      updatedAt: c.updated_at,
    };
  });
}

type Block = { type?: string; text?: string };
type ToolCall = { name?: string; label?: string; ok?: boolean };

function blocks(content: Json): Block[] {
  return Array.isArray(content) ? (content as Block[]) : [];
}

/** Text of a row, without the hidden request-context block. */
function visibleText(content: Json): string {
  return blocks(content)
    .filter((b) => b.type === "text" && typeof b.text === "string" && !isRequestContextText(b.text))
    .map((b) => b.text as string)
    .join("");
}

/**
 * Merges raw rows (user question → assistant tool_use → user tool_result → … → final
 * assistant text) into display bubbles. Pure; exported for tests.
 */
export function toDisplayMessages(
  rows: { id: number; role: string; content: Json; tool_calls: Json | null; stop_reason: string | null; created_at: string }[],
): AiDisplayMessage[] {
  const out: AiDisplayMessage[] = [];
  let pendingTools: AiToolChip[] = [];
  for (const r of rows) {
    if (r.role === "user") {
      const isToolResults = blocks(r.content).length > 0 && blocks(r.content).every((b) => b.type === "tool_result");
      if (isToolResults) continue;
      pendingTools = [];
      out.push({ id: r.id, role: "user", text: visibleText(r.content), tools: [], errorCode: null, stopReason: null, createdAt: r.created_at });
      continue;
    }
    const calls = Array.isArray(r.tool_calls) ? (r.tool_calls as ToolCall[]) : [];
    pendingTools.push(...calls.map((c) => ({ name: String(c.name ?? ""), label: String(c.label ?? c.name ?? ""), ok: c.ok !== false })));
    const stop = r.stop_reason;
    if (stop === "tool_use" || stop === "pause_turn") continue;
    out.push({
      id: r.id,
      role: "assistant",
      text: visibleText(r.content),
      tools: pendingTools,
      errorCode: stop?.startsWith("error:") ? stop.slice(6) : null,
      stopReason: stop,
      createdAt: r.created_at,
    });
    pendingTools = [];
  }
  return out;
}

export async function getAiConversation(
  id: string,
): Promise<{ conversation: AiConversationSummary; messages: AiDisplayMessage[] } | null> {
  await requirePermission("ai.use");
  const supabase = await createClient();
  const conv = await supabase
    .from("ai_conversations")
    .select("id, title, driver_id, created_at, updated_at, driver:drivers(full_name, driver_code)")
    .eq("id", id)
    .maybeSingle();
  if (conv.error) {
    if (conv.error.code === "22P02") return null; // not a uuid
    throw new Error(`ai_conversations: ${conv.error.message}`);
  }
  if (!conv.data) return null;
  const rows = await supabase
    .from("ai_messages")
    .select("id, role, content, tool_calls, stop_reason, created_at")
    .eq("conversation_id", id)
    .order("id", { ascending: true })
    .limit(1000);
  if (rows.error) throw new Error(`ai_messages: ${rows.error.message}`);
  const d = conv.data.driver as { full_name: string; driver_code: string } | null;
  return {
    conversation: {
      id: conv.data.id,
      title: conv.data.title,
      driverId: conv.data.driver_id,
      driverName: d?.full_name ?? null,
      driverCode: d?.driver_code ?? null,
      createdAt: conv.data.created_at,
      updatedAt: conv.data.updated_at,
    },
    messages: toDisplayMessages(rows.data ?? []),
  };
}
