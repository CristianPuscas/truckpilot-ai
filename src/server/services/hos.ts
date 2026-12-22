import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

import * as core from "./hos-core";

/**
 * HOS service (ARCHITECTURE_PLAN §7 PHASE 3). Uses the SERVICE-ROLE client:
 * every caller must authorize the user first (authorizeAction / requireStaff).
 * The logic lives in ./hos-core (client-injected, unit-tested with a mocked
 * Supabase client).
 *
 * Called after every duty-event insert, ELD import commit and correction
 * approval (src/server/actions/{duty-events,corrections}.ts), and from the
 * dashboard read path (ensureFreshSnapshots).
 */

export type {
  ComputeOutcome,
  CorrectionDryRun,
  EnsureFreshOutcome,
  HosInputBundle,
  HosSummary,
} from "./hos-core";

/** Effective events (shared input window, see ./hos-window.ts, + the last event before), settings and driver tz. */
export async function getHosInput(driverId: string, nowMs: number = Date.now()) {
  return core.loadHosInput(createAdminClient(), driverId, nowMs);
}

/** computeHos → snapshot (deduped) → engine violations reconcile → notifications. */
export async function computeForDriver(
  driverId: string,
  opts: { nowMs?: number; notify?: boolean } = {},
): Promise<core.ComputeOutcome | null> {
  return core.computeForDriver(createAdminClient(), driverId, {
    nowMs: opts.nowMs ?? Date.now(),
    notify: opts.notify,
  });
}

/**
 * Recomputes after a write. Never throws: the write already succeeded, so a
 * failed recalculation is logged and picked up by the next ensureFreshSnapshots.
 */
export async function recomputeAfterWrite(driverIds: readonly string[]): Promise<{
  computed: core.ComputeOutcome[];
  failed: string[];
}> {
  const computed: core.ComputeOutcome[] = [];
  const failed: string[] = [];
  const nowMs = Date.now();
  for (const id of new Set(driverIds)) {
    try {
      const r = await computeForDriver(id, { nowMs });
      if (r) computed.push(r);
    } catch (err) {
      failed.push(id);
      console.error(`[hos] recompute failed for driver ${id}`, err);
    }
  }
  return { computed, failed };
}

/**
 * Brings snapshots up to date for active drivers with recent events (or the
 * given drivers): missing, older than `maxAgeMinutes`, or older than any input
 * change. Bounded and never throws (logs instead).
 */
export async function ensureFreshSnapshots(
  opts: { driverIds?: string[]; maxAgeMinutes?: number; limit?: number } = {},
): Promise<core.EnsureFreshOutcome> {
  try {
    const outcome = await core.ensureFreshSnapshots(createAdminClient(), {
      driverIds: opts.driverIds,
      maxAgeMinutes: opts.maxAgeMinutes ?? 15,
      limit: opts.limit ?? 100,
      nowMs: Date.now(),
    });
    if (outcome.failed.length) console.error("[hos] ensureFreshSnapshots failures", outcome.failed);
    return outcome;
  } catch (err) {
    console.error("[hos] ensureFreshSnapshots failed", err);
    return { stale: 0, computed: 0, failed: [{ driverId: "*", error: String(err) }] };
  }
}

/** Engine result before vs after a proposed correction (nothing is written). */
export async function dryRunCorrection(correction: core.CorrectionLike, nowMs: number = Date.now()) {
  return core.dryRunCorrection(createAdminClient(), correction, nowMs);
}
