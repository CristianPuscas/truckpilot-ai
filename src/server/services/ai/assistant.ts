import "server-only";

import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { logAuditEvent } from "@/lib/auth/audit";
import type { StaffSession } from "@/lib/auth/types";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database, Json } from "@/lib/supabase/database.types";

import {
  AI_ERROR_MESSAGES,
  AiError,
  classifyAnthropicError,
  createAnthropicModelClient,
  isAiConfigured,
  type AiErrorCode,
  type AssistantModelClient,
} from "./client";
import { consumeAiRequest, type RateLimitResult } from "./rate-limit";
import { buildRequestContext, systemBlocks } from "./system-prompt";
import {
  createDefaultToolDataSource,
  executeTool,
  TOOL_DEFINITIONS,
  toolStartLabel,
  type ToolDataSource,
  type ToolExecution,
} from "./tools";

/**
 * TruckPilot AI assistant turn (ARCHITECTURE_PLAN §7 PHASE 6, interface in
 * docs/PHASE6_WORK_SPLIT.md). A manual Messages-API tool loop hosted by us so every
 * tool runs inside this server with the user's RLS-scoped session:
 *
 *   configured? → ai_enabled? → conversation (own rows, RLS) + driver check
 *   → rate limit (30/user/hour, DB; consumed only for a valid request)
 *   → model ⇄ read-only tools (max 8 tool rounds of at most 6 calls, then one final
 *     answer without tools) → persist the whole turn → audit `ai.query` (tool names only).
 *
 * Messages are written only by this server (service-role writer, after the caller's
 * ownership of the conversation was checked with their own session): signed-in users
 * cannot insert ai_messages through the REST API, so replayed history (newest turns
 * only, size-capped) is always what the model and the tools produced.
 *
 * Tools run only when stop_reason is `tool_use`; refusal / max_tokens never run the
 * turn's tool calls. A failed turn is stored for the UI but never replayed to the model.
 */

export const MAX_TOOL_ITERATIONS = 8;
/** Tool calls executed per model response; extra calls get an is_error result. */
export const MAX_TOOL_CALLS_PER_ROUND = 6;
/** Replayed history: newest complete turns only, capped by count and serialized size. */
export const MAX_HISTORY_TURNS = 20;
export const MAX_HISTORY_CHARS = 150_000;
/** Rows read to rebuild the history (newest first). */
const HISTORY_ROW_LIMIT = 300;
export const MAX_MESSAGE_CHARS = 4000;
/** Consecutive retries when the stream fails before an API response (e.g. unparseable tool input). */
const MAX_STREAM_RETRIES = 2;

export type AssistantEvent =
  | { type: "conversation"; id: string }
  | { type: "text"; delta: string }
  | { type: "tool"; name: string; label: string; status: "start" | "done" | "error" }
  | { type: "done"; messageId: number | null; stopReason: string }
  | { type: "error"; code: AiErrorCode; message: string };

export type RunAssistantTurnOptions = {
  supabase: SupabaseClient<Database>;
  staff: StaffSession;
  conversationId?: string | null;
  message: string;
  driverId?: string | null;
  /** Injected model client (tests); defaults to the Anthropic SDK client. */
  client?: AssistantModelClient;
  onEvent: (event: AssistantEvent) => void;
  signal?: AbortSignal;
  /**
   * Writes ai_messages (users have no INSERT on it). Defaults to the service-role client;
   * used only after the caller's conversation ownership was checked with `supabase`.
   */
  writer?: SupabaseClient<Database>;
  /** Injected tool data source (tests); defaults to the existing query functions. */
  tools?: ToolDataSource;
  /** Overrides for tests. */
  configured?: boolean;
  now?: () => number;
  rateLimit?: (supabase: SupabaseClient<Database>) => Promise<RateLimitResult>;
  audit?: typeof logAuditEvent;
};

export type AssistantTurnResult = {
  ok: boolean;
  conversationId: string | null;
  messageId: number | null;
  stopReason: string | null;
  /** The assistant's final text (all text blocks of the last response). */
  text: string;
  toolNames: string[];
  error?: { code: AiErrorCode; message: string };
};

type ToolCallLog = { name: string; input: unknown; ok: boolean; label: string; duration_ms: number };
type PendingRow = {
  role: "user" | "assistant";
  content: unknown[];
  tool_calls?: ToolCallLog[] | null;
  model?: string | null;
  input_tokens?: number | null;
  output_tokens?: number | null;
  stop_reason?: string | null;
};

const inputSchema = z.object({
  conversationId: z.uuid().nullable().optional(),
  message: z.string().trim().min(1, "Type a question.").max(MAX_MESSAGE_CHARS, `Keep questions under ${MAX_MESSAGE_CHARS} characters.`),
  driverId: z.uuid().nullable().optional(),
});

function textOf(content: readonly Anthropic.Beta.BetaContentBlock[]): string {
  return content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
}

function titleFrom(message: string): string {
  const oneLine = message.replace(/\s+/g, " ").trim();
  return oneLine.length > 80 ? `${oneLine.slice(0, 79)}…` : oneLine || "New conversation";
}

export async function runAssistantTurn(opts: RunAssistantTurnOptions): Promise<AssistantTurnResult> {
  const { supabase, staff, onEvent } = opts;
  const now = opts.now ?? Date.now;
  const audit = opts.audit ?? logAuditEvent;
  const toolNames: string[] = [];
  let conversationId: string | null = null;

  const fail = (code: AiErrorCode, message: string = AI_ERROR_MESSAGES[code]): AssistantTurnResult => {
    onEvent({ type: "error", code, message });
    return { ok: false, conversationId, messageId: null, stopReason: null, text: "", toolNames, error: { code, message } };
  };

  // --- request validation -----------------------------------------------------
  const parsed = inputSchema.safeParse({
    conversationId: opts.conversationId ?? null,
    message: opts.message,
    driverId: opts.driverId ?? null,
  });
  if (!parsed.success) return fail("INVALID_REQUEST", parsed.error.issues[0]?.message ?? AI_ERROR_MESSAGES.INVALID_REQUEST);
  const input = parsed.data;

  // --- configuration, company switch, rate limit -------------------------------
  const configured = opts.configured ?? isAiConfigured();
  if (!configured) return fail("NOT_CONFIGURED");

  const settings = await supabase.from("company_settings").select("ai_enabled, home_terminal_timezone").eq("id", 1).maybeSingle();
  if (settings.error) return fail("UPSTREAM", "Could not read the company settings.");
  if (settings.data && settings.data.ai_enabled === false) return fail("DISABLED");
  const companyTimezone = settings.data?.home_terminal_timezone || "America/Chicago";

  // --- conversation (own rows only, RLS) and driver context ---------------------
  let driverIdForContext = input.driverId ?? null;
  if (input.conversationId) {
    const conv = await supabase
      .from("ai_conversations")
      .select("id, driver_id")
      .eq("id", input.conversationId)
      .maybeSingle();
    if (conv.error || !conv.data) return fail("FORBIDDEN", "Conversation not found.");
    conversationId = conv.data.id;
    driverIdForContext ??= conv.data.driver_id;
  }

  let driver: { id: string; fullName: string; driverCode: string } | null = null;
  if (driverIdForContext) {
    const d = await supabase.from("drivers").select("id, full_name, driver_code").eq("id", driverIdForContext).maybeSingle();
    if (d.data) driver = { id: d.data.id, fullName: d.data.full_name, driverCode: d.data.driver_code };
    else if (input.driverId) return fail("INVALID_REQUEST", "That driver was not found.");
  }

  // The quota is consumed only once the request is known to be valid (own conversation,
  // visible driver), so a bad request never burns one of the user's hourly requests.
  let rate: RateLimitResult;
  try {
    rate = await (opts.rateLimit ?? consumeAiRequest)(supabase);
  } catch (err) {
    console.error("[ai] rate limit check failed", err);
    return fail("UPSTREAM", "Could not check the request limit. Try again.");
  }
  if (!rate.allowed) return fail("RATE_LIMITED");

  if (!conversationId) {
    const created = await supabase
      .from("ai_conversations")
      .insert({ user_id: staff.userId, title: titleFrom(input.message), driver_id: driver?.id ?? null })
      .select("id")
      .single();
    if (created.error || !created.data) return fail("UPSTREAM", "Could not start a conversation.");
    conversationId = created.data.id;
  } else if (input.driverId && driver) {
    await supabase.from("ai_conversations").update({ driver_id: driver.id }).eq("id", conversationId);
  }
  onEvent({ type: "conversation", id: conversationId });

  // --- history: newest complete turns (failed turns are never replayed) ------------
  const history = await supabase
    .from("ai_messages")
    .select("id, role, content, stop_reason")
    .eq("conversation_id", conversationId)
    .order("id", { ascending: false })
    .limit(HISTORY_ROW_LIMIT);
  if (history.error) return fail("UPSTREAM", "Could not load the conversation.");
  const messages: Anthropic.Beta.BetaMessageParam[] = buildReplayHistory((history.data ?? []) as HistoryRow[]);

  const userContent: Anthropic.Beta.BetaContentBlockParam[] = [
    { type: "text", text: buildRequestContext({ staff, nowMs: now(), companyTimezone, driver }) },
    { type: "text", text: input.message },
  ];
  const turn: PendingRow[] = [{ role: "user", content: userContent }];
  messages.push({ role: "user", content: userContent });

  // --- model ⇄ tools loop -------------------------------------------------------
  let client: AssistantModelClient;
  try {
    client = opts.client ?? createAnthropicModelClient();
  } catch (err) {
    const c = classifyAnthropicError(err);
    return fail(c.code, c.message);
  }
  const data = opts.tools ?? createDefaultToolDataSource();
  const writer = () => opts.writer ?? createAdminClient();
  const system = systemBlocks();
  let toolRounds = 0;
  let finalOnly = false;
  let modelCalls = 0;
  let streamRetries = 0;
  let last: Anthropic.Beta.BetaMessage | null = null;
  let failure: { code: AiErrorCode; message: string } | null = null;

  const auditQuery = (stopReason: string) =>
    audit(supabase as never, "ai.query", {
      table: "ai_conversations",
      recordId: conversationId,
      context: {
        tools: toolNames,
        tool_rounds: toolRounds,
        model_calls: modelCalls,
        stop_reason: stopReason,
        model: last?.model ?? client.model,
        driver_id: driver?.id ?? null,
      },
    });

  for (;;) {
    if (opts.signal?.aborted) {
      failure = { code: "UPSTREAM", message: "The request was cancelled." };
      break;
    }
    if (modelCalls >= MAX_TOOL_ITERATIONS + 3) {
      failure = { code: "UPSTREAM", message: "The assistant did not finish its answer." };
      break;
    }
    let msg: Anthropic.Beta.BetaMessage;
    try {
      modelCalls++;
      msg = await client.createTurn(
        { system, tools: TOOL_DEFINITIONS, messages, toolChoice: finalOnly ? "none" : "auto" },
        { onTextDelta: (delta) => onEvent({ type: "text", delta }), signal: opts.signal },
      );
      streamRetries = 0;
    } catch (err) {
      // A stream that failed without an API error (unparseable eager tool input or a dropped
      // connection) is re-issued a couple of times; typed API errors are reported.
      if (!(err instanceof Anthropic.APIError) && !(err instanceof AiError) && streamRetries < MAX_STREAM_RETRIES && !opts.signal?.aborted) {
        streamRetries++;
        continue;
      }
      console.error("[ai] model request failed", err);
      failure = classifyAnthropicError(err);
      break;
    }
    last = msg;
    const stop = msg.stop_reason ?? "end_turn";

    if (stop === "refusal") {
      failure = { code: "REFUSAL", message: AI_ERROR_MESSAGES.REFUSAL };
      break;
    }
    if (stop === "max_tokens") {
      failure = { code: "MAX_TOKENS", message: AI_ERROR_MESSAGES.MAX_TOKENS };
      break;
    }
    if (stop === "model_context_window_exceeded") {
      failure = { code: "MAX_TOKENS", message: "This conversation is too long. Start a new conversation." };
      break;
    }

    const assistantRow: PendingRow = {
      role: "assistant",
      content: msg.content as unknown[],
      model: msg.model,
      input_tokens: msg.usage?.input_tokens ?? null,
      output_tokens: msg.usage?.output_tokens ?? null,
      stop_reason: stop,
    };

    if (stop === "pause_turn") {
      turn.push(assistantRow);
      messages.push({ role: "assistant", content: msg.content as Anthropic.Beta.BetaContentBlockParam[] });
      continue;
    }

    if (stop === "tool_use") {
      const calls = msg.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      if (calls.length === 0 || finalOnly) {
        failure = { code: "UPSTREAM", message: "The assistant did not finish its answer." };
        break;
      }
      let results: ToolExecution[];
      const limitResult = (name: string, message: string, error: string): ToolExecution => ({
        ok: false as const,
        name,
        label: "Tool limit reached",
        errorKind: "failed" as const,
        durationMs: 0,
        content: JSON.stringify({ error, message }),
      });
      if (toolRounds >= MAX_TOOL_ITERATIONS) {
        // Iteration cap: run nothing more; ask for a final answer from the data gathered.
        finalOnly = true;
        results = calls.map((c) =>
          limitResult(
            c.name,
            `The limit of ${MAX_TOOL_ITERATIONS} tool rounds was reached. Answer now from the tool results you already have, and say what you could not check.`,
            "TOOL_LIMIT_REACHED",
          ),
        );
      } else {
        toolRounds++;
        const runnable = calls.slice(0, MAX_TOOL_CALLS_PER_ROUND);
        const skipped = calls.slice(MAX_TOOL_CALLS_PER_ROUND).map((c) =>
          limitResult(
            c.name,
            `Only ${MAX_TOOL_CALLS_PER_ROUND} tool calls run per step; this call was skipped. Request it again in a later step if you still need it.`,
            "TOOL_CALL_LIMIT",
          ),
        );
        const executed = await Promise.all(
          runnable.map(async (c) => {
            onEvent({ type: "tool", name: c.name, label: toolStartLabel(c.name), status: "start" });
            const r = await executeTool(c.name, c.input, { staff, data });
            toolNames.push(c.name);
            onEvent({ type: "tool", name: c.name, label: r.label, status: r.ok ? "done" : "error" });
            return r;
          }),
        );
        results = [...executed, ...skipped];
      }
      assistantRow.tool_calls = calls.map((c, i) => ({
        name: c.name,
        input: c.input,
        ok: results[i]!.ok,
        label: results[i]!.label,
        duration_ms: results[i]!.durationMs,
      }));
      const toolResults: Anthropic.Beta.BetaToolResultBlockParam[] = calls.map((c, i) => ({
        type: "tool_result",
        tool_use_id: c.id,
        content: results[i]!.content,
        ...(results[i]!.ok ? {} : { is_error: true }),
      }));
      turn.push(assistantRow, { role: "user", content: toolResults });
      messages.push(
        { role: "assistant", content: msg.content as Anthropic.Beta.BetaContentBlockParam[] },
        { role: "user", content: toolResults },
      );
      continue;
    }

    if (stop === "end_turn" || stop === "stop_sequence") {
      turn.push(assistantRow);
      break;
    }
    failure = { code: "UPSTREAM", message: `The assistant stopped unexpectedly (${stop}).` };
    break;
  }

  // --- persist + audit ----------------------------------------------------------
  if (failure) {
    const partial = last ? textOf(last.content) : "";
    const rows: PendingRow[] = [
      turn[0]!,
      {
        role: "assistant",
        content: [{ type: "text", text: partial ? `${partial}\n\n— ${failure.message}` : failure.message }],
        model: last?.model ?? null,
        input_tokens: last?.usage?.input_tokens ?? null,
        output_tokens: last?.usage?.output_tokens ?? null,
        stop_reason: `error:${failure.code}`,
      },
    ];
    await persist(writer(), conversationId, rows);
    if (modelCalls > 0) await auditQuery(`error:${failure.code}`);
    onEvent({ type: "error", code: failure.code, message: failure.message });
    return { ok: false, conversationId, messageId: null, stopReason: null, text: partial, toolNames, error: failure };
  }

  const ids = await persist(writer(), conversationId, turn);
  const messageId = ids.at(-1) ?? null;
  const stopReason = last?.stop_reason ?? "end_turn";
  await auditQuery(stopReason);
  onEvent({ type: "done", messageId, stopReason });
  return { ok: true, conversationId, messageId, stopReason, text: last ? textOf(last.content) : "", toolNames };
}

type HistoryRow = { id: number | string; role: string; content: unknown; stop_reason: string | null };

function hasBlock(r: HistoryRow, type: string): boolean {
  return Array.isArray(r.content) && r.content.some((b) => (b as { type?: unknown } | null)?.type === type);
}
const isToolResultRow = (r: HistoryRow) => hasBlock(r, "tool_result");

/**
 * Rebuilds the replayed history from the newest rows (newest first in, as queried;
 * chronological out).
 * Rows are grouped into turns at user-question boundaries (a user row that is not a
 * tool_result row), so a tool_use/tool_result pair is never split. A partial oldest turn
 * (cut by the row limit) and every turn with a failed (`error:`) row are dropped. Only
 * the newest MAX_HISTORY_TURNS turns are kept, and older turns are dropped until the
 * serialized size is at most MAX_HISTORY_CHARS.
 */
export function buildReplayHistory(
  rows: HistoryRow[],
  limits: { maxTurns?: number; maxChars?: number } = {},
): Anthropic.Beta.BetaMessageParam[] {
  const maxTurns = limits.maxTurns ?? MAX_HISTORY_TURNS;
  const maxChars = limits.maxChars ?? MAX_HISTORY_CHARS;
  const ordered = [...rows].reverse();

  const turns: HistoryRow[][] = [];
  for (const r of ordered) {
    const startsTurn = r.role === "user" && !isToolResultRow(r);
    if (startsTurn) turns.push([r]);
    else if (turns.length > 0) turns.at(-1)!.push(r);
    // Rows before the first turn start belong to a turn cut by the row limit: dropped.
  }

  const complete = turns.filter(
    (t) => !t.some((r) => (r.stop_reason ?? "").startsWith("error:")) && t.at(-1)!.role === "assistant" && !hasBlock(t.at(-1)!, "tool_use"),
  );

  const kept: HistoryRow[][] = [];
  let size = 0;
  for (let i = complete.length - 1; i >= 0 && kept.length < maxTurns; i--) {
    const t = complete[i]!;
    const tSize = t.reduce((n, r) => n + JSON.stringify(r.content ?? null).length, 0);
    if (size + tSize > maxChars) break;
    size += tSize;
    kept.unshift(t);
  }
  return kept.flat().map((r) => ({
    role: r.role === "assistant" ? "assistant" : "user",
    content: r.content as Anthropic.Beta.BetaContentBlockParam[],
  }));
}

/** Inserts the turn's rows in order (one statement); returns their ids. Never throws. */
async function persist(supabase: SupabaseClient<Database>, conversationId: string, rows: PendingRow[]): Promise<number[]> {
  const { data, error } = await supabase
    .from("ai_messages")
    .insert(
      rows.map((r) => ({
        conversation_id: conversationId,
        role: r.role,
        content: r.content as NonNullable<Json>,
        tool_calls: (r.tool_calls ?? null) as Json,
        model: r.model ?? null,
        input_tokens: r.input_tokens ?? null,
        output_tokens: r.output_tokens ?? null,
        stop_reason: r.stop_reason ?? null,
      })),
    )
    .select("id");
  if (error) {
    console.error("[ai] could not store the conversation turn", error.code, error.message);
    return [];
  }
  return (data ?? []).map((r) => Number(r.id));
}
