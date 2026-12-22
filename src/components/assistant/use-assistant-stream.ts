"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  applyAssistantEvent,
  createSseParser,
  errorCodeForHttpStatus,
  initialTurn,
  type AssistantEvent,
  type TurnState,
} from "./sse";

export type AssistantRequest = { message: string; conversationId?: string | null; driverId?: string | null };

/**
 * Sends one message to POST /api/assistant and folds the SSE events into a
 * `TurnState`. One request at a time; `cancel()` aborts the stream.
 */
export function useAssistantStream(options: { onFinished?: (turn: TurnState) => void } = {}) {
  const [turn, setTurn] = useState<TurnState | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const onFinishedRef = useRef(options.onFinished);
  useEffect(() => {
    onFinishedRef.current = options.onFinished;
  });
  useEffect(() => () => abortRef.current?.abort(), []);

  const send = useCallback(async (req: AssistantRequest) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    let state = initialTurn(req.conversationId ?? null);
    setTurn(state);
    const dispatch = (events: AssistantEvent[]) => {
      if (!events.length) return;
      for (const ev of events) state = applyAssistantEvent(state, ev);
      setTurn(state);
    };

    try {
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "text/event-stream" },
        body: JSON.stringify({
          message: req.message,
          ...(req.conversationId ? { conversationId: req.conversationId } : {}),
          ...(req.driverId ? { driverId: req.driverId } : {}),
        }),
        signal: controller.signal,
      });
      const type = res.headers.get("content-type") ?? "";
      if (!type.includes("text/event-stream") || !res.body) {
        let body: { code?: unknown; message?: unknown; error?: { code?: unknown; message?: unknown } } = {};
        try {
          body = await res.json();
        } catch {
          /* not JSON */
        }
        const code = errorCodeForHttpStatus(res.status, body.code ?? body.error?.code);
        const message = typeof body.message === "string" ? body.message : typeof body.error?.message === "string" ? body.error.message : "";
        dispatch([{ type: "error", code, message }]);
      } else {
        const parser = createSseParser();
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          dispatch(parser.push(value));
        }
        dispatch(parser.flush());
        if (state.status === "streaming") {
          // Stream ended without `done` / `error` (or a non-2xx response without an error event).
          dispatch([
            res.ok
              ? { type: "error", code: "UPSTREAM", message: "The answer stopped unexpectedly." }
              : { type: "error", code: errorCodeForHttpStatus(res.status), message: "" },
          ]);
        }
      }
    } catch (err) {
      if (controller.signal.aborted) {
        if (state.status === "streaming") {
          state = { ...state, status: "done", stopReason: "cancelled" };
          setTurn(state);
        }
      } else {
        console.warn("[assistant] stream failed", err);
        dispatch([{ type: "error", code: "NETWORK", message: "" }]);
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      onFinishedRef.current?.(state);
    }
    return state;
  }, []);

  const cancel = useCallback(() => abortRef.current?.abort(), []);
  const reset = useCallback(() => {
    abortRef.current?.abort();
    setTurn(null);
  }, []);

  return { turn, send, cancel, reset, streaming: turn?.status === "streaming" };
}
