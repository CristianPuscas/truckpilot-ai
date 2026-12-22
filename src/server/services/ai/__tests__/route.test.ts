import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/audit", () => ({ logAuditEvent: vi.fn(async () => {}) }));

const authorizeAction = vi.fn();
vi.mock("@/lib/auth/session", () => ({ authorizeAction: (...a: unknown[]) => authorizeAction(...a) }));

const fake = { client: null as unknown };
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fake.client }));

import { createFakeDb } from "../../__tests__/fake-supabase";
import { toDisplayMessages } from "@/server/queries/ai";

const STAFF = { userId: "a0000000-0000-4000-8000-000000000002", email: "d@x.test", fullName: "Dee", role: "dispatcher", locale: "en" };

function post(body: unknown) {
  return new Request("http://localhost/api/assistant", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function events(res: Response) {
  const raw = await res.text();
  expect(raw.endsWith("\n\n")).toBe(true);
  return raw
    .split("\n\n")
    .filter(Boolean)
    .map((chunk) => {
      expect(chunk.startsWith("data: ")).toBe(true);
      return JSON.parse(chunk.slice(6));
    });
}

beforeEach(() => {
  process.env.SUPABASE_SECRET_KEY = "test-secret-key-not-real-0000";
  process.env.APP_URL = "http://localhost:3000";
  delete process.env.ANTHROPIC_API_KEY;
  authorizeAction.mockReset();
  fake.client = createFakeDb({ company_settings: [{ id: 1, ai_enabled: true }], ai_conversations: [], ai_messages: [] }).client;
});

describe("POST /api/assistant", () => {
  it("403 + FORBIDDEN event for anonymous / unauthorized users", async () => {
    authorizeAction.mockResolvedValue({ ok: false, error: { code: "FORBIDDEN", message: "no" } });
    const { POST } = await import("@/app/api/assistant/route");
    const res = await POST(post({ message: "hi" }) as never);
    expect(res.status).toBe(403);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(await events(res)).toEqual([{ type: "error", code: "FORBIDDEN", message: expect.any(String) }]);
    expect(authorizeAction).toHaveBeenCalledWith("ai.use");
  });

  it("400 for a malformed body", async () => {
    authorizeAction.mockResolvedValue({ ok: true, staff: STAFF });
    const { POST } = await import("@/app/api/assistant/route");
    const res = await POST(post("{not json") as never);
    expect(res.status).toBe(400);
    expect((await events(res))[0]).toMatchObject({ type: "error", code: "INVALID_REQUEST" });
  });

  it("streams a NOT_CONFIGURED error event when ANTHROPIC_API_KEY is missing", async () => {
    authorizeAction.mockResolvedValue({ ok: true, staff: STAFF });
    const { POST } = await import("@/app/api/assistant/route");
    const res = await POST(post({ message: "Can Maria drive?" }) as never);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-cache");
    expect(await events(res)).toEqual([
      { type: "error", code: "NOT_CONFIGURED", message: "AI assistant not configured (set ANTHROPIC_API_KEY on the server)." },
    ]);
  });
});

describe("toDisplayMessages", () => {
  it("merges a tool turn into one assistant bubble and hides the request context", () => {
    const at = "2026-12-22T20:00:00Z";
    const out = toDisplayMessages([
      { id: 1, role: "user", content: [{ type: "text", text: "<request_context>\nx\n</request_context>" }, { type: "text", text: "Can Maria drive?" }], tool_calls: null, stop_reason: null, created_at: at },
      { id: 2, role: "assistant", content: [{ type: "tool_use", id: "t", name: "get_driver_hos", input: {} }], tool_calls: [{ name: "get_driver_hos", label: "Checked HOS for D-1042", ok: true }], stop_reason: "tool_use", created_at: at },
      { id: 3, role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "{}" }], tool_calls: null, stop_reason: null, created_at: at },
      { id: 4, role: "assistant", content: [{ type: "thinking", thinking: "" }, { type: "text", text: "Yes." }], tool_calls: null, stop_reason: "end_turn", created_at: at },
      { id: 5, role: "user", content: [{ type: "text", text: "Reset her hours" }], tool_calls: null, stop_reason: null, created_at: at },
      { id: 6, role: "assistant", content: [{ type: "text", text: "Declined." }], tool_calls: null, stop_reason: "error:REFUSAL", created_at: at },
    ]);
    expect(out).toEqual([
      expect.objectContaining({ id: 1, role: "user", text: "Can Maria drive?" }),
      expect.objectContaining({ id: 4, role: "assistant", text: "Yes.", tools: [{ name: "get_driver_hos", label: "Checked HOS for D-1042", ok: true }], errorCode: null }),
      expect.objectContaining({ id: 5, role: "user", text: "Reset her hours" }),
      expect.objectContaining({ id: 6, role: "assistant", errorCode: "REFUSAL" }),
    ]);
  });
});
