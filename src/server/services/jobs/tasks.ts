/**
 * Scheduled maintenance jobs (ARCHITECTURE_PLAN §7 PHASE 7 "Operations").
 *
 * Client-injected (service-role client in production, a mock in tests). Every job is
 * idempotent and bounded (batch sizes + the run's time budget), throws on failure
 * (the runner isolates it) and returns counts only — no personal data.
 */
import { STORAGE_PATH_REGEX } from "@/lib/validation/documents";

import * as hos from "../hos-core";

export type OpsDb = hos.HosDb;

export type JobContext = {
  db: OpsDb;
  nowMs: number;
  /** Epoch ms after which loops stop starting new batches. */
  deadlineMs: number;
  /** Clock (injectable for tests). */
  now: () => number;
};

export type JobResult = Record<string, number | string | boolean | null | Record<string, number>>;
export type Job = (ctx: JobContext) => Promise<JobResult>;

export const DOCUMENTS_BUCKET = "documents";

/** Retention / batch settings (documented in docs/RUNBOOK.md §Cron). */
export const OPS_LIMITS = Object.freeze({
  /** Snapshots: keep everything newer than this (days) + each driver's latest. */
  snapshotKeepDays: 30,
  /** Warning / out-of-hours / violation snapshots (report_hos_usage evidence). */
  snapshotKeepAlertDays: 400,
  snapshotBatch: 5000,
  snapshotMaxBatches: 40,
  intentBatch: 100,
  intentMaxBatches: 10,
  orphanBatch: 100,
  orphanMaxBatches: 10,
  orphanMinAgeHours: 24,
  aiLogKeepHours: 24,
  aiLogBatch: 10000,
  aiLogMaxBatches: 10,
  hosRecheckLimit: 200,
});

function fail(what: string, error: { message: string; code?: string } | null | undefined): never {
  throw new Error(`${what}: ${error?.code ? `${error.code} ` : ""}${error?.message ?? "unknown error"}`);
}

const hasTime = (ctx: JobContext) => ctx.now() < ctx.deadlineMs;

// ---------------------------------------------------------------------------
// HOS: re-check held violations + refresh stale snapshots
// ---------------------------------------------------------------------------

/**
 * 1. Drivers whose latest snapshot still has engine violations are recomputed once
 *    their snapshot is older than the log-settle time: held violations (provisional,
 *    log recently changed, log possibly incomplete) are recorded or dropped here
 *    instead of waiting for someone to open the dashboard.
 * 2. Stale snapshots (missing, older than `maxAgeMinutes`, or older than an input
 *    change) for active drivers with events in the last 9 days, oldest first.
 */
export function hosRefreshJob(opts: { maxAgeMinutes: number; limit: number }): Job {
  return async (ctx) => {
    const { data: candidates, error } = await ctx.db.rpc("ops_hos_recheck_candidates", {
      p_limit: OPS_LIMITS.hosRecheckLimit,
    });
    if (error) fail("ops_hos_recheck_candidates", error);
    const recheckIds = (candidates ?? []).map((c) => c.driver_id);

    let recheck: hos.EnsureFreshOutcome = { stale: 0, computed: 0, failed: [] };
    if (recheckIds.length) {
      recheck = await hos.ensureFreshSnapshots(ctx.db, {
        driverIds: recheckIds,
        maxAgeMinutes: hos.HOS_LOG_SETTLE_MIN,
        limit: OPS_LIMITS.hosRecheckLimit,
        nowMs: ctx.now(),
      });
    }

    let sweep: hos.EnsureFreshOutcome = { stale: 0, computed: 0, failed: [] };
    if (hasTime(ctx)) {
      sweep = await hos.ensureFreshSnapshots(ctx.db, {
        maxAgeMinutes: opts.maxAgeMinutes,
        limit: opts.limit,
        nowMs: ctx.now(),
      });
    }

    const failed = recheck.failed.length + sweep.failed.length;
    const computed = recheck.computed + sweep.computed;
    if (failed > 0 && computed === 0) {
      throw new Error(`HOS refresh failed for all ${failed} driver(s): ${(recheck.failed[0] ?? sweep.failed[0])?.error ?? ""}`);
    }
    return {
      recheckCandidates: recheckIds.length,
      recheckComputed: recheck.computed,
      stale: sweep.stale,
      computed: sweep.computed,
      failedDrivers: failed,
    };
  };
}

// ---------------------------------------------------------------------------
// Document / CDL / medical-card expiry notifications
// ---------------------------------------------------------------------------

/**
 * sync_document_expiry_alerts reads v_compliance_expirations (documents, CDL and
 * medical-card dates, thresholds from company settings) and fans out deduped
 * notifications to active admin + safety users. Service-role calls are not
 * throttled (interval 0); dedupe keys make re-runs harmless.
 */
export const documentExpiryAlertsJob: Job = async (ctx) => {
  const { data, error } = await ctx.db.rpc("sync_document_expiry_alerts", { p_min_interval_minutes: 0 });
  if (error) fail("sync_document_expiry_alerts", error);
  const r = (data ?? {}) as { ran?: boolean; items?: number; created?: number };
  return { ran: Boolean(r.ran), items: Number(r.items ?? 0), created: Number(r.created ?? 0) };
};

// ---------------------------------------------------------------------------
// hos_calculations pruning
// ---------------------------------------------------------------------------

export const pruneHosSnapshotsJob: Job = async (ctx) => {
  let deleted = 0;
  let batches = 0;
  while (batches < OPS_LIMITS.snapshotMaxBatches && hasTime(ctx)) {
    const { data, error } = await ctx.db.rpc("ops_prune_hos_snapshots", {
      p_keep_days: OPS_LIMITS.snapshotKeepDays,
      p_keep_alert_days: OPS_LIMITS.snapshotKeepAlertDays,
      p_limit: OPS_LIMITS.snapshotBatch,
    });
    if (error) fail("ops_prune_hos_snapshots", error);
    batches += 1;
    const n = Number(data ?? 0);
    deleted += n;
    if (n < OPS_LIMITS.snapshotBatch) break;
  }
  return { deleted, batches, keepDays: OPS_LIMITS.snapshotKeepDays, keepAlertDays: OPS_LIMITS.snapshotKeepAlertDays };
};

// ---------------------------------------------------------------------------
// Expired upload intents (+ their never-finalized objects)
// ---------------------------------------------------------------------------

export const purgeUploadIntentsJob: Job = async (ctx) => {
  let intents = 0;
  let objects = 0;
  let batches = 0;
  while (batches < OPS_LIMITS.intentMaxBatches && hasTime(ctx)) {
    const { data, error } = await ctx.db
      .from("document_upload_intents")
      .select("id, storage_path")
      .lt("expires_at", new Date(ctx.now()).toISOString())
      .order("expires_at", { ascending: true })
      .limit(OPS_LIMITS.intentBatch);
    if (error) fail("document_upload_intents", error);
    batches += 1;
    if (!data?.length) break;

    const paths = data.map((d) => d.storage_path).filter((p) => STORAGE_PATH_REGEX.test(p));
    if (paths.length) {
      // A documents row keeps its file: only never-finalized uploads are removed.
      const { data: kept, error: keptErr } = await ctx.db.from("documents").select("storage_path").in("storage_path", paths);
      if (keptErr) fail("documents", keptErr);
      const keep = new Set((kept ?? []).map((k) => k.storage_path));
      const orphans = paths.filter((p) => !keep.has(p));
      if (orphans.length) {
        // Removing a path that was never uploaded is a no-op for Storage.
        const { data: removed, error: rmErr } = await ctx.db.storage.from(DOCUMENTS_BUCKET).remove(orphans);
        if (rmErr) fail("storage remove", rmErr);
        objects += removed?.length ?? 0;
      }
    }
    const { error: delErr } = await ctx.db
      .from("document_upload_intents")
      .delete()
      .in(
        "id",
        data.map((d) => d.id),
      );
    if (delErr) fail("delete intents", delErr);
    intents += data.length;
    if (data.length < OPS_LIMITS.intentBatch) break;
  }
  return { intents, objects, batches };
};

// ---------------------------------------------------------------------------
// Orphan storage objects (no documents row, no live intent, older than 24 h)
// ---------------------------------------------------------------------------

export const purgeOrphanObjectsJob: Job = async (ctx) => {
  let removed = 0;
  let skipped = 0;
  let batches = 0;
  while (batches < OPS_LIMITS.orphanMaxBatches && hasTime(ctx)) {
    const { data, error } = await ctx.db.rpc("ops_orphan_storage_objects", {
      p_min_age_hours: OPS_LIMITS.orphanMinAgeHours,
      p_limit: OPS_LIMITS.orphanBatch,
    });
    if (error) fail("ops_orphan_storage_objects", error);
    batches += 1;
    const rows = data ?? [];
    if (!rows.length) break;
    // Only paths the app itself issues; anything else is left for a human to look at.
    const paths = rows.map((r) => r.name).filter((p) => STORAGE_PATH_REGEX.test(p));
    skipped += rows.length - paths.length;
    if (!paths.length) break;
    const { data: gone, error: rmErr } = await ctx.db.storage.from(DOCUMENTS_BUCKET).remove(paths);
    if (rmErr) fail("storage remove", rmErr);
    const n = gone?.length ?? 0;
    removed += n;
    // Nothing removed (e.g. objects already gone): stop instead of spinning on the same rows.
    if (n === 0 || rows.length < OPS_LIMITS.orphanBatch) break;
  }
  return { removed, skipped, batches };
};

// ---------------------------------------------------------------------------
// AI rate-limit log pruning
// ---------------------------------------------------------------------------

export const pruneAiRequestLogJob: Job = async (ctx) => {
  let deleted = 0;
  let batches = 0;
  while (batches < OPS_LIMITS.aiLogMaxBatches && hasTime(ctx)) {
    const { data, error } = await ctx.db.rpc("ops_prune_ai_request_log", {
      p_keep_hours: OPS_LIMITS.aiLogKeepHours,
      p_limit: OPS_LIMITS.aiLogBatch,
    });
    if (error) fail("ops_prune_ai_request_log", error);
    batches += 1;
    const n = Number(data ?? 0);
    deleted += n;
    if (n < OPS_LIMITS.aiLogBatch) break;
  }
  return { deleted, batches };
};

// ---------------------------------------------------------------------------
// Schedules
// ---------------------------------------------------------------------------

export type CronSchedule = "daily" | "hourly";

export const SCHEDULES: Record<CronSchedule, { minIntervalSeconds: number; jobs: readonly (readonly [string, Job])[] }> = {
  daily: {
    // A retried / duplicated delivery within 10 minutes does nothing.
    minIntervalSeconds: 600,
    jobs: [
      ["hos_refresh", hosRefreshJob({ maxAgeMinutes: 60, limit: 500 })],
      ["document_expiry_alerts", documentExpiryAlertsJob],
      ["prune_hos_snapshots", pruneHosSnapshotsJob],
      ["purge_upload_intents", purgeUploadIntentsJob],
      ["purge_orphan_objects", purgeOrphanObjectsJob],
      ["prune_ai_request_log", pruneAiRequestLogJob],
    ],
  },
  hourly: {
    minIntervalSeconds: 300,
    jobs: [["hos_refresh", hosRefreshJob({ maxAgeMinutes: 45, limit: 300 })]],
  },
};
