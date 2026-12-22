import { describe, expect, it } from "vitest";

import { parseCsv, toCsv } from "@/domain/format/csv";
import { DEFAULT_HOS_CONFIG, type DutyEventInput } from "@/domain/hos";

import { canViewReport, REPORT_SLUGS, reportsForRole, reportSubRoutePermissions } from "../catalog";
import { carrierDayStart, cycleUsageByDay, summarizeCycleUsage } from "../cycle-utilization";
import { DELIVERY_GRACE_MINUTES, summarizeDeliveries, type DeliveryLoad } from "../delivery";
import { csvColumns, localDateTime, round2, tableTotals, type ReportTable } from "../table";

describe("report catalog (§6.6)", () => {
  it("admin sees every report", () => {
    expect(reportsForRole("admin").map((r) => r.slug)).toEqual([...REPORT_SLUGS]);
  });

  it("dispatcher: operations + financial, no compliance", () => {
    expect(reportsForRole("dispatcher").map((r) => r.slug)).toEqual([
      "driver-activity",
      "load-performance",
      "miles-driven",
      "revenue",
      "delivery-performance",
    ]);
    expect(canViewReport("dispatcher", "hos-usage")).toBe(false);
  });

  it("safety: operations + compliance, no financial", () => {
    expect(reportsForRole("safety").map((r) => r.slug)).toEqual([
      "driver-activity",
      "hos-usage",
      "cycle-utilization",
      "miles-driven",
      "delivery-performance",
      "compliance-events",
    ]);
    expect(canViewReport("safety", "revenue")).toBe(false);
    expect(reportsForRole(null)).toEqual([]);
  });

  it("feeds the Proxy with the non-operations report routes", () => {
    expect(reportSubRoutePermissions()).toEqual({
      "/reports/hos-usage": "reports.compliance",
      "/reports/cycle-utilization": "reports.compliance",
      "/reports/load-performance": "reports.financial",
      "/reports/revenue": "reports.financial",
      "/reports/compliance-events": "reports.compliance",
    });
  });
});

describe("report tables", () => {
  const table: ReportTable = {
    id: "t",
    title: "T",
    emptyText: "none",
    columns: [
      { key: "name", label: "Driver", format: "text" },
      { key: "hours", label: "Drive", format: "hours", total: true },
      { key: "at", label: "Delivered", format: "datetime" },
      { key: "ok", label: "On time", format: "bool" },
    ],
    rows: [
      { name: "=Alpha", hours: 0.1, at: "2026-03-08T05:30:00Z", ok: true },
      { name: "Bravo, B", hours: 0.2, at: null, ok: false },
      { name: "Charlie", hours: null, at: null, ok: null },
    ],
  };

  it("sums total columns without float noise", () => {
    expect(tableTotals(table)).toEqual({ hours: 0.3 });
    expect(round2(1.005)).toBe(1.01);
  });

  it("formats local date-times in the given timezone", () => {
    // 05:30 UTC on Mar 8 is still Mar 7 in Chicago (CST, UTC-6)
    expect(localDateTime("2026-03-08T05:30:00Z", "America/Chicago")).toBe("2026-03-07 23:30");
  });

  it("CSV export mirrors the table (units in headers, Yes/No, escaped text)", () => {
    const csv = toCsv(csvColumns(table, "America/Chicago"), table.rows);
    expect(parseCsv(csv)).toEqual([
      ["Driver", "Drive (h)", "Delivered", "On time"],
      ["'=Alpha", "0.1", "2026-03-07 23:30", "Yes"],
      ["Bravo, B", "0.2", "", "No"],
      ["Charlie", "", "", ""],
    ]);
  });
});

describe("delivery performance", () => {
  const base = { brokerName: "B", deliveryAt: "2026-03-01T12:00:00Z" };
  const load = (n: number, driver: string | null, onTime: boolean, at: string): DeliveryLoad => ({
    ...base,
    loadId: `l${n}`,
    loadNumber: `TP-${n}`,
    driverId: driver,
    driverLabel: driver ? `Driver ${driver}` : null,
    actualDeliveryAt: at,
    minutesLate: onTime ? 0 : 30,
    onTime,
  });

  it("uses a 15-minute grace", () => {
    expect(DELIVERY_GRACE_MINUTES).toBe(15);
  });

  it("tallies overall and per driver and lists late loads latest first", () => {
    const s = summarizeDeliveries([
      load(1, "a", true, "2026-03-01T12:00:00Z"),
      load(2, "a", false, "2026-03-02T12:00:00Z"),
      load(3, "a", true, "2026-03-03T12:00:00Z"),
      load(4, "b", false, "2026-03-04T12:00:00Z"),
      load(5, null, true, "2026-03-05T12:00:00Z"),
    ]);
    expect(s.overall).toEqual({ loads: 5, onTime: 3, late: 2, onTimePct: 60 });
    expect(s.byDriver.map((d) => [d.driverLabel, d.loads, d.onTime, d.onTimePct])).toEqual([
      ["Driver a", 3, 2, 66.7],
      ["Driver b", 1, 0, 0],
      ["No driver recorded", 1, 1, 100],
    ]);
    expect(s.late.map((l) => l.loadNumber)).toEqual(["TP-4", "TP-2"]);
    expect(summarizeDeliveries([]).overall.onTimePct).toBeNull();
  });
});

describe("cycle utilization (engine per carrier day)", () => {
  const tz = "America/Chicago";
  const config = { ...DEFAULT_HOS_CONFIG }; // 70/8, day starts 00:00
  const at = (date: string, hhmm: string) => carrierDayStart(date, tz, hhmm);
  // Drive 06:00–16:00 local on Mar 2, 3 and 4, off duty between; off from Mar 4 16:00
  // until Mar 6 06:00 (38 h ≥ 34 h restart), then drive again.
  const events: DutyEventInput[] = [
    { id: "e1", status: "driving", startedAt: at("2026-03-02", "06:00") },
    { id: "e2", status: "off_duty", startedAt: at("2026-03-02", "16:00") },
    { id: "e3", status: "driving", startedAt: at("2026-03-03", "06:00") },
    { id: "e4", status: "off_duty", startedAt: at("2026-03-03", "16:00") },
    { id: "e5", status: "driving", startedAt: at("2026-03-04", "06:00") },
    { id: "e6", status: "off_duty", startedAt: at("2026-03-04", "16:00") },
    { id: "e7", status: "driving", startedAt: at("2026-03-06", "06:00") },
  ];
  const days = ["2026-03-01", "2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06", "2026-03-07"];
  const nowMs = at("2026-03-06", "12:00");
  const rows = cycleUsageByDay({ events, timezone: tz, config, days, nowMs });

  it("skips days before the first event and days after now", () => {
    expect(rows.map((r) => r.date)).toEqual(["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06"]);
  });

  it("accumulates used hours at each day end and resets after the 34-hour restart", () => {
    expect(rows.map((r) => r.usedMin)).toEqual([600, 1200, 1800, 1800, 360]);
    expect(rows.every((r) => r.limitMin === 4200)).toBe(true);
    expect(rows[2]!.availableMin).toBe(2400);
    expect(rows[2]!.utilizationPct).toBe(42.9);
  });

  it("marks today partial and short history unverified", () => {
    expect(rows.map((r) => r.partial)).toEqual([false, false, false, false, true]);
    expect(rows[0]!.verified).toBe(false);
  });

  it("summarizes average, peak and high days", () => {
    expect(summarizeCycleUsage(rows)).toEqual({
      daysWithData: 5,
      avgUsedMin: 1152,
      peakUsedMin: 1800,
      peakDate: "2026-03-04",
      limitMin: 4200,
      highDays: 0,
      unverifiedDays: rows.filter((r) => !r.verified).length,
    });
  });

  it("uses DST-aware carrier day starts", () => {
    // Mar 8 2026: US DST starts, the carrier day is 23 h long in Chicago.
    expect(at("2026-03-09", "00:00") - at("2026-03-08", "00:00")).toBe(23 * 3_600_000);
  });
});
