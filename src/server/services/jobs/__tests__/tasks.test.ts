import { beforeEach, describe, expect, it, vi } from "vitest";

const ensureFresh = vi.fn();
vi.mock("../../hos-core", async (orig) => ({
  ...(await orig<typeof import("../../hos-core")>()),
  ensureFreshSnapshots: (...a: unknown[]) => ensureFresh(...a),
}));

import {
  documentExpiryAlertsJob,
  hosRefreshJob,
  OPS_LIMITS,
  pruneAiRequestLogJob,
  pruneHosSnapshotsJob,
  purgeOrphanObjectsJob,
  purgeUploadIntentsJob,
  SCHEDULES,
  type JobContext,
} from "../tasks";

import { mockDb, PATH_A, PATH_B, type MockDb } from "./mock-db";

function ctx(db: MockDb, budgetMs = 60_000): JobContext {
  const t0 = Date.parse("2026-12-22T09:17:00Z");
  return { db: db.client, nowMs: t0, deadlineMs: t0 + budgetMs, now: () => t0 };
}

beforeEach(() => ensureFresh.mockReset());

describe("hosRefreshJob", () => {
  it("re-checks drivers with engine violations, then sweeps stale snapshots", async () => {
    const db = mockDb({
      rpc: { ops_hos_recheck_candidates: () => ({ data: [{ driver_id: "d1" }, { driver_id: "d2" }], error: null }) },
    });
    ensureFresh
      .mockResolvedValueOnce({ stale: 2, computed: 2, failed: [] })
      .mockResolvedValueOnce({ stale: 5, computed: 4, failed: [{ driverId: "d9", error: "x" }] });
    const result = await hosRefreshJob({ maxAgeMinutes: 20, limit: 300 })(ctx(db));

    expect(ensureFresh.mock.calls[0][1]).toMatchObject({ driverIds: ["d1", "d2"], maxAgeMinutes: 15 });
    expect(ensureFresh.mock.calls[1][1]).toMatchObject({ maxAgeMinutes: 20, limit: 300 });
    expect(ensureFresh.mock.calls[1][1].driverIds).toBeUndefined();
    expect(result).toEqual({ recheckCandidates: 2, recheckComputed: 2, stale: 5, computed: 4, failedDrivers: 1 });
  });

  it("skips the re-check pass when there are no candidates", async () => {
    const db = mockDb({ rpc: { ops_hos_recheck_candidates: () => ({ data: [], error: null }) } });
    ensureFresh.mockResolvedValueOnce({ stale: 0, computed: 0, failed: [] });
    await hosRefreshJob({ maxAgeMinutes: 60, limit: 500 })(ctx(db));
    expect(ensureFresh).toHaveBeenCalledTimes(1);
  });

  it("throws when every recompute failed (so the run is marked failed)", async () => {
    const db = mockDb({ rpc: { ops_hos_recheck_candidates: () => ({ data: [], error: null }) } });
    ensureFresh.mockResolvedValueOnce({ stale: 2, computed: 0, failed: [{ driverId: "a", error: "boom" }, { driverId: "b", error: "boom" }] });
    await expect(hosRefreshJob({ maxAgeMinutes: 60, limit: 500 })(ctx(db))).rejects.toThrow(/failed for all 2/);
  });

  it("propagates an RPC error", async () => {
    const db = mockDb({ rpc: { ops_hos_recheck_candidates: () => ({ data: null, error: { message: "nope", code: "42501" } }) } });
    await expect(hosRefreshJob({ maxAgeMinutes: 60, limit: 500 })(ctx(db))).rejects.toThrow("ops_hos_recheck_candidates: 42501 nope");
  });
});

describe("documentExpiryAlertsJob", () => {
  it("calls the sync RPC unthrottled and returns its counts", async () => {
    const db = mockDb({ rpc: { sync_document_expiry_alerts: () => ({ data: { ran: true, items: 3, created: 2 }, error: null }) } });
    expect(await documentExpiryAlertsJob(ctx(db))).toEqual({ ran: true, items: 3, created: 2 });
    expect(db.rpcCalls[0].args).toEqual({ p_min_interval_minutes: 0 });
  });
});

describe("pruneHosSnapshotsJob", () => {
  it("loops full batches and stops on a short one", async () => {
    const sizes = [OPS_LIMITS.snapshotBatch, OPS_LIMITS.snapshotBatch, 12];
    const db = mockDb({ rpc: { ops_prune_hos_snapshots: (_a, n) => ({ data: sizes[n - 1], error: null }) } });
    const r = await pruneHosSnapshotsJob(ctx(db));
    expect(r).toMatchObject({ deleted: 2 * OPS_LIMITS.snapshotBatch + 12, batches: 3 });
    expect(db.rpcCalls[0].args).toEqual({ p_keep_days: 30, p_keep_alert_days: 400, p_limit: OPS_LIMITS.snapshotBatch });
  });

  it("starts no batch when the budget is already spent", async () => {
    const db = mockDb({ rpc: { ops_prune_hos_snapshots: () => ({ data: 1, error: null }) } });
    const r = await pruneHosSnapshotsJob(ctx(db, 0));
    expect(r).toMatchObject({ deleted: 0, batches: 0 });
  });
});

describe("purgeUploadIntentsJob", () => {
  it("removes never-finalized objects, keeps documented ones, deletes the intents", async () => {
    const db = mockDb({
      from: (table, ops) => {
        if (table === "document_upload_intents" && ops.some((o) => o.op === "delete")) return { data: null, error: null };
        if (table === "document_upload_intents")
          return {
            data: [
              { id: "i1", storage_path: PATH_A },
              { id: "i2", storage_path: PATH_B },
              { id: "i3", storage_path: "../../etc/passwd" },
            ],
            error: null,
          };
        if (table === "documents") return { data: [{ storage_path: PATH_B }], error: null };
        return { data: null, error: { message: "unexpected" } };
      },
    });
    const r = await purgeUploadIntentsJob(ctx(db));
    expect(db.removed).toEqual([[PATH_A]]);
    expect(r).toEqual({ intents: 3, objects: 1, batches: 1 });
    const del = db.queries.find((q) => q.ops.some((o) => o.op === "delete"));
    expect(del?.ops.find((o) => o.op === "in")?.args).toEqual(["id", ["i1", "i2", "i3"]]);
  });

  it("stops when nothing is expired", async () => {
    const db = mockDb({ from: () => ({ data: [], error: null }) });
    expect(await purgeUploadIntentsJob(ctx(db))).toEqual({ intents: 0, objects: 0, batches: 1 });
    expect(db.removed).toEqual([]);
  });
});

describe("purgeOrphanObjectsJob", () => {
  it("removes only app-shaped paths through the Storage API", async () => {
    const db = mockDb({
      rpc: {
        ops_orphan_storage_objects: () => ({
          data: [{ name: PATH_A }, { name: "someone-else/thing.bin" }],
          error: null,
        }),
      },
    });
    const r = await purgeOrphanObjectsJob(ctx(db));
    expect(db.removed).toEqual([[PATH_A]]);
    expect(r).toEqual({ removed: 1, skipped: 1, batches: 1 });
    expect(db.rpcCalls[0].args).toEqual({ p_min_age_hours: 24, p_limit: OPS_LIMITS.orphanBatch });
  });

  it("does not spin when Storage removes nothing", async () => {
    const full = Array.from({ length: OPS_LIMITS.orphanBatch }, () => ({ name: PATH_A }));
    const db = mockDb({
      rpc: { ops_orphan_storage_objects: () => ({ data: full, error: null }) },
      remove: () => ({ data: [], error: null }),
    });
    const r = await purgeOrphanObjectsJob(ctx(db));
    expect(r.batches).toBe(1);
  });

  it("fails on a Storage error", async () => {
    const db = mockDb({
      rpc: { ops_orphan_storage_objects: () => ({ data: [{ name: PATH_A }], error: null }) },
      remove: () => ({ data: null, error: { message: "storage down" } }),
    });
    await expect(purgeOrphanObjectsJob(ctx(db))).rejects.toThrow("storage remove: storage down");
  });
});

describe("pruneAiRequestLogJob", () => {
  it("prunes with the configured window", async () => {
    const db = mockDb({ rpc: { ops_prune_ai_request_log: () => ({ data: 7, error: null }) } });
    expect(await pruneAiRequestLogJob(ctx(db))).toEqual({ deleted: 7, batches: 1 });
    expect(db.rpcCalls[0].args).toEqual({ p_keep_hours: 24, p_limit: OPS_LIMITS.aiLogBatch });
  });
});

describe("SCHEDULES", () => {
  it("daily runs every maintenance job; hourly only the HOS refresh", () => {
    expect(SCHEDULES.daily.jobs.map(([n]) => n)).toEqual([
      "hos_refresh",
      "document_expiry_alerts",
      "prune_hos_snapshots",
      "purge_upload_intents",
      "purge_orphan_objects",
      "prune_ai_request_log",
    ]);
    expect(SCHEDULES.hourly.jobs.map(([n]) => n)).toEqual(["hos_refresh"]);
  });

  it("hourly refreshes snapshots older than 20 min (the dashboard counts ones <= 30 min old)", async () => {
    const db = mockDb({ rpc: { ops_hos_recheck_candidates: () => ({ data: [], error: null }) } });
    ensureFresh.mockResolvedValueOnce({ stale: 0, computed: 0, failed: [] });
    await SCHEDULES.hourly.jobs[0]![1](ctx(db));
    expect(ensureFresh.mock.calls[0][1]).toMatchObject({ maxAgeMinutes: 20, limit: 300 });
  });
});
