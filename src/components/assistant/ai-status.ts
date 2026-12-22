/**
 * User-facing copy for every AI state (assistant SSE error codes, document
 * analysis outcomes). Isomorphic and pure so it is unit-tested.
 */

/** SSE error codes of POST /api/assistant (docs/PHASE6_WORK_SPLIT.md interface). */
export const ASSISTANT_ERROR_CODES = [
  "NOT_CONFIGURED",
  "DISABLED",
  "RATE_LIMITED",
  "FORBIDDEN",
  "REFUSAL",
  "MAX_TOKENS",
  "UPSTREAM",
] as const;
export type AssistantErrorCode = (typeof ASSISTANT_ERROR_CODES)[number];

/** Extra codes of the document-analysis action. */
export type AiStateCode =
  | AssistantErrorCode
  | "FILE_TOO_LARGE"
  | "FILE_MISSING"
  | "INVALID_OUTPUT"
  | "NOT_FOUND"
  | "NETWORK"
  | "INVALID_REQUEST";

export type AiStateTone = "info" | "warning" | "error";

export type AiStateCopy = {
  title: string;
  description: string;
  tone: AiStateTone;
  /** Whether trying the same request again can help. */
  retryable: boolean;
};

export const NOT_CONFIGURED_TEXT = "AI assistant not configured (set ANTHROPIC_API_KEY on the server)";

const COPY: Record<AiStateCode, AiStateCopy> = {
  NOT_CONFIGURED: {
    title: NOT_CONFIGURED_TEXT,
    description:
      "The AI features need an Anthropic API key on the server. Everything else in TruckPilot works without it. An admin can add ANTHROPIC_API_KEY to the server environment and restart.",
    tone: "info",
    retryable: false,
  },
  DISABLED: {
    title: "AI features are turned off",
    description: "An admin has turned off the AI assistant for the company in Settings.",
    tone: "info",
    retryable: false,
  },
  RATE_LIMITED: {
    title: "Too many AI requests",
    description: "You've reached the hourly limit for AI requests. Wait a little and try again.",
    tone: "warning",
    retryable: true,
  },
  FORBIDDEN: {
    title: "Not allowed",
    description: "Your role can't use the AI assistant, or your session has expired. Sign in again if this persists.",
    tone: "error",
    retryable: false,
  },
  REFUSAL: {
    title: "The AI declined this request",
    description:
      "The model declined to answer. Rephrase the question. The assistant can't change logs, reset hours or approve anything — use the corrections workflow for that.",
    tone: "warning",
    retryable: true,
  },
  MAX_TOKENS: {
    title: "The answer was cut off",
    description: "The response hit its length limit before it finished. Ask a narrower question (one driver or a shorter period).",
    tone: "warning",
    retryable: true,
  },
  UPSTREAM: {
    title: "The AI service had a problem",
    description: "The request couldn't be completed. Try again in a minute.",
    tone: "error",
    retryable: true,
  },
  FILE_TOO_LARGE: {
    title: "File too large to analyze",
    description: "Images larger than 5 MB can't be analyzed. Upload a smaller scan or a PDF.",
    tone: "warning",
    retryable: false,
  },
  FILE_MISSING: {
    title: "File not available",
    description: "The stored file for this document couldn't be loaded.",
    tone: "error",
    retryable: false,
  },
  INVALID_OUTPUT: {
    title: "The AI answer couldn't be used",
    description: "The response didn't match the expected format. Try again.",
    tone: "warning",
    retryable: true,
  },
  NOT_FOUND: {
    title: "Not found",
    description: "This record no longer exists.",
    tone: "error",
    retryable: false,
  },
  INVALID_REQUEST: {
    title: "The request wasn't accepted",
    description: "Check the question (and the selected driver) and send it again.",
    tone: "warning",
    retryable: true,
  },
  NETWORK: {
    title: "Connection problem",
    description: "The browser lost the connection to the server. Check your network and try again.",
    tone: "error",
    retryable: true,
  },
};

export function isAiStateCode(code: unknown): code is AiStateCode {
  return typeof code === "string" && Object.hasOwn(COPY, code);
}

/** Copy for a code; unknown codes are treated as UPSTREAM. */
export function describeAiState(code: string): AiStateCopy & { code: AiStateCode } {
  const known: AiStateCode = isAiStateCode(code) ? code : "UPSTREAM";
  return { code: known, ...COPY[known] };
}

/** Shown under every AI answer / suggestion. */
export const AI_VERIFY_NOTE = "AI-generated; verify against logs.";
