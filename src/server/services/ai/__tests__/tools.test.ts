import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { HOS_DISCLAIMER } from "@/domain/hos";
import { formatDuration } from "@/domain/format/duration";
import type { StaffSession } from "@/lib/auth/types";

import { executeTool, TOOL_DEFINITIONS, TOOL_NAMES, TOOL_REGISTRY, type ToolContext } from "../tools";
import { DRIVER_ID, driverHos, fakeDataSource } from "./fixtures";

const ADMIN: StaffSession = { userId: "a0000000-0000-4000-8000-000000000001", email: "a@x.test", fullName: "Ada", role: "admin", locale: "en" };
const SAFETY: StaffSession = { ...ADMIN, role: "safety" };
const ctx = (over: Partial<ToolContext> = {}): ToolContext => ({ staff: ADMIN, data: fakeDataSource(), ...over });

const EXPECTED_TOOLS = [
  "search_drivers",
  "get_driver_profile",
  "get_driver_hos",
  "get_cycle_recap",
  "get_driver_activity",
  "check_load_feasibility",
  "get_load",
  "list_loads",
  "get_fleet_summary",
  "get_document_analysis",
  "list_open_compliance_items",
];

describe("tool registry", () => {
  it("contains exactly the plan's read-only tools and no mutation", () => {
    expect([...TOOL_NAMES].sort()).toEqual([...EXPECTED_TOOLS].sort());
    for (const name of TOOL_NAMES) {
      expect(name).toMatch(/^(get|list|search|check)_/);
      expect(name).not.toMatch(/create|update|delete|insert|upsert|approve|reject|reset|set_|write|apply|modify|void|dismiss|assign|edit/);
      expect(TOOL_REGISTRY.get(name)?.readOnly).toBe(true);
    }
  });

  it("defines strict, closed schemas (tool_choice stays auto; no forced tools)", () => {
    expect(TOOL_DEFINITIONS.map((t) => t.name)).toEqual(TOOL_NAMES);
    for (const t of TOOL_DEFINITIONS) {
      expect(t.strict).toBe(true);
      expect(t.input_schema.additionalProperties).toBe(false);
      const props = Object.keys((t.input_schema.properties ?? {}) as object);
      expect([...(t.input_schema.required ?? [])].sort()).toEqual(props.sort());
      expect(t.description?.length ?? 0).toBeGreaterThan(40);
    }
  });

  it("never reaches a server action: no file under src/server/actions or with 'use server' is importable from the AI tools or loop", () => {
    const root = path.resolve(__dirname, "../../../../..");
    const src = path.join(root, "src");
    const seen = new Set<string>();
    const resolve = (from: string, spec: string): string | null => {
      let base: string;
      if (spec.startsWith("@/")) base = path.join(src, spec.slice(2));
      else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
      else return null; // package
      for (const cand of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]) {
        if (existsSync(cand) && !cand.endsWith("/")) {
          try {
            readFileSync(cand);
            return cand;
          } catch {
            /* directory */
          }
        }
      }
      return null;
    };
    const walk = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const code = readFileSync(file, "utf8");
      const specs = [...code.matchAll(/(?:import|export)[^'"]*?from\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g)].map(
        (m) => m[1] ?? m[2]!,
      );
      for (const s of specs) {
        const r = resolve(file, s);
        if (r) walk(r);
      }
    };
    const aiDir = path.join(src, "server/services/ai");
    walk(path.join(aiDir, "tools.ts"));
    walk(path.join(aiDir, "assistant.ts"));
    walk(path.join(src, "app/api/assistant/route.ts"));

    const reached = [...seen].map((f) => path.relative(root, f));
    expect(reached).toContain("src/server/queries/hos.ts");
    const actions = reached.filter((f) => f.startsWith("src/server/actions/"));
    expect(actions).toEqual([]);
    const useServer = [...seen].filter((f) => /^\s*["']use server["']/.test(readFileSync(f, "utf8")));
    expect(useServer.map((f) => path.relative(root, f))).toEqual([]);
  });
});

describe("executeTool", () => {
  it("get_driver_hos returns the engine's numbers verbatim, with timezone and disclaimer", async () => {
    const hos = driverHos();
    const r = await executeTool("get_driver_hos", { driver_id: DRIVER_ID }, ctx());
    expect(r.ok).toBe(true);
    expect(r.label).toBe("Checked HOS for D-1042");
    const out = JSON.parse(r.content);
    const c = hos.result.clocks;
    expect(out.clocks.drive_remaining).toBe(`${formatDuration(c.driveRemainingMin)} (${c.driveRemainingMin} min)`);
    expect(out.clocks.shift_14h_remaining).toBe(`${formatDuration(c.shiftRemainingMin)} (${c.shiftRemainingMin} min)`);
    expect(out.clocks.cycle_remaining).toBe(`${formatDuration(c.cycleRemainingMin)} (${c.cycleRemainingMin} min)`);
    expect(out.can_drive).toBe(hos.result.canDrive);
    expect(out.explain.headline).toBe(hos.result.explain.headline);
    expect(out.timezone).toBe("America/Chicago");
    expect(out.as_of).toMatch(/CST|CDT/);
    expect(out.disclaimer).toBe(HOS_DISCLAIMER);
  });

  it("get_cycle_recap exposes actual and projected rows from the engine", async () => {
    const hos = driverHos();
    const out = JSON.parse((await executeTool("get_cycle_recap", { driver_id: DRIVER_ID }, ctx())).content);
    expect(out.recap_actual).toHaveLength(hos.result.cycle.recap.length);
    expect(out.projection).toHaveLength(hos.result.cycle.projection.length);
    expect(out.used).toContain(`(${hos.result.cycle.usedMin} min)`);
  });

  it("get_driver_profile leaves out personal identifiers (CDL number, phone, email)", async () => {
    const r = await executeTool("get_driver_profile", { driver_id: DRIVER_ID }, ctx());
    expect(r.ok).toBe(true);
    expect(r.content).not.toContain("SECRET-CDL-123");
    expect(r.content).not.toContain("555-0100");
    expect(r.content).not.toContain("maria@example.test");
    expect(JSON.parse(r.content).missing_fields).toContain("medical_card_expires_on");
  });

  it("rates are shown only to roles with financial access", async () => {
    const admin = JSON.parse((await executeTool("get_load", { load_number: "L-10023" }, ctx())).content);
    expect(admin.rate_usd).toBe(2500);
    const safety = JSON.parse((await executeTool("get_load", { load_number: "L-10023" }, ctx({ staff: SAFETY }))).content);
    expect(safety.rate_usd).toBeUndefined();
  });

  it("rejects invalid input without touching data", async () => {
    const data = fakeDataSource();
    const r = await executeTool("get_driver_hos", { driver_id: "not-a-uuid" }, ctx({ data }));
    expect(r.ok).toBe(false);
    expect(JSON.parse(r.content).error).toBe("INVALID_INPUT");
    expect(data.calls).toEqual([]);
  });

  it("rejects unknown (e.g. mutation-looking) tool names", async () => {
    const data = fakeDataSource();
    const r = await executeTool("update_duty_event", { id: "x" }, ctx({ data }));
    expect(r).toMatchObject({ ok: false, errorKind: "unknown_tool" });
    expect(data.calls).toEqual([]);
  });

  it("reports not-found and failures as tool errors, never throws", async () => {
    const nf = await executeTool("get_driver_hos", { driver_id: "d0000000-0000-4000-8000-000000000099" }, ctx());
    expect(nf).toMatchObject({ ok: false, errorKind: "not_found" });
    const data = fakeDataSource({
      getFleetSummary: async () => {
        throw new Error("db down");
      },
    });
    const failed = await executeTool("get_fleet_summary", {}, ctx({ data }));
    expect(failed).toMatchObject({ ok: false, errorKind: "failed" });
    expect(failed.content).not.toContain("db down");
  });

  it("get_document_analysis says 'not available' when the analyses table is missing", async () => {
    const data = fakeDataSource({
      getDocument: async () =>
        ({ id: "x", documentType: "bol", title: "BOL", fileName: "b.pdf", driver: null, load: null, truck: null, trailer: null, expiryState: "none", reviewStatus: "pending", archivedAt: null }) as never,
    });
    const out = JSON.parse((await executeTool("get_document_analysis", { document_id: "20000000-0000-4000-8000-000000000001" }, ctx({ data }))).content);
    expect(out.analysis.available).toBe(false);
  });

  it("list_open_compliance_items checks missing documents only for Safety/Admin", async () => {
    const data = fakeDataSource();
    await executeTool("list_open_compliance_items", { driver_id: null }, ctx({ data, staff: { ...ADMIN, role: "dispatcher" } }));
    expect(data.calls).not.toContain("listMissingDocuments");
    const data2 = fakeDataSource();
    await executeTool("list_open_compliance_items", { driver_id: null }, ctx({ data: data2, staff: SAFETY }));
    expect(data2.calls).toContain("listMissingDocuments");
  });
});
