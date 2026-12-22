import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/audit", () => ({ logAuditEvent: vi.fn(async () => {}) }));

import Anthropic from "@anthropic-ai/sdk";

import type { StaffSession } from "@/lib/auth/types";

import { MAX_TOOL_ITERATIONS, runAssistantTurn, type AssistantEvent, type RunAssistantTurnOptions } from "../assistant";
import { createFakeDb, type FakeDb } from "../../__tests__/fake-supabase";
import { DRIVER_ID, fakeDataSource, message, scriptedClient, text, toolUse } from "./fixtures";

const STAFF: StaffSession = { userId: "a0000000-0000-4000-8000-000000000002", email: "d@x.test", fullName: "Dee", role: "dispatcher" };

let db: FakeDb;
beforeEach(() => {
  db = createFakeDb({
    company_settings: [{ id: 1, ai_enabled: true, home_terminal_timezone: "America/Chicago" }],
    drivers: [{ id: DRIVER_ID, full_name: "Maria Garcia", driver_code: "D-1042" }],
    ai_conversations: [],
    ai_messages: [],
  });
});

function run(over: Partial<RunAssistantTurnOptions> & Pick<RunAssistantTurnOptions, "client">) {
  const events: AssistantEvent[] = [];
  const audit = vi.fn(async () => {});
  const data = fakeDataSource();
  const p = runAssistantTurn({
    supabase: db.client as never,
    staff: STAFF,
    message: "Can Maria drive right now?",
    onEvent: (e) => events.push(e),
    configured: true,
    rateLimit: async () => ({ allowed: true, remaining: 29, resetAt: null }),
    tools: data,
    audit: audit as never,
    now: () => Date.parse("2026-12-22T20:00:00Z"),
    ...over,
  });
  return { p, events, audit, data };
}

describe("runAssistantTurn — tool loop", () => {
  it("runs only read tools, streams the SSE event sequence and persists the turn", async () => {
    const client = scriptedClient([
      message("tool_use", [toolUse("search_drivers", { query: "Maria" }), toolUse("get_driver_hos", { driver_id: DRIVER_ID })]),
      message("end_turn", [text("Yes — **Maria Garcia (D-1042)** can drive.")]),
    ]);
    const { p, events, audit, data } = run({ client });
    const res = await p;

    expect(res.ok).toBe(true);
    expect(data.calls.sort()).toEqual(["getDriverHos", "searchDrivers"]);
    expect(events.map((e) => (e.type === "tool" ? `tool:${e.name}:${e.status}` : e.type))).toEqual([
      "conversation",
      "tool:search_drivers:start",
      "tool:get_driver_hos:start",
      "tool:search_drivers:done",
      "tool:get_driver_hos:done",
      "text",
      "done",
    ]);
    const done = events.at(-1) as Extract<AssistantEvent, { type: "done" }>;
    expect(done.stopReason).toBe("end_turn");
    expect(done.messageId).not.toBeNull();

    // Second request carries the assistant tool_use turn and ONE user message with both results.
    const second = client.requests[1]!.messages;
    const results = second.at(-1)!;
    expect(results.role).toBe("user");
    expect((results.content as { type: string }[]).map((b) => b.type)).toEqual(["tool_result", "tool_result"]);
    expect(client.requests.every((r) => r.toolChoice === "auto")).toBe(true);

    // Persisted: user, assistant(tool_use), user(tool_result), assistant(final).
    expect(db.tables.ai_messages!.map((m) => `${m.role}:${m.stop_reason ?? ""}`)).toEqual([
      "user:",
      "assistant:tool_use",
      "user:",
      "assistant:end_turn",
    ]);
    expect(db.tables.ai_conversations).toHaveLength(1);
    expect(db.tables.ai_conversations![0]).toMatchObject({ user_id: STAFF.userId, title: "Can Maria drive right now?" });

    // Audit: tool names only, never the content.
    expect(audit).toHaveBeenCalledTimes(1);
    const [, action, auditOpts] = audit.mock.calls[0] as unknown as [unknown, string, { context: Record<string, unknown> }];
    expect(action).toBe("ai.query");
    expect(auditOpts.context.tools).toEqual(["search_drivers", "get_driver_hos"]);
    expect(JSON.stringify(auditOpts)).not.toContain("Can Maria drive");
  });

  it("answers an unknown / write-like tool call with an error result and runs nothing", async () => {
    const client = scriptedClient([
      message("tool_use", [toolUse("update_duty_event", { event_id: "e1", status: "off_duty" })]),
      message("end_turn", [text("I can't change logs; request a correction.")]),
    ]);
    const { p, events, data } = run({ client });
    await p;
    expect(data.calls).toEqual([]);
    expect(events).toContainEqual(expect.objectContaining({ type: "tool", name: "update_duty_event", status: "error" }));
    const results = client.requests[1]!.messages.at(-1)!.content as { is_error?: boolean }[];
    expect(results[0]!.is_error).toBe(true);
  });

  it(`stops executing tools after ${MAX_TOOL_ITERATIONS} rounds and forces a final answer without tools`, async () => {
    const client = scriptedClient([
      (req) =>
        req.toolChoice === "none"
          ? message("end_turn", [text("Here is what I found so far.")])
          : message("tool_use", [toolUse("get_fleet_summary", {})]),
    ]);
    const { p, data, events } = run({ client });
    const res = await p;
    expect(res.ok).toBe(true);
    expect(data.calls.filter((c) => c === "getFleetSummary")).toHaveLength(MAX_TOOL_ITERATIONS);
    expect(client.requests).toHaveLength(MAX_TOOL_ITERATIONS + 2);
    expect(client.requests.at(-1)!.toolChoice).toBe("none");
    expect(events.filter((e) => e.type === "tool" && e.status === "start")).toHaveLength(MAX_TOOL_ITERATIONS);
  });

  it("refusal: no tool of that turn runs, REFUSAL error, failed turn stored but not replayed", async () => {
    const client = scriptedClient([message("refusal", [toolUse("get_driver_hos", { driver_id: DRIVER_ID })])]);
    const { p, events, data } = run({ client });
    const res = await p;
    expect(res.ok).toBe(false);
    expect(data.calls).toEqual([]);
    expect(events.at(-1)).toMatchObject({ type: "error", code: "REFUSAL" });
    expect(db.tables.ai_messages!.map((m) => m.stop_reason ?? null)).toEqual([null, "error:REFUSAL"]);

    // Next turn in the same conversation: the failed assistant row is not sent to the model.
    const conversationId = res.conversationId!;
    const client2 = scriptedClient([message("end_turn", [text("ok")])]);
    await run({ client: client2, conversationId, message: "Try again" }).p;
    const sent = client2.requests[0]!.messages;
    expect(sent.map((m) => m.role)).toEqual(["user", "user"]);
  });

  it("max_tokens: reports MAX_TOKENS and never runs a truncated tool call", async () => {
    const client = scriptedClient([message("max_tokens", [text("Partial"), toolUse("get_driver_hos", { driver_id: DRIVER_ID })])]);
    const { p, events, data } = run({ client });
    const res = await p;
    expect(res.error?.code).toBe("MAX_TOKENS");
    expect(data.calls).toEqual([]);
    expect(events.at(-1)).toMatchObject({ type: "error", code: "MAX_TOKENS" });
  });

  it("maps typed SDK errors to UPSTREAM / NOT_CONFIGURED", async () => {
    const authErr = new Anthropic.AuthenticationError(401, { type: "error" }, "bad key", new Headers());
    const r1 = await run({ client: scriptedClient([authErr]) }).p;
    expect(r1.error?.code).toBe("NOT_CONFIGURED");
    const overloaded = new Anthropic.InternalServerError(529, { type: "error" }, "overloaded", new Headers());
    const r2 = await run({ client: scriptedClient([overloaded]) }).p;
    expect(r2.error?.code).toBe("UPSTREAM");
  });

  it("re-issues a turn whose stream failed without an API error (unparseable tool input)", async () => {
    const client = scriptedClient([new SyntaxError("Unexpected end of JSON input"), message("end_turn", [text("Done")])]);
    const res = await run({ client }).p;
    expect(res.ok).toBe(true);
    expect(client.requests).toHaveLength(2);
  });
});

describe("runAssistantTurn — gates", () => {
  it("NOT_CONFIGURED without a key: no model call, no DB write", async () => {
    const client = scriptedClient([message("end_turn", [text("x")])]);
    const { p, events } = run({ client, configured: false });
    const res = await p;
    expect(res.error?.code).toBe("NOT_CONFIGURED");
    expect(events).toEqual([{ type: "error", code: "NOT_CONFIGURED", message: expect.stringContaining("ANTHROPIC_API_KEY") }]);
    expect(client.requests).toHaveLength(0);
    expect(db.tables.ai_conversations).toHaveLength(0);
  });

  it("DISABLED when company_settings.ai_enabled is false", async () => {
    db.tables.company_settings![0]!.ai_enabled = false;
    const client = scriptedClient([message("end_turn", [text("x")])]);
    const res = await run({ client }).p;
    expect(res.error?.code).toBe("DISABLED");
    expect(client.requests).toHaveLength(0);
  });

  it("RATE_LIMITED after 30 requests in the hour (DB counter result)", async () => {
    const client = scriptedClient([message("end_turn", [text("x")])]);
    const res = await run({ client, rateLimit: async () => ({ allowed: false, remaining: 0, resetAt: null }) }).p;
    expect(res.error?.code).toBe("RATE_LIMITED");
    expect(client.requests).toHaveLength(0);
    expect(db.tables.ai_conversations).toHaveLength(0);
  });

  it("uses the DB rate counter RPC with the 30/hour limit by default", async () => {
    db.rpcHandlers.ai_consume_request = (args) => ({ allowed: (args.p_limit as number) === 30 ? false : true, limit: 30, used: 30, remaining: 0, reset_at: null });
    const client = scriptedClient([message("end_turn", [text("x")])]);
    const res = await run({ client, rateLimit: undefined }).p;
    expect(db.rpcCalls).toEqual([{ name: "ai_consume_request", args: { p_limit: 30 } }]);
    expect(res.error?.code).toBe("RATE_LIMITED");
  });

  it("FORBIDDEN for a conversation that is not visible (another user's — RLS returns nothing)", async () => {
    const client = scriptedClient([message("end_turn", [text("x")])]);
    const res = await run({ client, conversationId: "c0000000-0000-4000-8000-000000000001" }).p;
    expect(res.error?.code).toBe("FORBIDDEN");
    expect(client.requests).toHaveLength(0);
  });

  it("puts the selected driver and timezone in the request context, after the cached system prompt", async () => {
    const client = scriptedClient([message("end_turn", [text("x")])]);
    await run({ client, driverId: DRIVER_ID }).p;
    const req = client.requests[0]!;
    expect(req.system[0]!.cache_control).toEqual({ type: "ephemeral" });
    expect(req.system[0]!.text).not.toMatch(/Maria|D-1042|Current time/);
    const first = (req.messages[0]!.content as { text: string }[])[0]!.text;
    expect(first).toContain("Maria Garcia (D-1042)");
    expect(first).toContain("America/Chicago");
    expect(db.tables.ai_conversations![0]!.driver_id).toBe(DRIVER_ID);
  });

  it("validates the message", async () => {
    const client = scriptedClient([message("end_turn", [text("x")])]);
    const res = await run({ client, message: "   " }).p;
    expect(res.error?.code).toBe("INVALID_REQUEST");
  });
});
