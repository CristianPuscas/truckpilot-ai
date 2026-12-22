import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const auth = vi.hoisted(() => ({ current: null as null | { role: "admin" | "dispatcher" | "safety"; userId: string } }));
vi.mock("@/lib/auth/session", async () => {
  const { PERMISSIONS } = await import("@/lib/auth/permissions");
  return {
    authorizeAction: vi.fn(async (p: keyof typeof PERMISSIONS) => {
      if (!auth.current) return { ok: false, error: { code: "FORBIDDEN", message: "Sign in again." } };
      if (!(PERMISSIONS[p] as readonly string[]).includes(auth.current.role)) {
        return { ok: false, error: { code: "FORBIDDEN", message: "You don't have permission to perform this action." } };
      }
      return { ok: true, staff: { ...auth.current, email: "x@test", fullName: "X" } };
    }),
  };
});

const audit = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/auth/audit", () => ({ logAuditEvent: audit }));

const fake = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => fake.client) }));

const aiStatus = vi.hoisted(() => ({ configured: false, enabled: true }));
vi.mock("@/server/services/ai/client", () => ({
  AI_MODEL: "claude-opus-5-5",
  AI_FALLBACK_BETA: "server-side-fallback-2026-07-01",
  getAiStatus: vi.fn(async () => ({ ...aiStatus })),
  isAiConfigured: () => aiStatus.configured,
  getAnthropic: () => {
    throw new Error("the real client must not be used in tests");
  },
}));
vi.mock("@/server/services/document-storage", () => ({ DOCUMENTS_BUCKET: "documents" }));

import { normalizeExtraction } from "@/lib/validation/document-analysis";

import { createFakeDb, type FakeDb } from "../../services/__tests__/fake-supabase";
import { analyzeDocumentWithAi, applyDocumentAnalysisValue } from "../document-analysis";

const ADMIN = "a0000000-0000-4000-8000-000000000001";
const DISPATCHER = "a0000000-0000-4000-8000-000000000002";
const DOC = "0d000000-0000-4000-8000-000000000001";
const ANALYSIS = "0a000000-0000-4000-8000-000000000001";

let db: FakeDb;

function seed(docOver: Record<string, unknown> = {}, analysisOver: Record<string, unknown> = {}) {
  db = createFakeDb({
    documents: [
      {
        id: DOC,
        title: "CDL scan",
        review_status: "pending",
        archived_at: null,
        uploaded_by: DISPATCHER,
        issued_on: "2024-07-01",
        expires_on: "2026-01-01",
        driver_id: null,
        load_id: null,
        truck_id: null,
        trailer_id: null,
        ...docOver,
      },
    ],
    document_analyses: [
      {
        id: ANALYSIS,
        document_id: DOC,
        status: "completed",
        model: "claude-opus-5-5",
        extracted: normalizeExtraction("cdl", {
          holder_name: "Demo Driver Alpha",
          license_class: "A",
          issuing_state: "TX",
          issue_date: "2024-07-01",
          expiration_date: "2028-07-01",
          summary: null,
        }),
        ...analysisOver,
      },
    ],
  });
  fake.client = db.client;
}

beforeEach(() => {
  audit.mockClear();
  auth.current = { role: "admin", userId: ADMIN };
  aiStatus.configured = false;
  aiStatus.enabled = true;
  seed();
});

describe("applyDocumentAnalysisValue", () => {
  it("admin applies the suggested expiry: documents updated from the stored analysis and audited", async () => {
    const r = await applyDocumentAnalysisValue({ analysisId: ANALYSIS, field: "expiration_date" });
    expect(r).toEqual({ ok: true, data: { column: "expires_on", value: "2028-07-01", changed: true } });
    expect(db.tables.documents![0]!.expires_on).toBe("2028-07-01");
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(
      expect.anything(),
      "document.ai_value_applied",
      expect.objectContaining({
        table: "documents",
        recordId: DOC,
        context: expect.objectContaining({ analysis_id: ANALYSIS, field: "expiration_date", column: "expires_on", from: "2026-01-01", to: "2028-07-01" }),
      }),
    );
  });

  it("an unchanged value is a no-op (no update, no audit)", async () => {
    const r = await applyDocumentAnalysisValue({ analysisId: ANALYSIS, field: "issue_date" });
    expect(r).toEqual({ ok: true, data: { column: "issued_on", value: "2024-07-01", changed: false } });
    expect(audit).not.toHaveBeenCalled();
  });

  it("signed-out users are refused", async () => {
    auth.current = null;
    const r = await applyDocumentAnalysisValue({ analysisId: ANALYSIS, field: "expiration_date" });
    expect(r.ok).toBe(false);
    expect(db.tables.documents![0]!.expires_on).toBe("2026-01-01");
  });

  it("dispatchers may apply only to their own pending uploads (RLS mirror)", async () => {
    auth.current = { role: "dispatcher", userId: DISPATCHER };
    expect((await applyDocumentAnalysisValue({ analysisId: ANALYSIS, field: "expiration_date" })).ok).toBe(true);

    seed({ uploaded_by: ADMIN });
    const notOwn = await applyDocumentAnalysisValue({ analysisId: ANALYSIS, field: "expiration_date" });
    expect(notOwn).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });

    seed({ review_status: "approved" });
    const reviewed = await applyDocumentAnalysisValue({ analysisId: ANALYSIS, field: "expiration_date" });
    expect(reviewed).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    expect(db.tables.documents![0]!.expires_on).toBe("2026-01-01");
    expect(audit).toHaveBeenCalledTimes(1);
  });

  it("only applicable date fields; never non-date fields, failed analyses or archived documents", async () => {
    expect(await applyDocumentAnalysisValue({ analysisId: ANALYSIS, field: "license_class" })).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    seed({}, { status: "refused", extracted: null });
    expect(await applyDocumentAnalysisValue({ analysisId: ANALYSIS, field: "expiration_date" })).toMatchObject({ ok: false, error: { code: "RULE" } });
    seed({ archived_at: "2026-12-01T00:00:00Z" });
    expect(await applyDocumentAnalysisValue({ analysisId: ANALYSIS, field: "expiration_date" })).toMatchObject({ ok: false, error: { code: "RULE" } });
    expect(audit).not.toHaveBeenCalled();
  });

  it("refuses an expiry before the issued date", async () => {
    seed({ issued_on: "2029-01-01", expires_on: null });
    expect(await applyDocumentAnalysisValue({ analysisId: ANALYSIS, field: "expiration_date" })).toMatchObject({ ok: false, error: { code: "RULE" } });
  });

  it("rejects malformed input", async () => {
    expect(await applyDocumentAnalysisValue({ analysisId: "nope", field: "expiration_date" })).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
  });
});

describe("analyzeDocumentWithAi", () => {
  it("reports NOT_CONFIGURED without a key (no API call, nothing stored)", async () => {
    const r = await analyzeDocumentWithAi({ documentId: DOC });
    expect(r).toEqual({ ok: true, data: expect.objectContaining({ status: "failed", code: "NOT_CONFIGURED", analysis: null }) });
    expect(db.tables.document_analyses).toHaveLength(1);
  });

  it("reports DISABLED when an admin turned AI off", async () => {
    aiStatus.configured = true;
    aiStatus.enabled = false;
    const r = await analyzeDocumentWithAi({ documentId: DOC });
    expect(r).toMatchObject({ ok: true, data: { status: "failed", code: "DISABLED" } });
  });
});
