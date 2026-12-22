/**
 * The /hos board (getHosBoard) after the Phase 7 performance work: every row must still be
 * exactly `computeHosForWindow` on the driver's own effective-event window (the last event
 * before the window + every event in it), now loaded in one `hos_board_events` RPC per 500
 * drivers and reused only while a driver's engine input is unchanged.
 *
 * The oracle below recomputes each driver independently, the way the board worked before
 * (per-driver window + prior event, computeHosForWindow at the request time).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dutyEventsFromRows, hosConfigFromSettings, US_PROPERTY_LIMITS, type HosAlertLevel } from "@/domain/hos";
import { computeHosForWindow, hosInputWindowStart } from "@/server/services/hos-window";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/session", () => ({
  requireStaff: vi.fn(async () => ({ userId: "u-admin", role: "admin" })),
}));

// ---------------------------------------------------------------------------
// Fake database (PostgREST + the hos_board_events RPC semantics)
// ---------------------------------------------------------------------------
type RawEvent = {
  id: string;
  driver_id: string;
  status: "off_duty" | "sleeper_berth" | "driving" | "on_duty_not_driving";
  started_at: string;
  special_category: "none" | "personal_conveyance" | "yard_move";
  adverse_driving: boolean;
  origin: "manual" | "eld_import" | "correction";
};
type RawDriver = {
  id: string;
  full_name: string;
  driver_code: string;
  timezone: string | null;
  dispatcher_id: string | null;
  dispatcher_name: string | null;
  employment_status: string;
};

const db = { drivers: [] as RawDriver[], events: [] as RawEvent[] };
const calls = { rpc: [] as { fn: string; ids: number }[], tables: [] as string[] };

const byStartThenId = (a: RawEvent, b: RawEvent) =>
  Date.parse(a.started_at) - Date.parse(b.started_at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** SQL semantics of public.hos_board_events (migration 20261226000700). */
function hosBoardEvents(ids: string[], from: string) {
  const fromMs = Date.parse(from);
  return ids.map((driverId) => {
    const mine = db.events.filter((e) => e.driver_id === driverId).sort(byStartThenId);
    const before = mine.filter((e) => Date.parse(e.started_at) < fromMs);
    const prior = before.at(-1);
    const rows = [...(prior ? [prior] : []), ...mine.filter((e) => Date.parse(e.started_at) >= fromMs)];
    return {
      driver_id: driverId,
      events: rows.map((e) => [e.id, e.status, e.started_at, e.special_category, e.adverse_driving, e.origin]),
    };
  });
}

function query(table: string) {
  calls.tables.push(table);
  const eq: [string, unknown][] = [];
  let range: [number, number] | null = null;
  const run = () => {
    if (table === "company_settings") return { data: null, error: null };
    if (table !== "v_drivers_list") throw new Error(`unexpected table ${table}`);
    let rows = db.drivers.filter((d) => eq.every(([k, v]) => (d as Record<string, unknown>)[k] === v));
    rows = [...rows].sort((a, b) => a.full_name.localeCompare(b.full_name) || a.id.localeCompare(b.id));
    if (range) rows = rows.slice(range[0], range[1] + 1);
    return { data: rows.slice(0, 1000), error: null };
  };
  const b = {
    select: () => b,
    eq: (k: string, v: unknown) => (eq.push([k, v]), b),
    order: () => b,
    range: (from: number, to: number) => ((range = [from, to]), b),
    maybeSingle: () => Promise.resolve(run()),
    then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
  };
  return b;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    from: (table: string) => query(table),
    rpc: async (fn: string, args: { p_driver_ids: string[]; p_from: string }) => {
      calls.rpc.push({ fn, ids: args.p_driver_ids.length });
      if (fn !== "hos_board_events") throw new Error(`unexpected rpc ${fn}`);
      return { data: hosBoardEvents(args.p_driver_ids, args.p_from), error: null };
    },
  })),
}));

const { boardReuseLimitMs, clearHosBoardResultCache, getHosBoard, HOS_BOARD_REUSE_MS, parseHosBoardParams } = await import("./hos");

// ---------------------------------------------------------------------------
// Fixture
// ---------------------------------------------------------------------------
const NOW = Date.parse("2026-12-14T18:00:00Z"); // Mon 12:00 CST
const H = 3_600_000;
const M = 60_000;
const HOME_TZ = "America/Chicago"; // company_settings has no row → defaults
const CONFIG = hosConfigFromSettings(null);

const pgIso = (ms: number) => new Date(ms).toISOString().replace(".000Z", "+00:00");
let seq = 0;
function ev(driver: string, status: RawEvent["status"], atMs: number, extra: Partial<RawEvent> = {}): RawEvent {
  seq += 1;
  return {
    id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
    driver_id: driver,
    status,
    started_at: pgIso(atMs),
    special_category: "none",
    adverse_driving: false,
    origin: "manual",
    ...extra,
  };
}
function driver(id: string, name: string, tz: string | null = HOME_TZ, extra: Partial<RawDriver> = {}): RawDriver {
  return {
    id,
    full_name: name,
    driver_code: `T-${name.split(" ")[0]}`,
    timezone: tz,
    dispatcher_id: null,
    dispatcher_name: null,
    employment_status: "active",
    ...extra,
  };
}

function seedFleet() {
  seq = 0;
  const D = (n: number) => `d0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  db.drivers = [
    driver(D(1), "Alice Violation"),
    driver(D(2), "Bob Warning"),
    driver(D(3), "Carl Prior Only"),
    driver(D(4), "Dana No Data"),
    driver(D(5), "Eve Bad Timezone", "Mars/Olympus_Mons"),
    driver(D(6), "Finn Future Event", "America/New_York"),
    driver(D(7), "Gina Out Of Hours", "America/Denver", { dispatcher_id: "u-disp" }),
    driver(D(8), "Hank Long History", "America/Los_Angeles", { dispatcher_id: "u-disp" }),
    driver(D(9), "Ivy Tied Prior"),
    driver(D(10), "Zed On Leave", HOME_TZ, { employment_status: "on_leave" }),
  ];
  const e: RawEvent[] = [];
  // Alice: 12.5 h of driving without a break → DRIVE_11 / BREAK_30 violations.
  e.push(ev(D(1), "off_duty", NOW - 3 * 24 * H), ev(D(1), "on_duty_not_driving", NOW - 13 * H), ev(D(1), "driving", NOW - 12.5 * H));
  // Bob: close to the 11-hour driving limit.
  e.push(
    ev(D(2), "off_duty", NOW - 2 * 24 * H),
    ev(D(2), "on_duty_not_driving", NOW - 11.5 * H),
    ev(D(2), "driving", NOW - 11 * H),
    ev(D(2), "off_duty", NOW - 6 * H),
    ev(D(2), "driving", NOW - 5.5 * H),
  );
  // Carl: one event 30 days ago → only the prior event is loaded (history cut off).
  e.push(ev(D(3), "off_duty", NOW - 30 * 24 * H));
  // Eve: daily 10-hour shifts for 20 days (crosses the 17-day window start), invalid timezone.
  for (let d = 20; d >= 1; d -= 1) {
    const start = NOW - d * 24 * H - 4 * H;
    e.push(ev(D(5), "on_duty_not_driving", start), ev(D(5), "driving", start + 30 * M), ev(D(5), "off_duty", start + 10 * H));
  }
  // Finn: a future-dated event 5 s after NOW (the engine ignores it and reports a data issue).
  e.push(ev(D(6), "off_duty", NOW - 24 * H), ev(D(6), "driving", NOW + 5_000));
  // Gina: on duty for 15 hours (window used up, not driving) → out of hours.
  e.push(ev(D(7), "off_duty", NOW - 2 * 24 * H), ev(D(7), "on_duty_not_driving", NOW - 15 * H), ev(D(7), "driving", NOW - 14 * H), ev(D(7), "on_duty_not_driving", NOW - 12 * H));
  // Hank: 30 days of 13-hour days with sleeper berth, adverse driving and yard moves.
  for (let d = 30; d >= 0; d -= 1) {
    const start = NOW - d * 24 * H - 10 * H;
    e.push(
      ev(D(8), "on_duty_not_driving", start, { special_category: d % 3 === 0 ? "yard_move" : "none", origin: "eld_import" }),
      ev(D(8), "driving", start + 15 * M, { adverse_driving: d % 4 === 0 }),
      ev(D(8), "off_duty", start + 6 * H),
      ev(D(8), "driving", start + 6.5 * H),
      ...(d === 0 ? [] : [ev(D(8), "sleeper_berth", start + 13 * H), ev(D(8), "off_duty", start + 21 * H, { special_category: "personal_conveyance" })]),
    );
  }
  // Ivy: two events at the same instant before the window → the prior is the higher id.
  const tie = NOW - 20 * 24 * H;
  e.push(
    { ...ev(D(9), "off_duty", tie), id: "ffffffff-0000-4000-8000-000000000001" },
    { ...ev(D(9), "sleeper_berth", tie), id: "ffffffff-0000-4000-8000-000000000002" },
    ev(D(9), "on_duty_not_driving", NOW - 3 * H),
  );
  e.push(ev(D(10), "driving", NOW - 2 * H));
  db.events = e;
}

// ---------------------------------------------------------------------------
// Oracle: the board as it was computed before (per driver, live at `now`)
// ---------------------------------------------------------------------------
function oracleRow(d: RawDriver, now: number) {
  const fromMs = hosInputWindowStart(now, CONFIG);
  const mine = db.events.filter((e) => e.driver_id === d.id);
  const window = mine.filter((e) => Date.parse(e.started_at) >= fromMs).sort(byStartThenId);
  const prior = mine.filter((e) => Date.parse(e.started_at) < fromMs).sort(byStartThenId).at(-1);
  const rows = [...(prior ? [prior] : []), ...window];
  const tz = d.timezone === "Mars/Olympus_Mons" ? HOME_TZ : (d.timezone ?? HOME_TZ);
  const r = computeHosForWindow({ events: dutyEventsFromRows(rows), now, timezone: tz, config: CONFIG }, rows);
  const last = rows.length ? rows.reduce((a, b) => (b.started_at > a.started_at ? b : a)) : null;
  return {
    driverId: d.id,
    fullName: d.full_name,
    driverCode: d.driver_code,
    timezone: tz,
    dispatcherName: d.dispatcher_name,
    employmentStatus: d.employment_status,
    hasData: r.currentStatus !== null,
    lastEvent: last ? { status: last.status, startedAt: last.started_at, origin: last.origin } : null,
    result: {
      currentStatus: r.currentStatus,
      currentStatusSince: r.currentStatusSince,
      currentSpecialCategory: r.currentSpecialCategory,
      canDrive: r.canDrive,
      limitingFactor: r.limitingFactor,
      alertLevel: r.alertLevel,
      clocks: r.clocks,
      timestamps: r.timestamps,
      blockers: r.blockers,
      nextReset: r.nextReset,
      inputHash: r.inputHash,
      asOf: r.asOf,
      limits: {
        driveMin: r.shift.driveLimitMin,
        windowMin: r.shift.windowLimitMin,
        breakAfterDrivingMin: US_PROPERTY_LIMITS.breakAfterDrivingMin,
        cycleMin: r.cycle.limitMin,
      },
      violationCount: r.violations.length,
      dataIssueCount: r.dataQuality.filter((i) => i.severity !== "info").length,
      headline: r.explain.headline,
    },
  };
}

const activeDrivers = () => db.drivers.filter((d) => d.employment_status === "active");
const ALERT_RANK: Record<HosAlertLevel, number> = { violation: 0, out_of_hours: 1, warning: 2, ok: 3 };
const params = (raw: Record<string, string> = {}) => parseHosBoardParams({ pageSize: "100", ...raw }, "admin");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  clearHosBoardResultCache();
  calls.rpc = [];
  calls.tables = [];
  seedFleet();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("getHosBoard — numbers", () => {
  it("every row equals computeHos on that driver's own window (prior event + 17 days)", async () => {
    const board = await getHosBoard(params());
    const expected = activeDrivers().map((d) => oracleRow(d, NOW));
    expect(board.total).toBe(expected.length);
    expect(board.asOf).toBe(new Date(NOW).toISOString());
    expect([...board.rows].sort((a, b) => a.driverId.localeCompare(b.driverId))).toEqual(
      [...expected].sort((a, b) => a.driverId.localeCompare(b.driverId)),
    );
    // The fixture covers every board state.
    const levels = new Set(expected.map((r) => (r.hasData ? r.result.alertLevel : "no_data")));
    expect([...levels].sort()).toEqual(["no_data", "ok", "out_of_hours", "violation", "warning"]);
    expect(expected.find((r) => r.fullName.startsWith("Finn"))!.result.dataIssueCount).toBeGreaterThan(0);
  });

  it("summary counts and the default alert sort come from the same results", async () => {
    const board = await getHosBoard(params());
    const expected = activeDrivers().map((d) => oracleRow(d, NOW));
    const summary = { drivers: expected.length, ok: 0, warning: 0, out_of_hours: 0, violation: 0, no_data: 0, can_drive: 0 };
    for (const r of expected) {
      if (!r.hasData) summary.no_data += 1;
      else {
        summary[r.result.alertLevel] += 1;
        if (r.result.canDrive) summary.can_drive += 1;
      }
    }
    expect(board.summary).toEqual(summary);
    const rank = (r: (typeof expected)[number]) => (r.hasData ? ALERT_RANK[r.result.alertLevel] : 4);
    const order = [...expected]
      .sort(
        (a, b) =>
          rank(a) - rank(b) ||
          a.result.clocks.availableBeforeBreakMin - b.result.clocks.availableBeforeBreakMin ||
          a.fullName.localeCompare(b.fullName),
      )
      .map((r) => r.driverId);
    expect(board.rows.map((r) => r.driverId)).toEqual(order);
  });

  it("filters, scope and paging work on the computed rows", async () => {
    const violations = await getHosBoard(params({ alert: "violation" }));
    expect(violations.rows.map((r) => r.fullName)).toEqual(
      activeDrivers()
        .map((d) => oracleRow(d, NOW))
        .filter((r) => r.hasData && r.result.alertLevel === "violation")
        .map((r) => r.fullName)
        .sort(),
    );
    const page2 = await getHosBoard(params({ pageSize: "10", sort: "name", page: "1" }));
    expect(page2.rows.map((r) => r.fullName)).toEqual(activeDrivers().map((d) => d.full_name).sort().slice(0, 10));
    const mine = await getHosBoard({ ...params(), scope: "mine" });
    expect(mine.total).toBe(0); // the fake admin dispatches nobody
  });

  it("loads events in one RPC per 500 drivers, never per driver, and pages the driver list", async () => {
    await getHosBoard(params());
    expect(calls.rpc).toEqual([{ fn: "hos_board_events", ids: activeDrivers().length }]);
    expect(calls.tables.filter((t) => t === "v_duty_events_effective")).toHaveLength(0);

    calls.rpc = [];
    calls.tables = [];
    for (let i = 0; i < 1001; i += 1) {
      db.drivers.push(driver(`e0000000-0000-4000-8000-${String(i).padStart(12, "0")}`, `Load ${String(i).padStart(4, "0")}`));
    }
    const board = await getHosBoard(params({ pageSize: "25" }));
    expect(board.total).toBe(activeDrivers().length);
    expect(board.summary.drivers).toBe(activeDrivers().length);
    expect(calls.rpc.map((c) => c.ids)).toEqual([500, 500, activeDrivers().length - 1000]);
    expect(calls.tables.filter((t) => t === "v_drivers_list")).toHaveLength(2);
  });
});

describe("getHosBoard — result reuse", () => {
  it("per-driver reuse limits lie in [REUSE/2, REUSE] and are spread out", () => {
    const limits = Array.from({ length: 500 }, (_, i) => boardReuseLimitMs(`e0000000-0000-4000-8000-${String(i).padStart(12, "0")}`));
    expect(Math.min(...limits)).toBeGreaterThanOrEqual(HOS_BOARD_REUSE_MS / 2);
    expect(Math.max(...limits)).toBeLessThanOrEqual(HOS_BOARD_REUSE_MS);
    expect(new Set(limits.map((l) => Math.floor(l / 1000))).size).toBeGreaterThanOrEqual(10);
  });

  const rowOf = (board: Awaited<ReturnType<typeof getHosBoard>>, name: string) => board.rows.find((r) => r.fullName.startsWith(name))!;

  it("reuses a result while the input is unchanged: the row is computeHos at its own asOf", async () => {
    await getHosBoard(params());
    vi.setSystemTime(NOW + 10_000);
    const board = await getHosBoard(params());
    expect(board.asOf).toBe(new Date(NOW).toISOString());
    const alice = rowOf(board, "Alice");
    expect(alice).toEqual(oracleRow(db.drivers[0]!, NOW));
    expect(alice.result.asOf).toBe(new Date(NOW).toISOString());
  });

  it("recomputes a driver at once when an event is added, and everyone after the reuse window", async () => {
    await getHosBoard(params());
    const bob = db.drivers[1]!;
    db.events.push(ev(bob.id, "off_duty", NOW + 8_000));
    vi.setSystemTime(NOW + 12_000);
    const b1 = await getHosBoard(params());
    expect(rowOf(b1, "Bob")).toEqual(oracleRow(bob, NOW + 12_000));
    expect(rowOf(b1, "Bob").result.currentStatus).toBe("off_duty");
    expect(rowOf(b1, "Alice").result.asOf).toBe(new Date(NOW).toISOString());

    // Results from NOW expire; the ones recomputed at NOW + 12 s (Bob, and Finn whose
    // future-dated event became current) may still be inside their reuse limit.
    const recomputedAt12 = b1.rows.filter((r) => r.result.asOf === new Date(NOW + 12_000).toISOString()).map((r) => r.fullName);
    expect(recomputedAt12.sort()).toEqual(["Bob Warning", "Finn Future Event"]);
    const later = NOW + HOS_BOARD_REUSE_MS + 1_000;
    vi.setSystemTime(later);
    const b2 = await getHosBoard(params());
    for (const d of activeDrivers()) {
      const row = rowOf(b2, d.full_name);
      const at = Date.parse(row.result.asOf);
      expect(at === later || (recomputedAt12.includes(d.full_name) && at === NOW + 12_000)).toBe(true);
      expect(row).toEqual(oracleRow(d, at));
    }
    vi.setSystemTime(NOW + 12_000 + HOS_BOARD_REUSE_MS + 1_000);
    const b3 = await getHosBoard(params());
    expect(rowOf(b3, "Bob")).toEqual(oracleRow(bob, NOW + 12_000 + HOS_BOARD_REUSE_MS + 1_000));
  });

  it("recomputes when a row started after the reused calculation (a future-dated event became current)", async () => {
    const first = await getHosBoard(params());
    expect(rowOf(first, "Finn").result.currentStatus).toBe("off_duty");
    vi.setSystemTime(NOW + 10_000);
    const board = await getHosBoard(params());
    const finn = rowOf(board, "Finn");
    expect(finn).toEqual(oracleRow(db.drivers[5]!, NOW + 10_000));
    expect(finn.result.currentStatus).toBe("driving");
  });

  it("recomputes when a correction replaces an event (same count, different row)", async () => {
    await getHosBoard(params());
    const gina = db.drivers[6]!;
    const idx = db.events.findIndex((e) => e.driver_id === gina.id && e.status === "driving");
    db.events[idx] = { ...db.events[idx]!, id: "c0000000-0000-4000-8000-000000000001", status: "on_duty_not_driving", origin: "correction" };
    vi.setSystemTime(NOW + 5_000);
    const board = await getHosBoard(params());
    expect(rowOf(board, "Gina")).toEqual(oracleRow(gina, NOW + 5_000));
  });
});
