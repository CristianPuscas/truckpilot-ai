import Anthropic from "@anthropic-ai/sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/server/env", () => ({ getServerEnv: () => ({ anthropicApiKey: undefined }) }));
vi.mock("@/server/services/document-storage", () => ({ DOCUMENTS_BUCKET: "documents" }));

import type { ServerSupabaseClient } from "@/lib/supabase/server";

import { createFakeDb, type FakeDb } from "../../__tests__/fake-supabase";
import { analyzeDocument, buildFileBlock, classifyApiError, DOCUMENT_ANALYSIS_MODEL } from "../document-analysis";

const USER = "a0000000-0000-4000-8000-000000000001";
const DOC = "0d000000-0000-4000-8000-000000000001";
const SHA = "a".repeat(64);

function docRow(over: Record<string, unknown> = {}) {
  return {
    id: DOC,
    document_type: "cdl",
    title: "CDL scan",
    mime_type: "application/pdf",
    storage_path: `drivers/d/${DOC}/cdl.pdf`,
    size_bytes: 4,
    sha256: SHA,
    ...over,
  };
}

let db: FakeDb;
let downloaded: string[];
function supabase(fileBytes: Uint8Array | null = new Uint8Array([37, 80, 68, 70])): ServerSupabaseClient {
  downloaded = [];
  return Object.assign(db.client as object, {
    storage: {
      from: (bucket: string) => ({
        download: async (path: string) => {
          downloaded.push(`${bucket}/${path}`);
          return fileBytes ? { data: new Blob([fileBytes as BlobPart]), error: null } : { data: null, error: { message: "nf" } };
        },
      }),
    },
  }) as unknown as ServerSupabaseClient;
}

function mockClient(impl: (params: Record<string, unknown>) => unknown) {
  const parse = vi.fn(async (params: Record<string, unknown>) => impl(params));
  return { client: { beta: { messages: { parse } } } as unknown as Anthropic, parse };
}

const cdlOutput = {
  holder_name: "Demo Driver Alpha",
  license_class: "A",
  issuing_state: "TX",
  issue_date: "2024-07-01",
  expiration_date: "2028-07-01",
  summary: "A commercial driver's license.",
};

beforeEach(() => {
  db = createFakeDb({ documents: [docRow()], document_analyses: [] });
});

describe("analyzeDocument (mocked Anthropic client)", () => {
  it("without an API key returns NOT_CONFIGURED and records nothing", async () => {
    const r = await analyzeDocument({ writer: db.client as never, supabase: supabase(), userId: USER, documentId: DOC, client: null });
    expect(r).toMatchObject({ ok: false, code: "NOT_CONFIGURED" });
    expect(db.tables.document_analyses).toHaveLength(0);
  });

  it("sends the PDF as a base64 document block with a structured-output schema and stores the result", async () => {
    const { client, parse } = mockClient(() => ({ stop_reason: "end_turn", parsed_output: cdlOutput, usage: { input_tokens: 900, output_tokens: 80 } }));
    const r = await analyzeDocument({ writer: db.client as never, supabase: supabase(), userId: USER, documentId: DOC, client });
    expect(r.ok).toBe(true);
    expect(downloaded).toEqual([`documents/drivers/d/${DOC}/cdl.pdf`]);

    const params = parse.mock.calls[0]![0] as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(params.model).toBe(DOCUMENT_ANALYSIS_MODEL);
    expect(params.thinking).toEqual({ type: "adaptive" });
    expect(params.output_config.effort).toBe("low");
    expect(params.output_config.format.type).toBe("json_schema");
    expect(params.fallbacks).toBe("default");
    expect(params.tool_choice).toBeUndefined();
    const content = params.messages[0].content;
    expect(content[0]).toEqual({ type: "document", source: { type: "base64", media_type: "application/pdf", data: "JVBERg==" } });
    expect(content[1].type).toBe("text");

    const row = db.tables.document_analyses![0]!;
    expect(row).toMatchObject({ document_id: DOC, status: "completed", stop_reason: "end_turn", file_sha256: SHA, requested_by: USER, input_tokens: 900 });
    expect((row.extracted as { fields: Record<string, unknown> }).fields).toMatchObject({ expiration_date: "2028-07-01", license_class: "A" });
    // The document itself is never modified by analysis.
    expect(db.tables.documents![0]).toEqual(docRow());
  });

  it("records the analysis with the service-role writer only (never the caller's session)", async () => {
    const writerDb = createFakeDb({ document_analyses: [] });
    const { client } = mockClient(() => ({ stop_reason: "end_turn", parsed_output: cdlOutput }));
    const r = await analyzeDocument({ writer: writerDb.client as never, supabase: supabase(), userId: USER, documentId: DOC, client });
    expect(r.ok).toBe(true);
    expect(db.tables.document_analyses).toHaveLength(0);
    expect(writerDb.tables.document_analyses).toHaveLength(1);
    expect(writerDb.tables.document_analyses![0]).toMatchObject({ document_id: DOC, requested_by: USER, status: "completed" });
  });

  it("sends images as image blocks and refuses images over 5 MB without calling the API", async () => {
    db.tables.documents = [docRow({ mime_type: "image/png", document_type: "insurance" })];
    const { client, parse } = mockClient(() => ({
      stop_reason: "end_turn",
      parsed_output: { insurer: "Sample (Demo)", policy_number: "P1", effective_date: "2026-01-01", expiry_date: "2027-01-01", summary: null },
    }));
    expect((await analyzeDocument({ writer: db.client as never, supabase: supabase(), userId: USER, documentId: DOC, client })).ok).toBe(true);
    expect((parse.mock.calls[0]![0] as any).messages[0].content[0].type).toBe("image"); // eslint-disable-line @typescript-eslint/no-explicit-any

    const big = await analyzeDocument({ writer: db.client as never, supabase: supabase(new Uint8Array(5 * 1024 * 1024 + 1)), userId: USER, documentId: DOC, client });
    expect(big).toMatchObject({ ok: false, code: "FILE_TOO_LARGE" });
    expect(parse).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["refusal", "refused", "REFUSAL"],
    ["max_tokens", "truncated", "MAX_TOKENS"],
    ["schema_enforcement_failed", "failed", "INVALID_OUTPUT"],
  ])("stop_reason %s is recorded as %s and no output is used", async (stop, status, code) => {
    const { client } = mockClient(() => ({ stop_reason: stop, parsed_output: cdlOutput }));
    const r = await analyzeDocument({ writer: db.client as never, supabase: supabase(), userId: USER, documentId: DOC, client });
    expect(r).toMatchObject({ ok: false, code });
    expect(db.tables.document_analyses![0]).toMatchObject({ status, extracted: null, error_code: code });
  });

  it("a wrong-shaped output is recorded as failed (INVALID_OUTPUT)", async () => {
    const { client } = mockClient(() => ({ stop_reason: "end_turn", parsed_output: { holder_name: 7 } }));
    const r = await analyzeDocument({ writer: db.client as never, supabase: supabase(), userId: USER, documentId: DOC, client });
    expect(r).toMatchObject({ ok: false, code: "INVALID_OUTPUT" });
    expect(db.tables.document_analyses![0]).toMatchObject({ status: "failed" });
  });

  it("API errors: upstream failures are recorded; auth / rate-limit are not", async () => {
    const headers = new Headers();
    const upstream = mockClient(() => {
      throw new Anthropic.InternalServerError(500, { type: "error" }, "boom", headers);
    });
    expect(await analyzeDocument({ writer: db.client as never, supabase: supabase(), userId: USER, documentId: DOC, client: upstream.client })).toMatchObject({
      ok: false,
      code: "UPSTREAM",
    });
    expect(db.tables.document_analyses).toHaveLength(1);

    const auth = mockClient(() => {
      throw new Anthropic.AuthenticationError(401, { type: "error" }, "bad key", headers);
    });
    expect(await analyzeDocument({ writer: db.client as never, supabase: supabase(), userId: USER, documentId: DOC, client: auth.client })).toMatchObject({
      ok: false,
      code: "NOT_CONFIGURED",
    });
    expect(db.tables.document_analyses).toHaveLength(1);
  });

  it("enforces the hourly per-user limit before calling the API", async () => {
    const now = new Date().toISOString();
    db.tables.document_analyses = Array.from({ length: 20 }, (_, i) => ({ id: `x${i}`, requested_by: USER, created_at: now }));
    const { client, parse } = mockClient(() => ({ stop_reason: "end_turn", parsed_output: cdlOutput }));
    expect(await analyzeDocument({ writer: db.client as never, supabase: supabase(), userId: USER, documentId: DOC, client })).toMatchObject({ ok: false, code: "RATE_LIMITED" });
    expect(parse).not.toHaveBeenCalled();
  });

  it("missing document / missing file", async () => {
    const { client } = mockClient(() => ({ stop_reason: "end_turn", parsed_output: cdlOutput }));
    expect(await analyzeDocument({ writer: db.client as never, supabase: supabase(), userId: USER, documentId: "0d000000-0000-4000-8000-000000000999", client })).toMatchObject({
      ok: false,
      code: "NOT_FOUND",
    });
    expect(await analyzeDocument({ writer: db.client as never, supabase: supabase(null), userId: USER, documentId: DOC, client })).toMatchObject({ ok: false, code: "FILE_MISSING" });
  });

  it("helpers", () => {
    expect(buildFileBlock("text/plain", new Uint8Array([1])).ok).toBe(false);
    expect(classifyApiError(new SyntaxError("cut off")).code).toBe("INVALID_OUTPUT");
    expect(classifyApiError(new Anthropic.RateLimitError(429, { type: "error" }, "slow", new Headers())).code).toBe("RATE_LIMITED");
  });
});
