import "server-only";

import Anthropic from "@anthropic-ai/sdk";

import { createClient, type ServerSupabaseClient } from "@/lib/supabase/server";
import { getServerEnv } from "@/server/env";

/**
 * Anthropic client for the TruckPilot AI assistant (ARCHITECTURE_PLAN §7 PHASE 6).
 *
 * - Server-only: the key is read from ANTHROPIC_API_KEY through src/server/env.ts and
 *   never reaches the browser bundle.
 * - Model and request settings come from the plan and the Claude API guidance:
 *   `claude-opus-5-5`, adaptive thinking, explicit effort (`medium` for chat),
 *   streaming + `finalMessage()`, server-side refusal fallback
 *   (`server-side-fallback-2026-07-01`, `fallbacks: "default"`), `tool_choice` left at
 *   `auto` (forced tool choice is a 400 on this model), read-only tools with `strict`.
 * - Every caller checks `stop_reason` (refusal, max_tokens, ...) before using content.
 */

export const AI_MODEL = "claude-opus-5-5";
export const AI_CHAT_EFFORT = "medium" as const;
/** Streaming request: generous room so a long answer is never cut mid-thought. */
export const AI_CHAT_MAX_TOKENS = 64_000;
export const AI_FALLBACK_BETA = "server-side-fallback-2026-07-01";

export type AiErrorCode =
  | "NOT_CONFIGURED"
  | "DISABLED"
  | "RATE_LIMITED"
  | "FORBIDDEN"
  | "REFUSAL"
  | "MAX_TOKENS"
  | "UPSTREAM"
  | "INVALID_REQUEST";

export const AI_ERROR_MESSAGES: Record<AiErrorCode, string> = {
  NOT_CONFIGURED: "AI assistant not configured (set ANTHROPIC_API_KEY on the server).",
  DISABLED: "The AI assistant is turned off for this company (Settings → Company).",
  RATE_LIMITED: "You have reached the limit of 30 assistant requests per hour. Try again later.",
  FORBIDDEN: "You don't have access to the AI assistant or to this conversation.",
  REFUSAL: "The assistant declined to answer this request.",
  MAX_TOKENS: "The answer was too long and was cut off. Ask a narrower question.",
  UPSTREAM: "The AI service is unavailable right now. Try again in a moment.",
  INVALID_REQUEST: "The request was not valid.",
};

export class AiError extends Error {
  readonly code: AiErrorCode;
  constructor(code: AiErrorCode, message: string = AI_ERROR_MESSAGES[code]) {
    super(message);
    this.name = "AiError";
    this.code = code;
  }
}

/** True when a server-side key is present. Never exposes the key itself. */
export function isAiConfigured(): boolean {
  return Boolean(getServerEnv().anthropicApiKey);
}

let cachedClient: Anthropic | null = null;

/** The shared SDK client (retries 2× by default). Throws AiError(NOT_CONFIGURED) without a key. */
export function getAnthropic(): Anthropic {
  const apiKey = getServerEnv().anthropicApiKey;
  if (!apiKey) throw new AiError("NOT_CONFIGURED");
  if (!cachedClient) cachedClient = new Anthropic({ apiKey });
  return cachedClient;
}

/** company_settings.ai_enabled through the caller's RLS session (default true). */
export async function isAiEnabled(supabase?: ServerSupabaseClient): Promise<boolean> {
  const db = supabase ?? (await createClient());
  const { data, error } = await db.from("company_settings").select("ai_enabled").eq("id", 1).maybeSingle();
  if (error) throw new Error(`company_settings.ai_enabled: ${error.code ?? ""} ${error.message}`);
  return data?.ai_enabled ?? true;
}

/** Interface contract for AI-UI: `{ configured, enabled }` (reads the setting with the caller's session). */
export async function getAiStatus(supabase?: ServerSupabaseClient): Promise<{ configured: boolean; enabled: boolean }> {
  const configured = isAiConfigured();
  const enabled = await isAiEnabled(supabase);
  return { configured, enabled };
}

/**
 * Maps SDK errors to assistant error codes, most specific first (typed classes,
 * never message matching). Auth/permission problems with OUR key are reported as
 * NOT_CONFIGURED (the server key is wrong), everything else as UPSTREAM.
 */
export function classifyAnthropicError(err: unknown): { code: AiErrorCode; message: string; status?: number } {
  if (err instanceof AiError) return { code: err.code, message: err.message };
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return { code: "NOT_CONFIGURED", message: "The server's Anthropic API key was rejected.", status: err.status };
  }
  if (err instanceof Anthropic.RateLimitError) {
    return { code: "UPSTREAM", message: "The AI service is busy (rate limited). Try again shortly.", status: err.status };
  }
  if (err instanceof Anthropic.BadRequestError) {
    return { code: "UPSTREAM", message: "The AI service rejected the request.", status: err.status };
  }
  if (err instanceof Anthropic.InternalServerError) {
    return { code: "UPSTREAM", message: AI_ERROR_MESSAGES.UPSTREAM, status: err.status };
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return { code: "UPSTREAM", message: "Could not reach the AI service.", status: undefined };
  }
  if (err instanceof Anthropic.APIError) {
    return { code: "UPSTREAM", message: AI_ERROR_MESSAGES.UPSTREAM, status: err.status };
  }
  return { code: "UPSTREAM", message: AI_ERROR_MESSAGES.UPSTREAM };
}

// ---------------------------------------------------------------------------
// Model client abstraction (injected into the assistant loop; mocked in tests)
// ---------------------------------------------------------------------------
export type ModelTurnRequest = {
  system: Anthropic.Beta.BetaTextBlockParam[];
  tools: Anthropic.Beta.BetaTool[];
  messages: Anthropic.Beta.BetaMessageParam[];
  /** "none" only for the final answer after the tool-iteration cap. */
  toolChoice?: "auto" | "none";
};

export type ModelTurnHandlers = {
  onTextDelta?: (delta: string) => void;
  signal?: AbortSignal;
};

export interface AssistantModelClient {
  readonly model: string;
  /** One streamed Messages API request; resolves with the complete message. */
  createTurn(request: ModelTurnRequest, handlers?: ModelTurnHandlers): Promise<Anthropic.Beta.BetaMessage>;
}

/** Real client: beta Messages stream (server-side fallback beta) → finalMessage(). */
export function createAnthropicModelClient(anthropic: Anthropic = getAnthropic()): AssistantModelClient {
  return {
    model: AI_MODEL,
    async createTurn(request, handlers = {}) {
      const stream = anthropic.beta.messages.stream(
        {
          model: AI_MODEL,
          max_tokens: AI_CHAT_MAX_TOKENS,
          thinking: { type: "adaptive" },
          output_config: { effort: AI_CHAT_EFFORT },
          betas: [AI_FALLBACK_BETA],
          fallbacks: "default",
          // Automatic prompt caching: the last cacheable block moves with the conversation;
          // the stable system prompt carries its own breakpoint (see system-prompt.ts).
          cache_control: { type: "ephemeral" },
          system: request.system,
          tools: request.tools,
          tool_choice: { type: request.toolChoice ?? "auto" },
          messages: request.messages,
        },
        { signal: handlers.signal },
      );
      if (handlers.onTextDelta) stream.on("text", (delta) => handlers.onTextDelta?.(delta));
      return stream.finalMessage();
    },
  };
}
