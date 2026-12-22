import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  ACTIVE_LOAD_STATUSES,
  CANCELLABLE_STATUSES,
  canTransition,
  checkTransition,
  isAdminOnlyTransition,
  isLoadStatus,
  isTerminal,
  LOAD_STATUS_PATH,
  LOAD_STATUSES,
  nextForwardStatus,
  renderStatusFixtureSql,
  requiresAssignment,
  STATUS_FIXTURE_BEGIN,
  STATUS_FIXTURE_END,
  transitionMatrix,
} from "./status";

describe("load status transitions (ARCHITECTURE_PLAN §2.2 table)", () => {
  const allowed: Array<[string, string]> = [
    ["available", "assigned"],
    ["available", "cancelled"],
    ["assigned", "dispatched"],
    ["assigned", "available"],
    ["assigned", "cancelled"],
    ["dispatched", "picked_up"],
    ["dispatched", "assigned"],
    ["dispatched", "cancelled"],
    ["picked_up", "in_transit"],
    ["picked_up", "delivered"],
    ["in_transit", "delivered"],
    ["cancelled", "available"],
  ];

  it("allows exactly the documented transitions", () => {
    const actual = transitionMatrix()
      .filter((r) => r.allowed)
      .map((r) => [r.from, r.to]);
    expect(actual.sort()).toEqual([...allowed].sort());
  });

  it("covers every ordered pair once", () => {
    expect(transitionMatrix()).toHaveLength(LOAD_STATUSES.length * (LOAD_STATUSES.length - 1));
  });

  it("delivered is terminal; cancelled can only be reopened", () => {
    expect(isTerminal("delivered")).toBe(true);
    expect(isTerminal("cancelled")).toBe(false);
    expect(canTransition("cancelled", "assigned")).toBe(false);
    expect(isAdminOnlyTransition("cancelled", "available")).toBe(true);
    expect(isAdminOnlyTransition("assigned", "available")).toBe(false);
  });

  it("requires an assignment from assigned through delivered", () => {
    expect(LOAD_STATUSES.filter(requiresAssignment)).toEqual([
      "assigned",
      "dispatched",
      "picked_up",
      "in_transit",
      "delivered",
    ]);
  });

  it("cancellable and active sets match the dashboard / UI rules", () => {
    expect(CANCELLABLE_STATUSES).toEqual(["available", "assigned", "dispatched"]);
    expect(ACTIVE_LOAD_STATUSES).toEqual(["assigned", "dispatched", "picked_up", "in_transit"]);
  });

  it("walks the happy path forward", () => {
    const path: string[] = ["available"];
    let s = nextForwardStatus("available");
    while (s) {
      path.push(s);
      s = nextForwardStatus(s);
    }
    expect(path).toEqual([...LOAD_STATUS_PATH]);
    expect(nextForwardStatus("cancelled")).toBeNull();
  });

  it("isLoadStatus guards unknown values", () => {
    expect(isLoadStatus("in_transit")).toBe(true);
    expect(isLoadStatus("lost")).toBe(false);
    expect(isLoadStatus(null)).toBe(false);
  });
});

describe("checkTransition", () => {
  const ctx = { hasAssignment: true, isAdmin: false };

  it("accepts a legal move", () => {
    expect(checkTransition("assigned", "dispatched", ctx)).toEqual({ ok: true });
  });

  it("refuses dispatch without an assignment with a friendly message", () => {
    const r = checkTransition("available", "dispatched", { hasAssignment: false, isAdmin: true });
    expect(r).toMatchObject({ ok: false, reason: "needs_assignment" });
    expect(!r.ok && r.message).toBe("Assign a driver before marking the load dispatched.");
  });

  it("refuses illegal moves and lists the allowed next steps", () => {
    const r = checkTransition("picked_up", "cancelled", ctx);
    expect(r).toMatchObject({ ok: false, reason: "not_allowed" });
    expect(!r.ok && r.message).toContain("Next allowed: in transit, delivered");
  });

  it("explains terminal statuses", () => {
    const r = checkTransition("delivered", "in_transit", ctx);
    expect(!r.ok && r.message).toContain("final status");
  });

  it("reopen is admin-only", () => {
    expect(checkTransition("cancelled", "available", { hasAssignment: false, isAdmin: false })).toMatchObject({
      ok: false,
      reason: "admin_only",
    });
    expect(checkTransition("cancelled", "available", { hasAssignment: false, isAdmin: true })).toEqual({ ok: true });
  });

  it("refuses a no-op", () => {
    expect(checkTransition("assigned", "assigned", ctx)).toMatchObject({ ok: false, reason: "same_status" });
  });
});

describe("DB sync fixture", () => {
  it("the pgTAP fixture in supabase/tests is generated from this table (run `npm run db:gen-load-status`)", () => {
    const sql = readFileSync(resolve(process.cwd(), "supabase/tests/13_phase4_loads.test.sql"), "utf8");
    const start = sql.indexOf(STATUS_FIXTURE_BEGIN);
    const end = sql.indexOf(STATUS_FIXTURE_END);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    expect(sql.slice(start, end + STATUS_FIXTURE_END.length)).toBe(renderStatusFixtureSql());
  });

  it("the migration's SQL CASE lists the same transitions", () => {
    // The original function lives in 20261218000600_dispatch.sql; pgTAP checks it at runtime,
    // this keeps the source text honest too.
    const sql = readFileSync(resolve(process.cwd(), "supabase/migrations/20261218000600_dispatch.sql"), "utf8");
    for (const from of LOAD_STATUSES) {
      const targets = LOAD_STATUSES.filter((to) => to !== from && canTransition(from, to));
      const line = new RegExp(`when '${from}'\\s+then (.+)`).exec(sql)?.[1] ?? "";
      if (targets.length === 0) expect(line.trim()).toBe("false");
      else for (const t of targets) expect(line).toContain(`'${t}'`);
    }
  });
});
