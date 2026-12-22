import { z } from "zod";

import { ASSISTANT_ERROR_CODES, type AssistantErrorCode } from "./ai-status";

/**
 * Client side of the POST /api/assistant SSE contract
 * (docs/PHASE6_WORK_SPLIT.md → Interface). Pure; unit-tested.
 */

const eventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("conversation"), id: z.string().min(1) }),
  z.object({ type: z.literal("text"), delta: z.string() }),
  z.object({
    type: z.literal("tool"),
    name: z.string(),
    label: z.string().optional().default(""),
    status: z.enum(["start", "done", "error"]),
  }),
  z.object({
    type: z.literal("done"),
    messageId: z
      .union([z.string(), z.number()])
      .nullish()
      .transform((v) => (v === null || v === undefined ? null : String(v))),
    stopReason: z.string().nullish(),
  }),
  z.object({ type: z.literal("error"), code: z.string(), message: z.string().optional().default("") }),
]);

export type AssistantEvent = z.infer<typeof eventSchema>;

/** Incremental `text/event-stream` parser; tolerates chunk boundaries anywhere. */
export function createSseParser() {
  let buffer = "";

  function parseBlock(block: string): AssistantEvent | null {
    const data: string[] = [];
    for (const raw of block.split("\n")) {
      const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
      if (!line || line.startsWith(":")) continue; // keep-alive comment
      if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
    if (!data.length) return null;
    try {
      const r = eventSchema.safeParse(JSON.parse(data.join("\n")));
      return r.success ? r.data : null;
    } catch {
      return null;
    }
  }

  function drain(final: boolean): AssistantEvent[] {
    const events: AssistantEvent[] = [];
    buffer = buffer.replace(/\r\n/g, "\n");
    let idx: number;
    while ((idx = buffer.indexOf("\n\n")) !== -1) {
      const ev = parseBlock(buffer.slice(0, idx));
      buffer = buffer.slice(idx + 2);
      if (ev) events.push(ev);
    }
    if (final && buffer.trim()) {
      const ev = parseBlock(buffer);
      buffer = "";
      if (ev) events.push(ev);
    }
    return events;
  }

  return {
    push(chunk: string): AssistantEvent[] {
      buffer += chunk;
      return drain(false);
    },
    flush(): AssistantEvent[] {
      return drain(true);
    },
  };
}

export type ToolChip = { name: string; label: string; status: "start" | "done" | "error" };

export type TurnState = {
  conversationId: string | null;
  text: string;
  tools: ToolChip[];
  status: "streaming" | "done" | "error";
  error: { code: string; message: string } | null;
  messageId: string | null;
  stopReason: string | null;
};

export const initialTurn = (conversationId: string | null = null): TurnState => ({
  conversationId,
  text: "",
  tools: [],
  status: "streaming",
  error: null,
  messageId: null,
  stopReason: null,
});

/** Stop reasons of a `done` event that mean the answer is incomplete or withheld. */
const STOP_REASON_ERRORS: Record<string, AssistantErrorCode> = { refusal: "REFUSAL", max_tokens: "MAX_TOKENS" };

export function applyAssistantEvent(state: TurnState, ev: AssistantEvent): TurnState {
  switch (ev.type) {
    case "conversation":
      return { ...state, conversationId: ev.id };
    case "text":
      return { ...state, text: state.text + ev.delta };
    case "tool": {
      if (ev.status === "start") {
        return { ...state, tools: [...state.tools, { name: ev.name, label: ev.label || ev.name, status: "start" }] };
      }
      // Finish the most recent running chip of that tool.
      const tools = [...state.tools];
      for (let i = tools.length - 1; i >= 0; i--) {
        if (tools[i]!.name === ev.name && tools[i]!.status === "start") {
          tools[i] = { ...tools[i]!, label: ev.label || tools[i]!.label, status: ev.status };
          return { ...state, tools };
        }
      }
      return { ...state, tools: [...tools, { name: ev.name, label: ev.label || ev.name, status: ev.status }] };
    }
    case "done": {
      const stopReason = ev.stopReason ?? null;
      const code = stopReason ? STOP_REASON_ERRORS[stopReason] : undefined;
      return {
        ...state,
        status: code ? "error" : "done",
        error: code ? { code, message: "" } : null,
        messageId: ev.messageId ?? null,
        stopReason,
        tools: state.tools.map((t) => (t.status === "start" ? { ...t, status: "done" } : t)),
      };
    }
    case "error":
      return {
        ...state,
        status: "error",
        error: { code: ev.code, message: ev.message },
        tools: state.tools.map((t) => (t.status === "start" ? { ...t, status: "error" } : t)),
      };
  }
}

export function isAssistantErrorCode(code: unknown): code is AssistantErrorCode {
  return typeof code === "string" && (ASSISTANT_ERROR_CODES as readonly string[]).includes(code);
}

/** Error code for a non-SSE HTTP response from the route. */
export function errorCodeForHttpStatus(status: number, bodyCode?: unknown): AssistantErrorCode {
  if (isAssistantErrorCode(bodyCode)) return bodyCode;
  if (status === 401 || status === 403) return "FORBIDDEN";
  if (status === 429) return "RATE_LIMITED";
  if (status === 503) return "NOT_CONFIGURED";
  return "UPSTREAM";
}
