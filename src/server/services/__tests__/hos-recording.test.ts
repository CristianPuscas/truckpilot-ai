import { describe, expect, it } from "vitest";

import { computeHos, dutyEventsFromRows, type DutyEventRow, type HosResult, type HosViolation } from "@/domain/hos";

import {
  computeForDriver,
  ensureFreshSnapshots,
  formatHm,
  HOS_LOG_SETTLE_MIN,
  loadHosInput,
  materialChange,
  type EffectiveEventRow,
  type HosDb,
} from "../hos-core";
import { hosInputWindowStart } from "../hos-window";
import { createFakeDb, type FakeDb } from "./fake-supabase";

/**
 * Recording rule (docs/HOS_ENGINE.md §7): input window / history coverage (item 1),
 * event-by-event entry and live violations (item 2), auto-resolution of superseded
 * violations (item 3) and update throttling of ongoing violations (item 8).
 */

const M = 60_000;
const H = 60 * M;
const D = 24 * H;
const TZ = "America/Chicago";
const DRIVER = "d0000000-0000-4000-8000-000000000001";
const ADMIN = "a0000000-0000-4000-8000-000000000001";
const DISPATCHER = "a0000000-0000-4000-8000-000000000002";
const SAFETY = "a0000000-0000-4000-8000-000000000003";
/** 14:00 in Chicago. */
const NOW = Date.parse("2026-12-21T20:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();

type Status = NonNullable<EffectiveEventRow["status"]>;
type Ev = { id: string; status: Status; at: number; createdAt: number };

let seq = 0;
function ev(status: Status, at: number, createdAt: number = at): Ev {
  seq += 1;
  return { id: `e0000000-0000-4000-8000-${String(seq).padStart(12, "0")}`, status, at, createdAt };
}

function effectiveRow(e: Ev): EffectiveEventRow {
  return {
    id: e.id,
    driver_id: DRIVER,
    status: e.status,
    started_at: iso(e.at),
    special_category: "none",
    adverse_driving: false,
    origin: "manual",
    location_text: null,
    notes: null,
  };
}

function setup(events: Ev[], cycle: "us_70_8" | "us_60_7" = "us_70_8"): FakeDb {
  const db = createFakeDb({
    drivers: [
      { id: DRIVER, full_name: "Rec Driver", driver_code: "QA-REC-1", timezone: TZ, dispatcher_id: DISPATCHER, employment_status: "active" },
    ],
    company_settings: [
      {
        id: 1,
        hos_cycle_rule: cycle,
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
    v_duty_events_effective: [],
    duty_status_events: [],
    hos_calculations: [],
    violations: [],
    profiles: [
      { id: ADMIN, role: "admin", is_active: true },
      { id: DISPATCHER, role: "dispatcher", is_active: true },
      { id: SAFETY, role: "safety", is_active: true },
    ],
  });
  for (const e of events) add(db, e);
  db.rpcHandlers.hos_insert_notifications = (args) => (args.p_rows as unknown[]).length;
  db.rpcHandlers.hos_stale_drivers = () => [{ driver_id: DRIVER, last_computed_at: null }];
  return db;
}

function add(db: FakeDb, e: Ev) {
  db.tables.v_duty_events_effective!.push(effectiveRow(e));
  db.tables.duty_status_events!.push({ id: e.id, driver_id: DRIVER, origin: "manual", created_at: iso(e.createdAt) });
}

const client = (db: FakeDb) => db.client as HosDb;
const engineRows = (db: FakeDb) => db.tables.violations!;
const openRows = (db: FakeDb) => engineRows(db).filter((v) => v.status === "open" || v.status === "under_review");
type NotificationArg = { type: string; dedupe_key: string; recipient_id: string; body: string };
const notifications = (db: FakeDb): NotificationArg[] =>
  db.rpcCalls.filter((c) => c.name === "hos_insert_notifications").flatMap((c) => c.args.p_rows as NotificationArg[]);
const violationNotifications = (db: FakeDb) => notifications(db).filter((n) => n.type === "hos_violation");

/** Full-history engine run (the "truth"), straight from every effective row. */
function fullHistory(db: FakeDb, now: number): HosResult {
  const rows = (db.tables.v_duty_events_effective as EffectiveEventRow[]).filter((r) => Date.parse(r.started_at) <= now);
  return computeHos({
    events: dutyEventsFromRows(rows as DutyEventRow[]),
    now,
    timezone: TZ,
    config: {
      cycle: "us_70_8",
      dayStartLocalTime: "00:00",
      splitSleeperEnabled: true,
      restart34Enabled: true,
      adverseDrivingEnabled: false,
      shortHaulEnabled: false,
      bigDay16hEnabled: false,
      warnThresholdsMin: { drive: 60, shift: 60, break: 30, cycle: 120 },
    },
  });
}

// ---------------------------------------------------------------------------
// Item 1 — input window and history coverage
// ---------------------------------------------------------------------------

/** Like the DEMO-007 seed: background std days (weekends off), 2 std days, then 7 × 13 h days. */
function outOfCycleLog(n: number): Ev[] {
  const out: Ev[] = [ev("off_duty", n - 40 * D, n - 40 * D)];
  const std = (s: number) => {
    out.push(ev("on_duty_not_driving", s), ev("driving", s + 30 * M), ev("off_duty", s + 5 * H), ev("driving", s + 5.5 * H));
    out.push(ev("on_duty_not_driving", s + 9.5 * H), ev("off_duty", s + 10 * H));
  };
  const long = (s: number) => {
    out.push(ev("on_duty_not_driving", s), ev("driving", s + H), ev("off_duty", s + 6 * H), ev("driving", s + 6.5 * H));
    out.push(ev("on_duty_not_driving", s + 12 * H), ev("off_duty", s + 13 * H));
  };
  for (let k = 39; k >= 10; k -= 1) if (k % 7 !== 0 && k % 7 !== 1) std(n - k * D - 3 * H);
  std(n - 9 * D - 3 * H);
  std(n - 8 * D - 3 * H);
  for (let k = 7; k >= 1; k -= 1) long(n - k * D - 3 * H);
  return out;
}

describe("item 1 — the input window covers the cycle check of every reported violation", () => {
  it("loads reporting days + cycle days + 1 (17 days for 70/8, 16 for 60/7) plus the prior event", async () => {
    const events = outOfCycleLog(NOW);
    for (const [cycle, days] of [["us_70_8", 17], ["us_60_7", 16]] as const) {
      const db = setup(events, cycle);
      const bundle = (await loadHosInput(client(db), DRIVER, NOW))!;
      const start = NOW - days * D;
      expect(hosInputWindowStart(NOW, bundle.input.config)).toBe(start);
      const times = bundle.rows.map((r) => Date.parse(r.started_at));
      expect(times.filter((t) => t < start)).toHaveLength(1); // the prior event
      expect(times.slice(1).every((t) => t >= start)).toBe(true);
      expect(bundle.coverageStartMs).toBe(times[0]);
      expect(times[0]).toBe(Math.max(...events.map((e) => e.at).filter((t) => t < start)));
    }
  });

  it("CYCLE_70_8 matches the full-history engine and keeps one stable row as `now` advances", async () => {
    const n = NOW;
    const db = setup(outOfCycleLog(n));
    const truth = fullHistory(db, n + D).violations.filter((v) => v.rule === "CYCLE_70_8");
    expect(truth.length).toBeGreaterThan(0);

    // The old 9-day window (+ prior event) undercounts: a later start, a smaller over-by.
    const nine = (db.tables.v_duty_events_effective as EffectiveEventRow[]).filter((r) => Date.parse(r.started_at) <= n + D);
    const ws = n + D - 9 * D;
    const nineRows = [...nine.filter((r) => Date.parse(r.started_at) < ws).slice(-1), ...nine.filter((r) => Date.parse(r.started_at) >= ws)];
    const old = computeHos({ ...((await loadHosInput(client(db), DRIVER, n + D))!.input), events: dutyEventsFromRows(nineRows as DutyEventRow[]) });
    expect(old.violations.filter((v) => v.rule === "CYCLE_70_8").map((v) => v.startedAt)).not.toEqual(truth.map((v) => v.startedAt));

    for (const now of [n + D, n + D + 6 * H, n + 2 * D, n + 3 * D]) {
      const out = (await computeForDriver(client(db), DRIVER, { nowMs: now }))!;
      const expected = fullHistory(db, now).violations.filter((v) => v.rule === "CYCLE_70_8");
      const got = out.result.violations.filter((v) => v.rule === "CYCLE_70_8");
      expect(got.map((v) => [v.startedAt, v.overByMin])).toEqual(expected.map((v) => [v.startedAt, v.overByMin]));
      expect(got.map((v) => v.startedAt)).toEqual(truth.map((v) => v.startedAt).filter((s) => got.some((g) => g.startedAt === s)));
    }
    // One row per engine violation, never re-inserted with a drifting start.
    const cycleRows = engineRows(db).filter((v) => v.rule === "hos_70_8_cycle");
    expect(new Set(cycleRows.map((v) => v.occurred_at))).toEqual(new Set(truth.map((v) => v.startedAt)));
    expect(cycleRows.every((v) => v.status === "open")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Item 2 — event-by-event entry vs live violations
// ---------------------------------------------------------------------------

/** Yesterday (Dec 20, Chicago): a legal 11-hour driving day, off duty since. */
function legalYesterday(): Ev[] {
  const day = Date.parse("2026-12-20T06:00:00Z"); // 00:00 Chicago
  const t = (h: number) => day + h * H;
  const entered = NOW; // overwritten per insert below
  return [
    ev("on_duty_not_driving", t(6), entered),
    ev("driving", t(6.5), entered),
    ev("off_duty", t(11), entered),
    ev("driving", t(11.5), entered),
    ev("on_duty_not_driving", t(18), entered),
    ev("off_duty", t(18.5), entered),
  ];
}

const ORDERS: Record<string, (xs: Ev[]) => Ev[]> = {
  chronological: (xs) => xs,
  reverse: (xs) => [...xs].reverse(),
  shuffled: (xs) => [xs[3]!, xs[0]!, xs[5]!, xs[1]!, xs[4]!, xs[2]!],
};

describe("item 2 — a legal log entered event by event never records or notifies a violation", () => {
  for (const [name, order] of Object.entries(ORDERS)) {
    it(`back-fill in ${name} order`, async () => {
      const db = setup([ev("off_duty", NOW - 5 * D, NOW - 5 * D)]);
      let sawTransient = false;
      let t = NOW;
      for (const e of order(legalYesterday())) {
        t += 2 * M; // an operator saving one event every two minutes
        add(db, { ...e, createdAt: t });
        const out = (await computeForDriver(client(db), DRIVER, { nowMs: t }))!;
        if (out.result.violations.length) {
          sawTransient = true;
          expect(out.violations.held).toBe(out.result.violations.length);
        }
        expect(out.violations.inserted).toBe(0);
        expect(engineRows(db)).toHaveLength(0);
        expect(notifications(db)).toHaveLength(0);
      }
      // In-order and shuffled entry pass through logs that look like violations (reverse does not).
      expect(sawTransient).toBe(name !== "reverse");
      // Later re-evaluation (ensureFreshSnapshots) of the completed log: still nothing.
      const later = await ensureFreshSnapshots(client(db), { maxAgeMinutes: 15, nowMs: t + (HOS_LOG_SETTLE_MIN + 1) * M });
      expect(later.computed).toBe(1);
      expect(engineRows(db)).toHaveLength(0);
      expect(violationNotifications(db)).toHaveLength(0);
    });
  }

  it("records and notifies a genuine live violation (driving now past 11 h, log current)", async () => {
    const db = setup([
      ev("off_duty", NOW - 3 * D),
      ev("on_duty_not_driving", NOW - 12 * H),
      ev("driving", NOW - 11.5 * H), // recorded when it happened; still driving
    ]);
    const out = (await computeForDriver(client(db), DRIVER, { nowMs: NOW }))!;
    expect(out.violations.held).toBe(0);
    const rules = openRows(db).map((v) => v.rule).sort();
    expect(rules).toEqual(["hos_11_hour_driving", "hos_30_min_break"]);
    expect(openRows(db).every((v) => (v.details as { ongoing: boolean }).ongoing)).toBe(true);
    const sent = violationNotifications(db);
    expect(new Set(sent.map((n) => n.recipient_id))).toEqual(new Set([ADMIN, SAFETY, DISPATCHER]));
    expect(sent.find((n) => n.dedupe_key.includes("hos_11_hour_driving"))!.body).toMatch(/0:30 \(h:mm\)/);
  });

  it("holds a violation in a just-changed log and records it once the log has settled", async () => {
    const db = setup([ev("off_duty", NOW - 3 * D), ev("on_duty_not_driving", NOW - 12 * H)]);
    add(db, ev("driving", NOW - 11.5 * H, NOW - M)); // entered a minute ago
    const first = (await computeForDriver(client(db), DRIVER, { nowMs: NOW }))!;
    expect(first.result.violations.length).toBe(2);
    expect(first.violations.held).toBe(2);
    expect(engineRows(db)).toHaveLength(0);
    expect(notifications(db)).toHaveLength(0); // no hos_warning either while the log is in flux

    const settled = await ensureFreshSnapshots(client(db), { maxAgeMinutes: 15, nowMs: NOW + HOS_LOG_SETTLE_MIN * M });
    expect(settled.computed).toBe(1);
    expect(openRows(db)).toHaveLength(2);
    expect(violationNotifications(db).length).toBe(6);
  });

  it("flags an implausibly long open trailing segment and does not record what depends on it", async () => {
    const db = setup([ev("off_duty", NOW - 4 * D), ev("on_duty_not_driving", NOW - 30 * H), ev("driving", NOW - 29.5 * H)]);
    const out = (await computeForDriver(client(db), DRIVER, { nowMs: NOW }))!;
    expect(out.result.dataQuality.map((d) => d.code)).toContain("log_possibly_incomplete");
    expect(out.result.violations.length).toBeGreaterThan(0);
    expect(out.result.violations.every((v) => v.ongoing)).toBe(true);
    expect(out.violations.held).toBe(out.result.violations.length);
    expect(engineRows(db)).toHaveLength(0);
    expect(notifications(db)).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Items 3 and 8 — auto-resolution and update throttling
// ---------------------------------------------------------------------------

describe("item 3 — superseded violations are closed, and reopened if found again", () => {
  it("resolves with a reason when the engine no longer finds it, reopens when it does again", async () => {
    const off = ev("off_duty", NOW - 3 * D);
    const on = ev("on_duty_not_driving", NOW - 14 * H);
    const drive = ev("driving", NOW - 13.5 * H);
    const stop = ev("off_duty", NOW - 1.5 * H);
    const db = setup([off, on, drive, stop]);
    await computeForDriver(client(db), DRIVER, { nowMs: NOW });
    const drive11 = openRows(db).find((v) => v.rule === "hos_11_hour_driving")!;
    expect(drive11).toBeDefined();

    // A break inserted in the middle of the driving (entered now → applied once settled).
    const brk = ev("off_duty", NOW - 8 * H, NOW);
    const drive2 = ev("driving", NOW - 7 * H, NOW);
    add(db, brk);
    add(db, drive2);
    const unsettled = (await computeForDriver(client(db), DRIVER, { nowMs: NOW + 2 * M }))!;
    expect(unsettled.violations.superseded).toBe(0); // a half-entered log never closes rows
    const settled = (await computeForDriver(client(db), DRIVER, { nowMs: NOW + 20 * M }))!;
    expect(settled.violations.superseded).toBeGreaterThanOrEqual(1);
    const closed = engineRows(db).find((v) => v.id === drive11.id)!;
    expect(closed).toMatchObject({ status: "resolved", details: { resolution: "superseded_by_recalc", superseded_by_recalc: true } });
    expect(closed.resolution_note).toMatch(/Auto-resolved/);
    expect(openRows(db).some((v) => v.id === drive11.id)).toBe(false);
    const cleared = notifications(db).filter((n) => n.dedupe_key === `hos_violation_cleared:${drive11.id}`);
    expect(new Set(cleared.map((n) => n.recipient_id))).toEqual(new Set([ADMIN, SAFETY]));
    expect(cleared[0]!.body).toMatch(/started Dec \d+, \d+:\d{2} [AP]M CST/);

    // The break is voided again: the same violation comes back on the same row.
    db.tables.v_duty_events_effective = db.tables.v_duty_events_effective!.filter((r) => r.id !== brk.id && r.id !== drive2.id);
    // An approved void (origin 'correction') is a reviewed change: it applies at once.
    db.tables.duty_status_events!.push({ id: "void-1", driver_id: DRIVER, origin: "correction", created_at: iso(NOW + 49 * M) });
    const again = (await computeForDriver(client(db), DRIVER, { nowMs: NOW + 50 * M }))!;
    expect(again.violations.reopened).toBe(2); // DRIVE_11 and BREAK_30
    expect(engineRows(db).find((v) => v.id === drive11.id)).toMatchObject({ status: "open", resolution_note: null });
    expect(engineRows(db).filter((v) => v.rule === "hos_11_hour_driving")).toHaveLength(1);
  });
});

describe("item 8 — an ongoing violation is rewritten only on a material change", () => {
  it("skips sub-15-minute growth, writes ≥ 15 min growth and the final values once", async () => {
    const db = setup([ev("off_duty", NOW - 3 * D), ev("on_duty_not_driving", NOW - 12 * H), ev("driving", NOW - 11.5 * H)]);
    const first = (await computeForDriver(client(db), DRIVER, { nowMs: NOW }))!;
    expect(first.violations.inserted).toBe(2);
    const at = (m: number) => computeForDriver(client(db), DRIVER, { nowMs: NOW + m * M });
    expect((await at(5))!.violations.updated).toBe(0);
    expect((await at(10))!.violations.updated).toBe(0);
    expect((await at(16))!.violations.updated).toBe(2); // both grew by 16 min
    expect((await at(25))!.violations.updated).toBe(0);
    // The driver stops; once the log settles the rows get their final values, once.
    add(db, ev("off_duty", NOW + 26 * M, NOW + 26 * M));
    expect((await at(30))!.violations.updated).toBe(0); // log still settling
    const fin = (await at(45))!;
    expect(fin.violations.updated).toBe(2);
    const row = openRows(db).find((v) => v.rule === "hos_11_hour_driving")!;
    expect(row).toMatchObject({ over_by_min: 56, ended_at: iso(NOW + 26 * M) });
    expect((row.details as { ongoing: boolean }).ongoing).toBe(false);
    expect((await at(60))!.violations.updated).toBe(0);
  });

  it("materialChange: severity, ongoing flag, missing end and final drift are material", () => {
    const v: HosViolation = {
      rule: "DRIVE_11",
      dbRule: "hos_11_hour_driving",
      cfr: "x",
      severity: "medium",
      startedAt: iso(NOW),
      endedAt: iso(NOW + 30 * M),
      overByMin: 30,
      eventIds: [],
      ongoing: true,
      provisional: false,
    };
    const row = { ended_at: iso(NOW + 20 * M), over_by_min: 20, severity: "medium" as const, details: { ongoing: true, provisional: false } };
    expect(materialChange(row, { ...v })).toBe(false);
    expect(materialChange({ ...row, severity: "low" }, v)).toBe(true);
    expect(materialChange({ ...row, ended_at: null }, v)).toBe(true);
    expect(materialChange({ ...row, over_by_min: null }, v)).toBe(true);
    expect(materialChange(row, { ...v, ongoing: false })).toBe(true);
    expect(materialChange({ ...row, details: { ongoing: false, provisional: false } }, { ...v, ongoing: false, overByMin: 21, endedAt: iso(NOW + 21 * M) })).toBe(true);
    expect(materialChange({ ...row, details: { ongoing: false, provisional: false } }, { ...v, ongoing: false, overByMin: 20, endedAt: iso(NOW + 20 * M) })).toBe(false);
    expect(materialChange({ ...row, details: { ongoing: true, provisional: false, superseded_by_recalc: true } }, v)).toBe(true);
  });

  it("formatHm renders minutes as h:mm", () => {
    expect(formatHm(5335)).toBe("88:55");
    expect(formatHm(30)).toBe("0:30");
    expect(formatHm(-3)).toBe("0:00");
  });
});
