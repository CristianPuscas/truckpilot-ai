import { describe, expect, it } from "vitest";

import { HOS_RULESET_VERSION } from "@/domain/hos";

import {
  applyCorrectionToRows,
  computeForDriver,
  dryRunCorrection,
  ensureFreshSnapshots,
  loadHosInput,
  resolveTimezone,
  type CorrectionLike,
  type EffectiveEventRow,
  type HosDb,
} from "../hos-core";
import { createFakeDb, type FakeDb } from "./fake-supabase";

/**
 * Integration test of the HOS service with a mocked Supabase client: the
 * effective view feeds the engine, snapshots / engine violations / notifications
 * are written, and a correction (applied to the effective view) changes the
 * result (ARCHITECTURE_PLAN §5.5 item 46).
 */

const H = 3_600_000;
const NOW = Date.parse("2026-12-21T20:00:00Z");
const DRIVER = "d0000000-0000-4000-8000-000000000001";
const ADMIN = "a0000000-0000-4000-8000-000000000001";
const DISPATCHER = "a0000000-0000-4000-8000-000000000002";
const SAFETY = "a0000000-0000-4000-8000-000000000003";
const OTHER_DISPATCHER = "a0000000-0000-4000-8000-000000000004";
const INACTIVE_ADMIN = "a0000000-0000-4000-8000-000000000005";

const iso = (ms: number) => new Date(ms).toISOString();

function ev(id: string, status: EffectiveEventRow["status"], at: number): EffectiveEventRow {
  return {
    id,
    driver_id: DRIVER,
    status,
    started_at: iso(at),
    special_category: "none",
    adverse_driving: false,
    origin: "manual",
    location_text: null,
    notes: null,
  };
}

/** 10 days off, then ON 30 min and 12 h of driving with no break, off since 1.5 h ago. */
function baseEvents(): EffectiveEventRow[] {
  return [
    ev("e0000000-0000-4000-8000-000000000001", "off_duty", NOW - 10 * 24 * H),
    ev("e0000000-0000-4000-8000-000000000002", "on_duty_not_driving", NOW - 14 * H),
    ev("e0000000-0000-4000-8000-000000000003", "driving", NOW - 13.5 * H),
    ev("e0000000-0000-4000-8000-000000000004", "off_duty", NOW - 1.5 * H),
  ];
}

function setup(events = baseEvents()): FakeDb {
  const db = createFakeDb({
    drivers: [
      {
        id: DRIVER,
        full_name: "Test Driver",
        driver_code: "QA-HOS-1",
        timezone: "America/Chicago",
        dispatcher_id: DISPATCHER,
        employment_status: "active",
      },
    ],
    company_settings: [
      {
        id: 1,
        hos_cycle_rule: "us_70_8",
        hos_day_start_time: "00:00:00",
        hos_split_sleeper_enabled: true,
        hos_restart_34_enabled: true,
        hos_adverse_driving_enabled: false,
        hos_short_haul_enabled: false,
        hos_big_day_16h_enabled: false,
        hos_warn_drive_min: 60,
        hos_warn_shift_min: 60,
        hos_warn_break_min: 30,
        hos_warn_cycle_min: 120,
      },
    ],
    v_duty_events_effective: events,
    hos_calculations: [],
    violations: [
      // A manual violation must never be touched by the engine reconcile.
      {
        id: "70000000-0000-4000-8000-000000000001",
        driver_id: DRIVER,
        rule: "hos_11_hour_driving",
        source: "manual",
        status: "open",
        severity: "low",
        occurred_at: iso(NOW - 2 * 24 * H),
        ended_at: null,
        over_by_min: null,
        details: {},
      },
    ],
    profiles: [
      { id: ADMIN, role: "admin", is_active: true },
      { id: DISPATCHER, role: "dispatcher", is_active: true },
      { id: SAFETY, role: "safety", is_active: true },
      { id: OTHER_DISPATCHER, role: "dispatcher", is_active: true },
      { id: INACTIVE_ADMIN, role: "admin", is_active: false },
    ],
  });
  db.rpcHandlers.hos_insert_notifications = (args) => (args.p_rows as unknown[]).length;
  db.rpcHandlers.hos_stale_drivers = () => [{ driver_id: DRIVER, last_computed_at: null }];
  return db;
}

const client = (db: FakeDb) => db.client as HosDb;
const engineViolations = (db: FakeDb) => db.tables.violations!.filter((v) => v.source === "hos_engine");

describe("loadHosInput", () => {
  it("loads the effective window plus the last event before it, settings and the driver timezone", async () => {
    const db = setup();
    const bundle = await loadHosInput(client(db), DRIVER, NOW);
    expect(bundle).not.toBeNull();
    // All events are inside the 17-day window (70/8: 8 reporting + 8 cycle + 1 day): nothing cut off.
    expect(bundle!.input.events.map((e) => e.id)).toEqual(baseEvents().map((e) => e.id));
    expect(bundle!.coverageStartMs).toBeNull();
    expect(bundle!.logChangedAtMs).toBeNull();
    expect(bundle!.input.timezone).toBe("America/Chicago");
    expect(bundle!.input.config.cycle).toBe("us_70_8");
    expect(bundle!.input.config.dayStartLocalTime).toBe("00:00");
    expect(bundle!.input.now).toBe(NOW);
  });

  it("returns null for an unknown driver", async () => {
    expect(await loadHosInput(client(setup()), "d0000000-0000-4000-8000-0000000000ff", NOW)).toBeNull();
  });
});

describe("resolveTimezone", () => {
  it("uses the driver's timezone, else the home terminal's (same rule as the HOS pages)", () => {
    expect(resolveTimezone("America/Denver", "America/Chicago")).toBe("America/Denver");
    expect(resolveTimezone("Not/AZone", "America/New_York")).toBe("America/New_York");
    expect(resolveTimezone(null, null)).toBe("America/Chicago");
  });
});

describe("computeForDriver", () => {
  it("writes a snapshot, records engine violations and notifies admin, safety and the driver's dispatcher", async () => {
    const db = setup();
    const out = await computeForDriver(client(db), DRIVER, { nowMs: NOW });
    expect(out?.written).toBe(true);

    const snaps = db.tables.hos_calculations!;
    expect(snaps).toHaveLength(1);
    expect(snaps[0]).toMatchObject({
      driver_id: DRIVER,
      ruleset_version: HOS_RULESET_VERSION,
      input_hash: out!.result.inputHash,
      as_of: iso(NOW),
      alert_level: "violation",
      current_status: "off_duty",
      violation_count: out!.result.violations.length,
    });
    expect(snaps[0]!.drive_remaining_min).toBe(out!.result.clocks.driveRemainingMin);

    const drive11 = engineViolations(db).find((v) => v.rule === "hos_11_hour_driving");
    expect(drive11).toMatchObject({
      status: "open",
      over_by_min: 60,
      occurred_at: iso(NOW - 2.5 * H),
      hos_ruleset_version: HOS_RULESET_VERSION,
      hos_calculation_id: snaps[0]!.id,
    });
    expect(drive11!.related_event_ids).toContain("e0000000-0000-4000-8000-000000000003");
    expect(engineViolations(db).some((v) => v.rule === "hos_30_min_break")).toBe(true);

    const call = db.rpcCalls.find((c) => c.name === "hos_insert_notifications");
    const rows = call!.args.p_rows as { recipient_id: string; type: string; dedupe_key: string }[];
    expect(new Set(rows.map((r) => r.recipient_id))).toEqual(new Set([ADMIN, SAFETY, DISPATCHER]));
    const drive11Rows = rows.filter((r) => r.dedupe_key === `hos_violation:${DRIVER}:hos_11_hour_driving:${NOW - 2.5 * H}`);
    expect(drive11Rows).toHaveLength(3);
    expect(rows.every((r) => r.type === "hos_violation" || r.type === "hos_warning")).toBe(true);

    // The manual violation is untouched.
    expect(db.tables.violations!.find((v) => v.source === "manual")).toMatchObject({ status: "open", details: {} });
  });

  it("reuses an identical recent snapshot (same input hash and ruleset)", async () => {
    const db = setup();
    await computeForDriver(client(db), DRIVER, { nowMs: NOW });
    const again = await computeForDriver(client(db), DRIVER, { nowMs: NOW + 10_000 });
    expect(again?.written).toBe(false);
    expect(db.tables.hos_calculations).toHaveLength(1);
  });

  it("is idempotent for violations and notifications keys across runs", async () => {
    const db = setup();
    await computeForDriver(client(db), DRIVER, { nowMs: NOW });
    const before = engineViolations(db).length;
    await computeForDriver(client(db), DRIVER, { nowMs: NOW + 5 * 60_000 });
    expect(engineViolations(db).length).toBe(before);
    const calls = db.rpcCalls.filter((c) => c.name === "hos_insert_notifications");
    const keysOf = (i: number) => (calls[i]?.args.p_rows as { dedupe_key: string }[] | undefined ?? []).map((r) => r.dedupe_key);
    // The second run inserts no new violation rows, so it produces no new violation notifications;
    // warning keys (if any) are identical to the first run's and dedupe in the DB.
    expect(keysOf(1).filter((k) => k.startsWith("hos_violation:"))).toEqual([]);
    expect(keysOf(1).every((k) => keysOf(0).includes(k))).toBe(true);
  });

  it("after an approved correction the effective view changes the engine result; vanished violations are closed as resolved, never deleted", async () => {
    const db = setup();
    await computeForDriver(client(db), DRIVER, { nowMs: NOW });
    const drive11 = engineViolations(db).find((v) => v.rule === "hos_11_hour_driving")!;

    // Correction: the driving started 1.5 h later (edit of e…03) → 10.5 h of driving.
    const correction: CorrectionLike = {
      id: "c0000000-0000-4000-8000-000000000001",
      kind: "edit",
      driver_id: DRIVER,
      target_event_id: "e0000000-0000-4000-8000-000000000003",
      proposed_status: "driving",
      proposed_started_at: iso(NOW - 12 * H),
      proposed_special_category: "none",
      proposed_adverse_driving: false,
    };
    db.tables.v_duty_events_effective = applyCorrectionToRows(baseEvents(), correction);

    const out = await computeForDriver(client(db), DRIVER, { nowMs: NOW + 60_000 });
    expect(out!.result.violations.some((v) => v.dbRule === "hos_11_hour_driving")).toBe(false);
    expect(out!.violations.superseded).toBeGreaterThanOrEqual(1);
    const flagged = db.tables.violations!.find((v) => v.id === drive11.id)!;
    expect(flagged.status).toBe("resolved");
    expect(flagged.resolution_note).toMatch(/no longer detects/);
    expect(flagged.details).toMatchObject({ superseded_by_recalc: true, resolution: "superseded_by_recalc" });
    expect(db.tables.hos_calculations).toHaveLength(2);

    // Safety is told the violation is no longer detected (admins + safety only).
    const last = db.rpcCalls.filter((c) => c.name === "hos_insert_notifications").at(-1)!;
    const cleared = (last.args.p_rows as { recipient_id: string; dedupe_key: string }[]).filter(
      (r) => r.dedupe_key === `hos_violation_cleared:${drive11.id}`,
    );
    expect(new Set(cleared.map((r) => r.recipient_id))).toEqual(new Set([ADMIN, SAFETY]));
  });

  it("does not reopen or modify violations Safety already reviewed", async () => {
    const db = setup();
    await computeForDriver(client(db), DRIVER, { nowMs: NOW });
    const drive11 = engineViolations(db).find((v) => v.rule === "hos_11_hour_driving")!;
    drive11.status = "dismissed";
    drive11.details = { note: "reviewed" };
    db.tables.v_duty_events_effective = baseEvents().filter((e) => e.status !== "driving");
    await computeForDriver(client(db), DRIVER, { nowMs: NOW + 2 * 60_000 });
    expect(db.tables.violations!.find((v) => v.id === drive11.id)).toMatchObject({
      status: "dismissed",
      details: { note: "reviewed" },
    });
  });

  it("returns null for an unknown driver", async () => {
    expect(await computeForDriver(client(setup()), "d0000000-0000-4000-8000-0000000000ff", { nowMs: NOW })).toBeNull();
  });
});

describe("ensureFreshSnapshots", () => {
  it("recomputes the drivers reported stale by hos_stale_drivers", async () => {
    const db = setup();
    const out = await ensureFreshSnapshots(client(db), { maxAgeMinutes: 15, nowMs: NOW });
    expect(out).toEqual({ stale: 1, computed: 1, failed: [] });
    expect(db.rpcCalls[0]).toMatchObject({ name: "hos_stale_drivers", args: { p_max_age_minutes: 15 } });
    expect(db.tables.hos_calculations).toHaveLength(1);
  });

  it("reports per-driver failures without throwing", async () => {
    const db = setup();
    db.rpcHandlers.hos_stale_drivers = () => [{ driver_id: DRIVER }, { driver_id: "d0000000-0000-4000-8000-0000000000ff" }];
    db.rpcHandlers.hos_insert_notifications = () => {
      throw new Error("boom");
    };
    const out = await ensureFreshSnapshots(client(db), { maxAgeMinutes: 15, nowMs: NOW });
    expect(out.stale).toBe(2);
    expect(out.failed.map((f) => f.driverId)).toEqual([DRIVER]);
  });
});

describe("corrections: applyCorrectionToRows / dryRunCorrection", () => {
  const base: Omit<CorrectionLike, "kind"> = {
    id: "c0000000-0000-4000-8000-000000000009",
    driver_id: DRIVER,
    target_event_id: null,
    proposed_status: null,
    proposed_started_at: null,
    proposed_special_category: null,
    proposed_adverse_driving: null,
  };

  it("void removes the target, insert adds a row, edit replaces the target", () => {
    const rows = baseEvents();
    const voided = applyCorrectionToRows(rows, { ...base, kind: "void", target_event_id: rows[3]!.id });
    expect(voided.map((r) => r.id)).toEqual(rows.slice(0, 3).map((r) => r.id));

    const inserted = applyCorrectionToRows(rows, {
      ...base,
      kind: "insert",
      proposed_status: "off_duty",
      proposed_started_at: iso(NOW - 6 * H),
    });
    expect(inserted).toHaveLength(5);
    expect(inserted[3]!.id).toBe(`proposed:${base.id}`);

    const edited = applyCorrectionToRows(rows, {
      ...base,
      kind: "edit",
      target_event_id: rows[2]!.id,
      proposed_status: "driving",
      proposed_started_at: iso(NOW - 12 * H),
      proposed_adverse_driving: true,
    });
    expect(edited.map((r) => r.id)).not.toContain(rows[2]!.id);
    expect(edited.find((r) => r.id.startsWith("proposed:"))).toMatchObject({ adverse_driving: true, origin: "correction" });
  });

  it("dry run shows the engine result before vs after without writing anything", async () => {
    const db = setup();
    const dry = await dryRunCorrection(
      client(db),
      { ...base, kind: "insert", proposed_status: "off_duty", proposed_started_at: iso(NOW - 6 * H) },
      NOW,
    );
    // An inserted 30-min-plus OFF period 6 h ago splits the driving: break satisfied, 11 h no longer exceeded.
    expect(dry!.before.violations.some((v) => v.dbRule === "hos_11_hour_driving")).toBe(true);
    expect(dry!.after.violations.some((v) => v.dbRule === "hos_11_hour_driving")).toBe(false);
    expect(dry!.withinWindow).toBe(true);
    expect(dry!.timeline.proposed).toHaveLength(5);
    expect(dry!.timeline.original).toHaveLength(4);
    expect(dry!.timeline.days.length).toBeGreaterThanOrEqual(8);
    expect(dry!.timeline.focusDate).toBe("2026-12-21");
    expect(db.tables.hos_calculations).toHaveLength(0);
    expect(engineViolations(db)).toHaveLength(0);
    expect(db.rpcCalls).toHaveLength(0);
  });
});
