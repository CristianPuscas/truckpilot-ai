import "server-only";

import type { ReportChartSpec, ReportData, ReportKpi } from "@/components/reports/types";
import { CHART_COLORS } from "@/components/reports/types";
import { addDays, calendarDateInTimeZone } from "@/domain/compliance/expiry";
import { formatMiles, formatMoney, formatNumber, isValidTimeZone } from "@/domain/format";
import { CYCLE_RULES, dutyEventsFromRows, type DutyEventRow } from "@/domain/hos";
import { LOAD_STATUS_LABELS, type LoadStatus } from "@/domain/loads/status";
import { REPORTS, type ReportSlug } from "@/domain/reports/catalog";
import {
  cycleUsageByDay,
  HIGH_UTILIZATION_PCT,
  summarizeCycleUsage,
  type CycleDayUsage,
} from "@/domain/reports/cycle-utilization";
import { DELIVERY_GRACE_MINUTES, summarizeDeliveries, type DeliveryLoad } from "@/domain/reports/delivery";
import { EVENT_CATEGORY_LABELS, eventTypeLabel, labelFor, OUTCOME_LABELS } from "@/domain/reports/labels";
import { round2, tableTotals, type ReportRow, type ReportTable } from "@/domain/reports/table";
import { can } from "@/lib/auth/permissions";
import { denyAccess, requireStaff } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { rangeDays, type ReportRange } from "@/lib/validation/reports";
import { getHosSettings, type HosSettings } from "@/server/queries/hos";

/**
 * Report reads (ARCHITECTURE_PLAN §7 PHASE 5). SQL reports call the
 * `report_*` RPCs (SECURITY INVOKER: RLS applies, and each RPC checks the
 * report permission again). Cycle utilization runs the HOS engine in
 * TypeScript (domain/reports/cycle-utilization.ts) on effective events read
 * with the user's JWT — never SQL arithmetic. The page and the CSV export both
 * render the `tables` returned here, so the export equals what the page shows.
 */

type Ctx = { range: ReportRange; timeZone: string; settings: HosSettings; nowMs: number };
type Built = Pick<ReportData, "kpis" | "chart" | "tables" | "notes">;

/** Today's local date in the company timezone (default ranges, `max` of date inputs). */
export async function reportToday(): Promise<{ today: string; timeZone: string }> {
  const settings = await getHosSettings();
  const timeZone = settings.homeTerminalTimezone;
  return { today: calendarDateInTimeZone(new Date(), timeZone), timeZone };
}

export async function loadReport(slug: ReportSlug, range: ReportRange): Promise<ReportData> {
  const staff = await requireStaff();
  const definition = REPORTS[slug];
  if (!can(staff.role, definition.permission)) denyAccess();
  if (rangeDays(range) > definition.maxDays) throw new Error(`Range longer than ${definition.maxDays} days`);
  const settings = await getHosSettings();
  const ctx: Ctx = { range, timeZone: settings.homeTerminalTimezone, settings, nowMs: Date.now() };
  const built = await BUILDERS[slug](ctx);
  return {
    definition,
    range,
    timeZone: ctx.timeZone,
    generatedAt: new Date(ctx.nowMs).toISOString(),
    ...built,
  };
}

const BUILDERS: Record<ReportSlug, (ctx: Ctx) => Promise<Built>> = {
  "driver-activity": driverActivity,
  "hos-usage": hosUsage,
  "cycle-utilization": cycleUtilization,
  "load-performance": loadPerformance,
  "miles-driven": milesDriven,
  revenue,
  "delivery-performance": deliveryPerformance,
  "compliance-events": complianceEvents,
};

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------
function rpcError(name: string, error: { message: string; code?: string }): Error {
  return new Error(`${name}: ${error.code ?? ""} ${error.message}`.trim());
}

const num = (v: number | string | null | undefined): number => (v === null || v === undefined ? 0 : Number(v));
const hours = (v: number) => `${formatNumber(Math.round(v))} h`;
const hours1 = (v: number) => `${v.toFixed(1)} h`;
const usd = (cents: number) => formatMoney(Math.round(cents), { whole: true });
const dollars = (cents: number) => round2(cents / 100);
const pct1 = (v: number | null) => (v === null ? "—" : `${v.toFixed(1)}%`);
const byLabel = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label);

/** Keeps a chart readable: the `max` largest categories by `size`. */
function topN<T>(rows: T[], size: (r: T) => number, max = 20): T[] {
  return [...rows].sort((a, b) => size(b) - size(a)).slice(0, max);
}

function rangeNote(ctx: Ctx): string {
  return `Local dates ${ctx.range.from} to ${ctx.range.to} in the company timezone (${ctx.timeZone}).`;
}

// ---------------------------------------------------------------------------
// Driver activity (operations)
// ---------------------------------------------------------------------------
async function driverActivity(ctx: Ctx): Promise<Built> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("report_driver_activity", { p_from: ctx.range.from, p_to: ctx.range.to });
  if (error) throw rpcError("report_driver_activity", error);
  const rows: ReportRow[] = (data ?? []).map((r) => ({
    driver: r.driver_name,
    code: r.driver_code,
    drive: num(r.drive_hours),
    on_duty: num(r.on_duty_hours),
    on_duty_total: num(r.on_duty_total_hours),
    sleeper: num(r.sleeper_hours),
    off_duty: num(r.off_duty_hours),
    loads: num(r.loads_delivered),
    miles: num(r.loaded_miles),
  }));
  const table: ReportTable = {
    id: "drivers",
    title: "Hours and loads per driver",
    description: "Hours from effective duty-status events clipped to each local day; loads delivered in the range.",
    emptyText: "No driver activity in this range.",
    columns: [
      { key: "driver", label: "Driver", format: "text" },
      { key: "code", label: "Code", format: "text" },
      { key: "drive", label: "Driving", format: "hours", total: true },
      { key: "on_duty", label: "On duty (not driving)", format: "hours", total: true },
      { key: "on_duty_total", label: "Total on duty", format: "hours", total: true },
      { key: "sleeper", label: "Sleeper berth", format: "hours", total: true },
      { key: "off_duty", label: "Off duty", format: "hours", total: true },
      { key: "loads", label: "Loads delivered", format: "int", total: true },
      { key: "miles", label: "Loaded miles", format: "miles", total: true },
    ],
    rows,
  };
  const t = tableTotals(table);
  const active = rows.filter((r) => num(r.on_duty_total as number) > 0);
  const chartRows = topN(active, (r) => r.on_duty_total as number).map((r) => ({
    label: String(r.driver),
    drive: r.drive as number,
    on_duty: r.on_duty as number,
  }));
  return {
    kpis: [
      { label: "Driving hours", value: hours(t.drive ?? 0), raw: t.drive ?? 0 },
      { label: "On-duty hours (incl. driving)", value: hours(t.on_duty_total ?? 0), raw: t.on_duty_total ?? 0 },
      { label: "Drivers with on-duty time", value: formatNumber(active.length), raw: active.length },
      { label: "Loads delivered", value: formatNumber(t.loads ?? 0), raw: t.loads ?? 0 },
      { label: "Loaded miles", value: formatMiles(t.miles ?? 0), raw: t.miles ?? 0 },
    ],
    chart: {
      title: "Work hours per driver",
      description: "Driving and on-duty (not driving) hours, stacked. Off-duty and sleeper hours are in the table.",
      orientation: "horizontal",
      stacked: true,
      unit: "hours",
      data: chartRows,
      series: [
        { key: "drive", label: "Driving", color: CHART_COLORS[0] },
        { key: "on_duty", label: "On duty (not driving)", color: CHART_COLORS[1] },
      ],
    },
    tables: [table],
    notes: [
      rangeNote(ctx),
      "An event lasts until the driver's next effective event; the latest one runs until now. Hours before a driver's first logged event are not counted.",
      "Loads and miles: delivered loads (by actual delivery time) of the load's primary driver.",
    ],
  };
}

// ---------------------------------------------------------------------------
// HOS usage (compliance)
// ---------------------------------------------------------------------------
async function hosUsage(ctx: Ctx): Promise<Built> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("report_hos_usage", { p_from: ctx.range.from, p_to: ctx.range.to });
  if (error) throw rpcError("report_hos_usage", error);
  const src = data ?? [];
  const rows: ReportRow[] = src.map((r) => ({
    driver: r.driver_name,
    code: r.driver_code,
    days_worked: num(r.days_worked),
    avg_drive: num(r.avg_drive_hours),
    avg_on_duty: num(r.avg_on_duty_hours),
    max_drive: num(r.max_drive_hours),
    max_on_duty: num(r.max_on_duty_hours),
    warnings: num(r.warning_snapshots),
    min_drive_remaining: r.min_drive_remaining_min,
    min_cycle_remaining: r.min_cycle_remaining_min,
    violations: num(r.hos_violations),
    near_limit: r.near_limit,
  }));
  const table: ReportTable = {
    id: "drivers",
    title: "Daily hours and limit pressure per driver",
    description:
      "Averages are per day worked (local days with on-duty time). Warnings and lowest remaining time come from HOS engine snapshots computed in the range.",
    emptyText: "No HOS activity in this range.",
    columns: [
      { key: "driver", label: "Driver", format: "text" },
      { key: "code", label: "Code", format: "text" },
      { key: "days_worked", label: "Days worked", format: "int", total: true },
      { key: "avg_drive", label: "Avg driving / day", format: "hours" },
      { key: "avg_on_duty", label: "Avg on duty / day", format: "hours" },
      { key: "max_drive", label: "Max driving day", format: "hours" },
      { key: "max_on_duty", label: "Max on-duty day", format: "hours" },
      { key: "warnings", label: "Engine warnings", format: "int", total: true },
      { key: "min_drive_remaining", label: "Lowest drive remaining", format: "minutes" },
      { key: "min_cycle_remaining", label: "Lowest cycle remaining", format: "minutes" },
      { key: "violations", label: "HOS violations", format: "int", total: true },
      { key: "near_limit", label: "Near limits", format: "bool" },
    ],
    rows,
  };
  const worked = src.reduce((s, r) => s + num(r.days_worked), 0);
  const drive = src.reduce((s, r) => s + num(r.drive_hours), 0);
  const onDuty = src.reduce((s, r) => s + num(r.on_duty_total_hours), 0);
  const near = src.filter((r) => r.near_limit).length;
  const t = tableTotals(table);
  const chartRows = topN(
    src.filter((r) => num(r.days_worked) > 0),
    (r) => num(r.avg_on_duty_hours),
  ).map((r) => ({ label: r.driver_name, avg_drive: num(r.avg_drive_hours), avg_on_duty: num(r.avg_on_duty_hours) }));
  return {
    kpis: [
      { label: "Avg driving per day worked", value: worked ? hours1(drive / worked) : "—", raw: worked ? round2(drive / worked) : null },
      { label: "Avg on duty per day worked", value: worked ? hours1(onDuty / worked) : "—", raw: worked ? round2(onDuty / worked) : null },
      { label: "Drivers near limits", value: formatNumber(near), raw: near, tone: near ? "warning" : "default" },
      { label: "HOS violations", value: formatNumber(t.violations ?? 0), raw: t.violations ?? 0, tone: t.violations ? "warning" : "default" },
    ],
    chart: {
      title: "Average daily hours per driver",
      description: "Per day worked. On-duty time includes driving, so the two bars overlap by definition and are not stacked.",
      orientation: "horizontal",
      stacked: false,
      unit: "hours",
      data: chartRows,
      series: [
        { key: "avg_drive", label: "Avg driving / day", color: CHART_COLORS[0] },
        { key: "avg_on_duty", label: "Avg on duty / day", color: CHART_COLORS[2] },
      ],
    },
    tables: [table],
    notes: [
      rangeNote(ctx),
      "Near limits = at least one engine snapshot in the range at warning, out-of-hours or violation level, or an HOS violation (not dismissed) that occurred in the range.",
      "Daily hours use local days in the company timezone; legal limits and remaining time come only from the HOS engine.",
    ],
  };
}

// ---------------------------------------------------------------------------
// Cycle utilization (compliance) — HOS engine, per carrier day
// ---------------------------------------------------------------------------
const PAGE = 1000;
const EVENT_COLUMNS = "id, driver_id, status, started_at, special_category, adverse_driving";
type EventRow = DutyEventRow & { driver_id: string };

async function cycleUtilization(ctx: Ctx): Promise<Built> {
  const supabase = await createClient();
  const config = ctx.settings.config;
  const rule = CYCLE_RULES[config.cycle] ?? CYCLE_RULES.us_70_8;
  const DAY = 86_400_000;
  // Generous UTC bounds: carrier days in any driver timezone + the cycle window + slack.
  const loadFrom = new Date(Date.parse(`${ctx.range.from}T00:00:00Z`) - (rule.windowDays + 3) * DAY).toISOString();
  const loadTo = new Date(Math.min(Date.parse(`${addDays(ctx.range.to, 2)}T00:00:00Z`), ctx.nowMs)).toISOString();

  const { data: drivers, error: dErr } = await supabase
    .from("v_drivers_list")
    .select("id, full_name, driver_code, timezone, employment_status")
    .order("full_name");
  if (dErr) throw rpcError("drivers", dErr);

  const events: EventRow[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await supabase
      .from("v_duty_events_effective")
      .select(EVENT_COLUMNS)
      .gte("started_at", loadFrom)
      .lte("started_at", loadTo)
      .order("started_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + PAGE - 1);
    if (error) throw rpcError("duty events", error);
    events.push(...((data ?? []) as EventRow[]));
    if (!data || data.length < PAGE) break;
  }
  const byDriver = new Map<string, EventRow[]>();
  for (const e of events) {
    const list = byDriver.get(e.driver_id);
    if (list) list.push(e);
    else byDriver.set(e.driver_id, [e]);
  }
  const subjects = (drivers ?? []).filter((d) => d.employment_status === "active" || byDriver.has(d.id));
  // The event in force at the start of the loaded window (sets the status there).
  const priors = await Promise.all(
    subjects.map(async (d) => {
      const { data, error } = await supabase
        .from("v_duty_events_effective")
        .select(EVENT_COLUMNS)
        .eq("driver_id", d.id)
        .lt("started_at", loadFrom)
        .order("started_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw rpcError("prior duty event", error);
      return data as EventRow | null;
    }),
  );

  const days: string[] = [];
  for (let d = ctx.range.from; d <= ctx.range.to; d = addDays(d, 1)) days.push(d);

  type PerDriver = { id: string; name: string; code: string; tz: string; usage: CycleDayUsage[] };
  const perDriver: PerDriver[] = subjects.map((d, i) => {
    const rows = [...(priors[i] ? [priors[i]!] : []), ...(byDriver.get(d.id) ?? [])];
    const tz = d.timezone && isValidTimeZone(d.timezone) ? d.timezone : ctx.timeZone;
    const evs = dutyEventsFromRows(rows);
    return {
      id: d.id,
      name: d.full_name,
      code: d.driver_code,
      tz,
      usage: cycleUsageByDay({ events: evs, timezone: tz, config, days, nowMs: ctx.nowMs }),
    };
  });
  const withData = perDriver.filter((p) => p.usage.length > 0);
  const h = (min: number) => round2(min / 60);

  const summaryRows: ReportRow[] = withData.map((p) => {
    const s = summarizeCycleUsage(p.usage);
    return {
      driver: p.name,
      code: p.code,
      days: s.daysWithData,
      avg_used: h(s.avgUsedMin),
      peak_used: h(s.peakUsedMin),
      peak_date: s.peakDate,
      limit: s.limitMin === null ? null : h(s.limitMin),
      peak_pct: s.limitMin ? Math.round((s.peakUsedMin / s.limitMin) * 1000) / 10 : null,
      high_days: s.highDays,
      unverified_days: s.unverifiedDays,
    };
  });
  const dailyRows: ReportRow[] = withData.flatMap((p) =>
    p.usage.map((u) => ({
      driver: p.name,
      code: p.code,
      date: u.date,
      used: h(u.usedMin),
      available: h(u.availableMin),
      limit: h(u.limitMin),
      pct: u.utilizationPct,
      verified: u.verified,
      partial: u.partial,
    })),
  );
  const highDays = dailyRows.filter((r) => (r.pct as number) >= HIGH_UTILIZATION_PCT).length;
  const peak = summaryRows.reduce<ReportRow | null>((m, r) => (!m || (r.peak_used as number) > (m.peak_used as number) ? r : m), null);
  const limitH = h(rule.limitMin);
  const ruleLabel = config.cycle === "us_60_7" ? "60 hours / 7 days" : "70 hours / 8 days";

  return {
    kpis: [
      { label: "Cycle rule", value: ruleLabel, hint: "Company HOS setting" },
      { label: "Drivers with data", value: formatNumber(withData.length), raw: withData.length },
      {
        label: "Highest cycle use",
        value: peak ? `${hours1(peak.peak_used as number)} (${pct1(peak.peak_pct as number)})` : "—",
        hint: peak ? `${peak.driver} on ${peak.peak_date}` : undefined,
        raw: peak ? (peak.peak_used as number) : null,
      },
      {
        label: `Driver-days at ≥ ${HIGH_UTILIZATION_PCT}% of the limit`,
        value: formatNumber(highDays),
        raw: highDays,
        tone: highDays ? "warning" : "default",
      },
    ],
    chart: {
      title: "Cycle hours used per driver",
      description: `Average and peak hours used at the end of each carrier day, against the ${formatNumber(limitH)}-hour limit.`,
      orientation: "horizontal",
      stacked: false,
      unit: "hours",
      data: topN(summaryRows, (r) => r.peak_used as number).map((r) => ({
        label: String(r.driver),
        avg_used: r.avg_used as number,
        peak_used: r.peak_used as number,
      })),
      series: [
        { key: "avg_used", label: "Average used", color: CHART_COLORS[1] },
        { key: "peak_used", label: "Peak used", color: CHART_COLORS[0] },
      ],
      reference: { value: limitH, label: `Limit ${formatNumber(limitH)} h` },
    },
    tables: [
      {
        id: "drivers",
        title: "Per driver",
        description: "Days with duty data in the range; peak = highest cycle hours used at a day end.",
        emptyText: "No duty data in this range.",
        columns: [
          { key: "driver", label: "Driver", format: "text" },
          { key: "code", label: "Code", format: "text" },
          { key: "days", label: "Days with data", format: "int", total: true },
          { key: "avg_used", label: "Average used", format: "hours" },
          { key: "peak_used", label: "Peak used", format: "hours" },
          { key: "peak_date", label: "Peak day", format: "date" },
          { key: "limit", label: "Limit", format: "hours" },
          { key: "peak_pct", label: "Peak utilization", format: "percent" },
          { key: "high_days", label: `Days ≥ ${HIGH_UTILIZATION_PCT}%`, format: "int", total: true },
          { key: "unverified_days", label: "Unverified days", format: "int", total: true },
        ],
        rows: summaryRows,
      },
      {
        id: "daily",
        title: "Daily detail",
        description: "Used and available cycle hours at the end of each carrier day (today: as of now).",
        emptyText: "No duty data in this range.",
        columns: [
          { key: "driver", label: "Driver", format: "text" },
          { key: "code", label: "Code", format: "text" },
          { key: "date", label: "Carrier day", format: "date" },
          { key: "used", label: "Used", format: "hours" },
          { key: "available", label: "Available", format: "hours" },
          { key: "limit", label: "Limit", format: "hours" },
          { key: "pct", label: "Utilization", format: "percent" },
          { key: "verified", label: "Verified", format: "bool" },
          { key: "partial", label: "Today (so far)", format: "bool" },
        ],
        rows: dailyRows,
      },
    ],
    notes: [
      "Every figure is HOS engine output (the same computation as the Cycle Calculator) at the end of each carrier day, in each driver's home-terminal timezone with the company's carrier-day start time.",
      "Unverified: the engine had less than 8 days of history and no 34-hour restart, so earlier on-duty time may be missing.",
      `The range is limited to ${REPORTS["cycle-utilization"].maxDays} days because the engine runs once per driver per day.`,
    ],
  };
}

// ---------------------------------------------------------------------------
// Load performance (financial)
// ---------------------------------------------------------------------------
async function loadPerformance(ctx: Ctx): Promise<Built> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("report_load_performance", { p_from: ctx.range.from, p_to: ctx.range.to });
  if (error) throw rpcError("report_load_performance", error);
  const src = data ?? [];
  const total = src.find((r) => r.status === null);
  const perStatus = src.filter((r) => r.status !== null);
  const totalLoads = num(total?.loads);
  const rows: ReportRow[] = perStatus.map((r) => ({
    status: LOAD_STATUS_LABELS[r.status as LoadStatus] ?? String(r.status),
    loads: num(r.loads),
    share: totalLoads ? Math.round((num(r.loads) / totalLoads) * 1000) / 10 : 0,
    planned: r.avg_planned_transit_hours === null ? null : num(r.avg_planned_transit_hours),
    actual: r.avg_actual_transit_hours === null ? null : num(r.avg_actual_transit_hours),
    revenue: dollars(num(r.revenue_cents)),
    miles: num(r.loaded_miles),
  }));
  const delivered = perStatus.find((r) => r.status === "delivered");
  return {
    kpis: [
      { label: "Loads with pickup in range", value: formatNumber(totalLoads), raw: totalLoads },
      { label: "Delivered", value: formatNumber(num(delivered?.loads)), raw: num(delivered?.loads) },
      {
        label: "Avg actual transit",
        value: total?.avg_actual_transit_hours == null ? "—" : hours1(num(total.avg_actual_transit_hours)),
        hint: `${formatNumber(num(total?.delivered_with_actuals))} delivered loads with pickup and delivery times`,
        raw: total?.avg_actual_transit_hours == null ? null : num(total.avg_actual_transit_hours),
      },
      {
        label: "Avg planned transit",
        value: total?.avg_planned_transit_hours == null ? "—" : hours1(num(total.avg_planned_transit_hours)),
        raw: total?.avg_planned_transit_hours == null ? null : num(total.avg_planned_transit_hours),
      },
      { label: "Booked revenue", value: usd(num(total?.revenue_cents)), raw: dollars(num(total?.revenue_cents)) },
    ],
    chart: {
      title: "Loads by status",
      description: "Loads whose scheduled pickup falls in the range, by current status.",
      orientation: "vertical",
      stacked: false,
      unit: "count",
      data: rows.map((r) => ({ label: String(r.status), loads: r.loads as number })),
      series: [{ key: "loads", label: "Loads", color: CHART_COLORS[0] }],
    },
    tables: [
      {
        id: "statuses",
        title: "By status",
        description: "Planned transit = scheduled delivery − scheduled pickup; actual transit = actual delivery − actual pickup (delivered loads).",
        emptyText: "No loads with a pickup in this range.",
        columns: [
          { key: "status", label: "Status", format: "text" },
          { key: "loads", label: "Loads", format: "int", total: true },
          { key: "share", label: "Share", format: "percent" },
          { key: "planned", label: "Avg planned transit", format: "hours" },
          { key: "actual", label: "Avg actual transit", format: "hours" },
          { key: "revenue", label: "Revenue", format: "usd", total: true },
          { key: "miles", label: "Loaded miles", format: "miles", total: true },
        ],
        rows,
      },
    ],
    notes: [rangeNote(ctx), "Loads are counted by scheduled pickup time; the status is the load's current status."],
  };
}

// ---------------------------------------------------------------------------
// Miles driven (operations)
// ---------------------------------------------------------------------------
async function milesDriven(ctx: Ctx): Promise<Built> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("report_miles_driven", { p_from: ctx.range.from, p_to: ctx.range.to });
  if (error) throw rpcError("report_miles_driven", error);
  const src = data ?? [];
  const toRow = (r: (typeof src)[number]): ReportRow => ({
    name: r.subject_label,
    loads: num(r.loads),
    loaded: num(r.loaded_miles),
    deadhead: num(r.deadhead_miles),
    total: num(r.total_miles),
    missing_miles: num(r.loads_missing_miles),
    missing_deadhead: num(r.loads_missing_deadhead),
  });
  const columns = (first: string) => [
    { key: "name", label: first, format: "text" as const },
    { key: "loads", label: "Loads delivered", format: "int" as const, total: true },
    { key: "loaded", label: "Loaded miles", format: "miles" as const, total: true },
    { key: "deadhead", label: "Deadhead miles", format: "miles" as const, total: true },
    { key: "total", label: "Total miles", format: "miles" as const, total: true },
    { key: "missing_miles", label: "Loads without miles", format: "int" as const, total: true },
    { key: "missing_deadhead", label: "Loads without deadhead", format: "int" as const, total: true },
  ];
  const drivers: ReportTable = {
    id: "drivers",
    title: "By driver",
    emptyText: "No delivered loads in this range.",
    columns: columns("Driver"),
    rows: src.filter((r) => r.dimension === "driver").map(toRow),
  };
  const trucks: ReportTable = {
    id: "trucks",
    title: "By truck",
    emptyText: "No delivered loads in this range.",
    columns: columns("Truck"),
    rows: src.filter((r) => r.dimension === "truck").map(toRow),
  };
  const t = tableTotals(drivers);
  const deadShare = (t.total ?? 0) > 0 ? ((t.deadhead ?? 0) / (t.total ?? 1)) * 100 : null;
  return {
    kpis: [
      { label: "Loaded miles", value: formatMiles(t.loaded ?? 0), raw: t.loaded ?? 0 },
      { label: "Deadhead miles", value: formatMiles(t.deadhead ?? 0), raw: t.deadhead ?? 0 },
      { label: "Deadhead share", value: pct1(deadShare === null ? null : round2(deadShare)), raw: deadShare },
      { label: "Loads delivered", value: formatNumber(t.loads ?? 0), raw: t.loads ?? 0 },
    ],
    chart: {
      title: "Miles per driver",
      description: "Loaded and deadhead miles of delivered loads, stacked.",
      orientation: "horizontal",
      stacked: true,
      unit: "miles",
      data: topN(drivers.rows, (r) => r.total as number).map((r) => ({
        label: String(r.name),
        loaded: r.loaded as number,
        deadhead: r.deadhead as number,
      })),
      series: [
        { key: "loaded", label: "Loaded", color: CHART_COLORS[0] },
        { key: "deadhead", label: "Deadhead", color: CHART_COLORS[3] },
      ],
    },
    tables: [drivers, trucks],
    notes: [
      rangeNote(ctx),
      "Delivered loads by actual delivery time, attributed to the primary driver and truck of the load's assignment.",
      "Miles are the planned load miles and the deadhead miles entered on each load (not GPS or odometer data). Loads without a value count as 0 and are listed in the last columns.",
    ],
  };
}

// ---------------------------------------------------------------------------
// Revenue per load / per mile (financial)
// ---------------------------------------------------------------------------
async function revenue(ctx: Ctx): Promise<Built> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("report_revenue", { p_from: ctx.range.from, p_to: ctx.range.to });
  if (error) throw rpcError("report_revenue", error);
  const src = data ?? [];
  const toRow = (r: (typeof src)[number]): ReportRow => ({
    name: r.subject_label,
    loads: num(r.loads),
    revenue: dollars(num(r.revenue_cents)),
    avg: dollars(num(r.avg_revenue_cents)),
    miles: num(r.loaded_miles),
    rpm: r.revenue_per_mile === null ? null : num(r.revenue_per_mile),
  });
  const columns = (first: string) => [
    { key: "name", label: first, format: "text" as const },
    { key: "loads", label: "Loads delivered", format: "int" as const, total: true },
    { key: "revenue", label: "Revenue", format: "usd" as const, total: true },
    { key: "avg", label: "Avg per load", format: "usd" as const },
    { key: "miles", label: "Loaded miles", format: "miles" as const, total: true },
    { key: "rpm", label: "Revenue per mile", format: "usd" as const },
  ];
  const total = src.find((r) => r.dimension === "total");
  const brokers: ReportTable = {
    id: "brokers",
    title: "By broker",
    emptyText: "No delivered loads in this range.",
    columns: columns("Broker"),
    rows: src.filter((r) => r.dimension === "broker").map(toRow),
  };
  const drivers: ReportTable = {
    id: "drivers",
    title: "By driver",
    emptyText: "No delivered loads in this range.",
    columns: columns("Driver"),
    rows: src.filter((r) => r.dimension === "driver").map(toRow),
  };
  return {
    kpis: [
      { label: "Revenue", value: usd(num(total?.revenue_cents)), raw: dollars(num(total?.revenue_cents)) },
      { label: "Loads delivered", value: formatNumber(num(total?.loads)), raw: num(total?.loads) },
      { label: "Average per load", value: usd(num(total?.avg_revenue_cents)), raw: dollars(num(total?.avg_revenue_cents)) },
      {
        label: "Revenue per mile",
        value: total?.revenue_per_mile == null ? "—" : `$${num(total.revenue_per_mile).toFixed(2)}/mi`,
        hint: `${formatNumber(num(total?.loads_with_miles))} loads with miles`,
        raw: total?.revenue_per_mile == null ? null : num(total.revenue_per_mile),
      },
    ],
    chart: {
      title: "Revenue by broker",
      description: "Line-haul rate of delivered loads, in US dollars.",
      orientation: "horizontal",
      stacked: false,
      unit: "usd",
      data: topN(brokers.rows, (r) => r.revenue as number).map((r) => ({ label: String(r.name), revenue: r.revenue as number })),
      series: [{ key: "revenue", label: "Revenue", color: CHART_COLORS[0] }],
    },
    tables: [brokers, drivers],
    notes: [
      rangeNote(ctx),
      "Revenue = the load rate (rate confirmation amount) of loads delivered in the range, by actual delivery time. Accessorials and fuel surcharges are not tracked separately.",
      "Revenue per mile uses only loads that have miles.",
    ],
  };
}

// ---------------------------------------------------------------------------
// Delivery performance (operations)
// ---------------------------------------------------------------------------
async function deliveryPerformance(ctx: Ctx): Promise<Built> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("report_delivery_performance", {
    p_from: ctx.range.from,
    p_to: ctx.range.to,
    p_grace_minutes: DELIVERY_GRACE_MINUTES,
  });
  if (error) throw rpcError("report_delivery_performance", error);
  const loads: DeliveryLoad[] = (data ?? []).map((r) => ({
    loadId: r.load_id,
    loadNumber: r.load_number,
    brokerName: r.broker_name,
    driverId: r.driver_id,
    driverLabel: r.driver_label,
    deliveryAt: r.delivery_at,
    actualDeliveryAt: r.actual_delivery_at,
    minutesLate: num(r.minutes_late),
    onTime: r.on_time === true,
  }));
  const s = summarizeDeliveries(loads);
  return {
    kpis: [
      {
        label: "On-time rate",
        value: pct1(s.overall.onTimePct),
        raw: s.overall.onTimePct,
        hint: `${DELIVERY_GRACE_MINUTES}-minute grace after the appointment`,
      },
      { label: "Delivered loads", value: formatNumber(s.overall.loads), raw: s.overall.loads },
      { label: "On time", value: formatNumber(s.overall.onTime), raw: s.overall.onTime },
      { label: "Late", value: formatNumber(s.overall.late), raw: s.overall.late, tone: s.overall.late ? "warning" : "default" },
    ],
    chart: {
      title: "On-time and late deliveries per driver",
      description: "Delivered loads, stacked by outcome.",
      orientation: "horizontal",
      stacked: true,
      unit: "count",
      data: topN(s.byDriver, (d) => d.loads).map((d) => ({ label: d.driverLabel, on_time: d.onTime, late: d.late })),
      series: [
        { key: "on_time", label: "On time", color: CHART_COLORS[1] },
        { key: "late", label: "Late", color: CHART_COLORS[3] },
      ],
    },
    tables: [
      {
        id: "drivers",
        title: "By driver",
        emptyText: "No delivered loads in this range.",
        columns: [
          { key: "driver", label: "Driver", format: "text" },
          { key: "loads", label: "Delivered", format: "int", total: true },
          { key: "on_time", label: "On time", format: "int", total: true },
          { key: "late", label: "Late", format: "int", total: true },
          { key: "pct", label: "On-time rate", format: "percent" },
        ],
        rows: s.byDriver.map((d) => ({ driver: d.driverLabel, loads: d.loads, on_time: d.onTime, late: d.late, pct: d.onTimePct })),
      },
      {
        id: "late",
        title: "Late deliveries",
        description: `Delivered more than ${DELIVERY_GRACE_MINUTES} minutes after the delivery appointment.`,
        emptyText: "No late deliveries in this range.",
        columns: [
          { key: "load", label: "Load", format: "text" },
          { key: "driver", label: "Driver", format: "text" },
          { key: "broker", label: "Broker", format: "text" },
          { key: "scheduled", label: "Appointment", format: "datetime" },
          { key: "actual", label: "Delivered", format: "datetime" },
          { key: "late_by", label: "Late by", format: "minutes" },
        ],
        rows: s.late.map((l) => ({
          load: l.loadNumber,
          driver: l.driverLabel,
          broker: l.brokerName,
          scheduled: l.deliveryAt,
          actual: l.actualDeliveryAt,
          late_by: l.minutesLate,
        })),
      },
    ],
    notes: [
      rangeNote(ctx),
      `On time = actual delivery no later than the delivery appointment + ${DELIVERY_GRACE_MINUTES} minutes (DELIVERY_GRACE_MINUTES, a configurable constant). Times in the late list are shown in ${ctx.timeZone}.`,
    ],
  };
}

// ---------------------------------------------------------------------------
// Compliance events (compliance)
// ---------------------------------------------------------------------------
async function complianceEvents(ctx: Ctx): Promise<Built> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("report_compliance_events", { p_from: ctx.range.from, p_to: ctx.range.to });
  if (error) throw rpcError("report_compliance_events", error);
  const src = data ?? [];
  const rows: ReportRow[] = src.map((r) => ({
    category: labelFor(EVENT_CATEGORY_LABELS, r.category),
    type: eventTypeLabel(r.category, r.event_type),
    outcome: labelFor(OUTCOME_LABELS, r.outcome),
    events: num(r.events),
  }));
  const sumWhere = (pred: (r: (typeof src)[number]) => boolean) => src.filter(pred).reduce((s, r) => s + num(r.events), 0);
  const violations = sumWhere((r) => r.category === "violation");
  const openViolations = sumWhere((r) => r.category === "violation" && (r.outcome === "open" || r.outcome === "under_review"));
  const corrections = sumWhere((r) => r.category === "correction");
  const reviews = sumWhere((r) => r.category === "review");

  // One bar per type; each category is its own series so the legend names it.
  const byType = new Map<string, Record<string, string | number>>();
  for (const r of src) {
    const label = eventTypeLabel(r.category, r.event_type);
    const key = `${r.category}:${label}`;
    const d = byType.get(key) ?? { label, violation: 0, correction: 0, review: 0 };
    d[r.category] = num(d[r.category] as number) + num(r.events);
    byType.set(key, d);
  }
  const kpis: ReportKpi[] = [
    { label: "Violations", value: formatNumber(violations), raw: violations },
    {
      label: "Still open or under review",
      value: formatNumber(openViolations),
      raw: openViolations,
      tone: openViolations ? "warning" : "default",
    },
    { label: "Log corrections requested", value: formatNumber(corrections), raw: corrections },
    { label: "Safety reviews opened", value: formatNumber(reviews), raw: reviews },
  ];
  const chart: ReportChartSpec = {
    title: "Events by type",
    description: "Violations, log corrections and safety reviews recorded in the range.",
    orientation: "horizontal",
    stacked: true,
    unit: "count",
    data: [...byType.values()].sort((a, b) => byLabel(a as { label: string }, b as { label: string })),
    series: [
      { key: "violation", label: "Violations", color: CHART_COLORS[3] },
      { key: "correction", label: "Log corrections", color: CHART_COLORS[0] },
      { key: "review", label: "Safety reviews", color: CHART_COLORS[2] },
    ],
  };
  return {
    kpis,
    chart,
    tables: [
      {
        id: "events",
        title: "By type and outcome",
        description: "Violation outcome = its current status; review outcome = the closing outcome, or the status while open.",
        emptyText: "No compliance events in this range.",
        columns: [
          { key: "category", label: "Category", format: "text" },
          { key: "type", label: "Type", format: "text" },
          { key: "outcome", label: "Outcome", format: "text" },
          { key: "events", label: "Events", format: "int", total: true },
        ],
        rows,
      },
    ],
    notes: [
      rangeNote(ctx),
      "Violations by the time they occurred, corrections by request time, safety reviews by the time they were opened.",
    ],
  };
}
