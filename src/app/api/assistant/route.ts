import type { NextRequest } from "next/server";

import { authorizeAction } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { runAssistantTurn, type AssistantEvent } from "@/server/services/ai/assistant";
import { AI_ERROR_MESSAGES } from "@/server/services/ai/client";

/**
 * POST /api/assistant — TruckPilot AI assistant turn as Server-Sent Events.
 *
 * Body: { conversationId?: string, message: string, driverId?: string }
 * Events (one JSON object per `data:` line, see docs/PHASE6_WORK_SPLIT.md):
 *   {type:"conversation",id} {type:"text",delta} {type:"tool",name,label,status}
 *   {type:"done",messageId,stopReason} {type:"error",code,message}
 *
 * Authorization: permission `ai.use` (admin, dispatcher, safety) through the same
 * permission map as requirePermission(); route handlers answer 403 with an error
 * event instead of redirecting. A malformed body answers 400. Every other outcome
 * (NOT_CONFIGURED, DISABLED, RATE_LIMITED, REFUSAL, ...) is a 200 stream that ends
 * with an `error` or `done` event.
 */

const SSE_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-store, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
} as const;

function sse(event: AssistantEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

function single(event: AssistantEvent, status: number): Response {
  return new Response(sse(event), { status, headers: SSE_HEADERS });
}

export async function POST(request: NextRequest): Promise<Response> {
  const auth = await authorizeAction("ai.use");
  if (!auth.ok) {
    return single({ type: "error", code: "FORBIDDEN", message: AI_ERROR_MESSAGES.FORBIDDEN }, 403);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return single({ type: "error", code: "INVALID_REQUEST", message: "Send a JSON body." }, 400);
  }
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (typeof b.message !== "string") {
    return single({ type: "error", code: "INVALID_REQUEST", message: "`message` is required." }, 400);
  }
  const conversationId = typeof b.conversationId === "string" && b.conversationId ? b.conversationId : null;
  const driverId = typeof b.driverId === "string" && b.driverId ? b.driverId : null;

  const supabase = await createClient();
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (event: AssistantEvent) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(sse(event)));
        } catch {
          open = false; // client went away
        }
      };
      try {
        await runAssistantTurn({
          supabase,
          staff: auth.staff,
          conversationId,
          message: b.message as string,
          driverId,
          onEvent: send,
          signal: request.signal,
        });
      } catch (err) {
        console.error("[ai] assistant turn crashed", err);
        send({ type: "error", code: "UPSTREAM", message: AI_ERROR_MESSAGES.UPSTREAM });
      } finally {
        open = false;
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    },
  });

  return new Response(stream, { status: 200, headers: SSE_HEADERS });
}
