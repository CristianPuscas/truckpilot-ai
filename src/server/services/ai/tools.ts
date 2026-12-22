import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";

import type { LoadFeasibility, LoadRow, DriverLoadRow } from "@/components/loads/types";
import type { DriverRow } from "@/components/drivers/types";
import type { DriverHos } from "@/components/hos/types";
import type { CorrectionView, ViolationView } from "@/components/hos/correction-types";
import type { DocumentRow } from "@/components/documents/types";
import type { ComplianceExpirationRow } from "@/server/queries/compliance";
import type { DashboardStats } from "@/server/queries/dashboard";
import type { MissingDocItem } from "@/domain/compliance/required-docs";
import { HOS_DISCLAIMER } from "@/domain/hos/assumptions";
import type { HosResult } from "@/domain/hos/types";
import { formatDuration } from "@/domain/format/duration";
import { can } from "@/lib/auth/permissions";
import type { StaffSession } from "@/lib/auth/types";
import { LOAD_STATUSES } from "@/domain/loads/status";

/**
 * READ-ONLY tools of the TruckPilot AI assistant (ARCHITECTURE_PLAN §7 PHASE 6).
 *
 * - Every tool reads through the signed-in user's RLS-scoped session by reusing the
 *   existing query functions (src/server/queries/*). There is NO write tool: the AI
 *   cannot modify logs, reset hours, approve corrections or change any record.
 * - HOS numbers come only from the deterministic engine (`getDriverHos` → computeHos,
 *   fresh on every call). Durations are returned pre-formatted next to the engine's
 *   minute value ("5h 30m (330 min)") and times in the driver's/company's timezone, so
 *   the model quotes instead of calculating.
 * - Inputs are zod-validated (the model's tool input is untrusted); outputs are compact
 *   JSON with units and timezone.
 *
 * The data source is injected (tests use a fake). The default one, created by
 * `createDefaultToolDataSource()`, imports the query modules lazily.
 */

// ---------------------------------------------------------------------------
// Data source (the only path to data; every function is a read)
// ---------------------------------------------------------------------------
export type ListLoadsFilter = {
  query: string;
  statuses: (typeof LOAD_STATUSES)[number][];
  driverId: string | null;
  pickupFrom: string | null;
  pickupTo: string | null;
  limit: number;
};

export type ToolDataSource = {
  searchDrivers(query: string, limit: number): Promise<{ rows: DriverRow[]; total: number }>;
  getDriver(driverId: string): Promise<DriverRow | null>;
  /** Fresh engine run (computeHos) for one driver, with the effective events loaded for it. */
  getDriverHos(driverId: string): Promise<DriverHos | null>;
  listDriverLoads(driverId: string): Promise<DriverLoadRow[]>;
  getLoadById(loadId: string): Promise<LoadRow | null>;
  findLoadByNumber(loadNumber: string): Promise<LoadRow | null>;
  listLoads(filter: ListLoadsFilter): Promise<{ rows: LoadRow[]; total: number; timeZone: string }>;
  getLoadFeasibility(load: LoadRow, driverId: string): Promise<LoadFeasibility | null>;
  getFleetSummary(): Promise<{ stats: DashboardStats; scope: string; timeZone: string }>;
  listComplianceExpirations(): Promise<{ rows: ComplianceExpirationRow[]; total: number }>;
  listOpenViolations(driverId: string | null): Promise<ViolationView[]>;
  listPendingCorrections(driverId: string | null): Promise<CorrectionView[]>;
  /** Only called for roles with `safety.access`. */
  listMissingDocuments(): Promise<MissingDocItem[]>;
  getDocument(documentId: string): Promise<DocumentRow | null>;
  /** Latest completed row of document_analyses, `null` when none, `"unavailable"` when the table does not exist. */
  getLatestDocumentAnalysis(documentId: string): Promise<Record<string, unknown> | null | "unavailable">;
  getCompanyTimezone(): Promise<string>;
};

export type ToolContext = {
  staff: StaffSession;
  data: ToolDataSource;
};

export type ToolRunResult = {
  /** JSON-serializable payload returned to the model. */
  result: unknown;
  /** Chip label for the UI, e.g. "Checked HOS for D-1042". */
  label: string;
};

type ToolSpec<S extends z.ZodType> = {
  name: string;
  /** Chip label while running. */
  startLabel: string;
  description: string;
  inputSchema: Anthropic.Beta.BetaTool["input_schema"];
  input: S;
  run(input: z.infer<S>, ctx: ToolContext): Promise<ToolRunResult>;
};

export class ToolInputError extends Error {}
export class ToolNotFoundError extends Error {}

// ---------------------------------------------------------------------------
// Formatting helpers (no arithmetic on hours beyond unit formatting)
// ---------------------------------------------------------------------------
const UUID = z.uuid();
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

/** "5h 30m (330 min)" — the engine's whole minutes plus the same value formatted. */
export function dur(min: number | null | undefined): string | null {
  if (min === null || min === undefined || !Number.isFinite(min)) return null;
  return `${formatDuration(min)} (${Math.round(min)} min)`;
}

/** "Dec 22, 2026, 2:05 PM CST" in `timeZone`; null-safe. */
export function localTs(iso: string | null | undefined, timeZone: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(d);
}

const truncate = (s: string | null | undefined, n = 200) => (s ? (s.length > n ? `${s.slice(0, n)}…` : s) : null);

function driverLabel(d: { fullName: string; driverCode: string } | null | undefined): string {
  return d ? `${d.driverCode}` : "driver";
}

function loadPublic(l: LoadRow, staff: StaffSession) {
  const tzP = l.pickupTimezone;
  const tzD = l.deliveryTimezone;
  return {
    load_id: l.id,
    load_number: l.loadNumber,
    status: l.status,
    is_overdue: l.isOverdue,
    broker: l.brokerName,
    pickup: {
      facility: l.pickupFacility,
      city: l.pickupCity,
      state: l.pickupState,
      scheduled_at: localTs(l.pickupAt, tzP),
      actual_at: localTs(l.actualPickupAt, tzP),
      timezone: tzP,
    },
    delivery: {
      facility: l.deliveryFacility,
      city: l.deliveryCity,
      state: l.deliveryState,
      scheduled_at: localTs(l.deliveryAt, tzD),
      actual_at: localTs(l.actualDeliveryAt, tzD),
      timezone: tzD,
    },
    miles: l.miles,
    deadhead_miles: l.deadheadMiles,
    ...(can(staff.role, "reports.financial")
      ? { rate_usd: l.rateCents / 100, rate_per_mile_usd: l.ratePerMile }
      : {}),
    commodity: l.commodity,
    weight_lbs: l.weightLbs,
    equipment_type: l.equipmentType,
    driver: l.driverId ? { driver_id: l.driverId, name: l.driverName, code: l.driverCode } : null,
    co_driver: l.coDriverId ? { driver_id: l.coDriverId, name: l.coDriverName } : null,
    truck: l.truckUnit,
    trailer: l.trailerUnit,
    cancelled_reason: l.cancelledReason,
  };
}

function driverBrief(d: DriverRow) {
  return {
    driver_id: d.id,
    code: d.driverCode,
    name: d.fullName,
    employment_status: d.employmentStatus,
    availability: d.availability,
    activity: d.activityState,
    duty_status: d.currentStatus,
    truck: d.truckUnit,
    dispatcher: d.dispatcherName,
    active_load: d.activeLoadNumber,
  };
}

function hosPayload(hos: DriverHos) {
  const r: HosResult = hos.result;
  const tz = hos.driver.timezone;
  return {
    driver: { driver_id: hos.driver.id, code: hos.driver.driverCode, name: hos.driver.fullName },
    timezone: tz,
    timezone_is_company_fallback: hos.driver.timezoneFallback,
    as_of: localTs(r.asOf, tz),
    ruleset_version: r.rulesetVersion,
    cycle_rule: r.cycle.rule,
    has_data: r.currentStatus !== null,
    current_status: r.currentStatus,
    current_status_since: localTs(r.currentStatusSince, tz),
    special_category: r.currentSpecialCategory,
    can_drive: r.canDrive,
    alert_level: r.alertLevel,
    limiting_factor: r.limitingFactor,
    blockers: r.blockers,
    clocks: {
      drive_remaining: dur(r.clocks.driveRemainingMin),
      shift_14h_remaining: dur(r.clocks.shiftRemainingMin),
      driving_until_30min_break: dur(r.clocks.breakRemainingMin),
      cycle_remaining: dur(r.clocks.cycleRemainingMin),
      available_driving_now: dur(r.clocks.availableDrivingNowMin),
      available_before_break: dur(r.clocks.availableBeforeBreakMin),
    },
    times: {
      shift_started_at: localTs(r.timestamps.shiftStartedAt, tz),
      shift_ends_at: localTs(r.timestamps.shiftEndsAt, tz),
      break_required_at_if_driving: localTs(r.timestamps.breakRequiredAt, tz),
      cycle_exhausted_at_if_on_duty: localTs(r.timestamps.cycleExhaustedAt, tz),
      ten_hour_reset_at: localTs(r.timestamps.tenHourResetAt, tz),
      restart_34h_at: localTs(r.timestamps.restart34At, tz),
      earliest_drive_at: localTs(r.timestamps.earliestDriveAt, tz),
    },
    time_until: {
      break_required: dur(r.untilMin.breakRequired),
      shift_ends: dur(r.untilMin.shiftEnds),
      cycle_exhausted: dur(r.untilMin.cycleExhausted),
      ten_hour_reset: dur(r.untilMin.tenHourReset),
      restart_34h: dur(r.untilMin.restart34),
      earliest_drive: dur(r.untilMin.earliestDrive),
    },
    next_reset: r.nextReset ? { kind: r.nextReset.kind, at: localTs(r.nextReset.at, tz) } : null,
    shift: {
      started_at: localTs(r.shift.startedAt, tz),
      driven: dur(r.shift.drivenMin),
      elapsed_counted: dur(r.shift.elapsedMin),
      excluded_split_sleeper: dur(r.shift.excludedMin),
      adverse_driving_applied: r.shift.adverseDrivingApplied,
      drive_limit: dur(r.shift.driveLimitMin),
      window_limit: dur(r.shift.windowLimitMin),
      split_sleeper_state: r.shift.splitSleeper.state,
    },
    cycle: {
      rule: r.cycle.rule,
      limit: dur(r.cycle.limitMin),
      used: dur(r.cycle.usedMin),
      remaining: dur(r.cycle.remainingMin),
      window_start: localTs(r.cycle.windowStart, tz),
      last_restart_ended_at: localTs(r.cycle.lastRestartEndedAt, tz),
    },
    rest: {
      resting: r.restart34.resting,
      rest_started_at: localTs(r.restart34.restStartedAt, tz),
      rest_elapsed: dur(r.restart34.restElapsedMin),
      ten_hour_remaining: dur(r.restart34.tenHourRemainingMin),
      restart_34h_remaining: dur(r.restart34.restart34RemainingMin),
      last_restart_completed_at: localTs(r.restart34.lastCompletedAt, tz),
    },
    violations_last_8_days: r.violations.map((v) => ({
      rule: v.rule,
      cfr: v.cfr,
      severity: v.severity,
      started_at: localTs(v.startedAt, tz),
      ended_at: localTs(v.endedAt, tz),
      over_by: dur(v.overByMin),
      ongoing: v.ongoing,
      provisional: v.provisional,
    })),
    warnings: r.warnings.map((w) => ({ code: w.code, kind: w.kind, message: w.message })),
    data_quality: r.dataQuality.map((q) => ({ code: q.code, message: q.message })),
    explain: {
      headline: r.explain.headline,
      reasons: r.explain.reasons.map((x) => ({ code: x.code, severity: x.severity, text: x.text, cfr: x.cfr ?? null })),
    },
    assumptions_requiring_verification: r.assumptions.filter((a) => a.requiresVerification).map((a) => a.code),
    not_applied: r.notApplied,
    disclaimer: HOS_DISCLAIMER,
  };
}

async function requireHos(ctx: ToolContext, driverId: string): Promise<DriverHos> {
  const hos = await ctx.data.getDriverHos(driverId);
  if (!hos) throw new ToolNotFoundError(`No driver with id ${driverId} is visible to you.`);
  return hos;
}

const nullableString = { type: ["string", "null"] } as const;

// ---------------------------------------------------------------------------
// Tool specs
// ---------------------------------------------------------------------------
const searchDrivers: ToolSpec<z.ZodObject<{ query: z.ZodString }>> = {
  name: "search_drivers",
  startLabel: "Searching drivers",
  description:
    "Find drivers by name or driver code (e.g. 'Garcia', 'D-1042'). Call this first whenever the user names a driver and you do not yet have the driver's id. Returns up to 10 matches with id, code, availability and current duty status.",
  inputSchema: {
    type: "object",
    properties: { query: { type: "string", description: "Name or driver code fragment." } },
    required: ["query"],
    additionalProperties: false,
  },
  input: z.object({ query: z.string().trim().min(1).max(100) }),
  async run({ query }, ctx) {
    const { rows, total } = await ctx.data.searchDrivers(query, 10);
    return {
      label: `Searched drivers for “${truncate(query, 40)}” (${total} found)`,
      result: { total_matches: total, drivers: rows.map(driverBrief) },
    };
  },
};

const driverIdInput = z.object({ driver_id: UUID });
const driverIdSchema: Anthropic.Beta.BetaTool["input_schema"] = {
  type: "object",
  properties: { driver_id: { type: "string", format: "uuid", description: "Driver id from search_drivers." } },
  required: ["driver_id"],
  additionalProperties: false,
};

const getDriverProfile: ToolSpec<typeof driverIdInput> = {
  name: "get_driver_profile",
  startLabel: "Loading driver profile",
  description:
    "Driver profile: employment status, CDL state/class/expiry, medical card expiry, dispatcher, assigned truck/trailer, co-driver, home timezone and active load. Use for questions about a driver's details or missing/expiring credentials.",
  inputSchema: driverIdSchema,
  input: driverIdInput,
  async run({ driver_id }, ctx) {
    const d = await ctx.data.getDriver(driver_id);
    if (!d) throw new ToolNotFoundError(`No driver with id ${driver_id} is visible to you.`);
    return {
      label: `Opened profile of ${d.driverCode}`,
      result: {
        ...driverBrief(d),
        cdl: { state: d.cdlState, class: d.cdlClass, expires_on: d.cdlExpiresOn },
        medical_card_expires_on: d.medicalCardExpiresOn,
        hire_date: d.hireDate,
        termination_date: d.terminationDate,
        home_timezone: d.timezone,
        home_state: d.homeState,
        trailer: d.trailerUnit,
        co_driver: d.coDriverName,
        status_since: d.statusSince,
        missing_fields: [
          d.cdlClass ? null : "cdl_class",
          d.medicalCardExpiresOn ? null : "medical_card_expires_on",
          d.dispatcherId ? null : "dispatcher",
        ].filter(Boolean),
      },
    };
  },
};

const getDriverHosTool: ToolSpec<typeof driverIdInput> = {
  name: "get_driver_hos",
  startLabel: "Checking HOS",
  description:
    "Runs the deterministic HOS engine NOW for one driver and returns its exact output: can_drive, remaining drive / 14-hour / break / cycle clocks, blockers, earliest drive time, reset times, violations, warnings, data-quality issues and the engine's explanation (headline + reasons). Use for any question about hours, why a driver cannot drive, or when they can drive again. Quote its values; never compute hours yourself.",
  inputSchema: driverIdSchema,
  input: driverIdInput,
  async run({ driver_id }, ctx) {
    const hos = await requireHos(ctx, driver_id);
    return { label: `Checked HOS for ${driverLabel(hos.driver)}`, result: hosPayload(hos) };
  },
};

const getCycleRecap: ToolSpec<typeof driverIdInput> = {
  name: "get_cycle_recap",
  startLabel: "Loading cycle recap",
  description:
    "The engine's cycle recap for one driver: one ACTUAL row per carrier day of the 60/7 or 70/8 window (drive, on-duty not driving, off, sleeper, on-duty total, minutes counted toward the cycle) and one PROJECTED row per upcoming day start (hours regained, cycle available, with a 34-hour restart). Use for cycle, recap or 'hours back tomorrow' questions.",
  inputSchema: driverIdSchema,
  input: driverIdInput,
  async run({ driver_id }, ctx) {
    const hos = await requireHos(ctx, driver_id);
    const r = hos.result;
    const tz = hos.driver.timezone;
    return {
      label: `Loaded cycle recap for ${driverLabel(hos.driver)}`,
      result: {
        driver: { driver_id: hos.driver.id, code: hos.driver.driverCode, name: hos.driver.fullName },
        timezone: tz,
        as_of: localTs(r.asOf, tz),
        rule: r.cycle.rule,
        limit: dur(r.cycle.limitMin),
        used: dur(r.cycle.usedMin),
        remaining: dur(r.cycle.remainingMin),
        window_days: r.cycle.windowDays,
        last_restart_ended_at: localTs(r.cycle.lastRestartEndedAt, tz),
        recap_actual: r.cycle.recap.map((d) => ({
          date: d.date,
          drive: dur(d.driveMin),
          on_duty_not_driving: dur(d.onDutyNotDrivingMin),
          off_duty: dur(d.offDutyMin),
          sleeper: dur(d.sleeperMin),
          on_duty_total: dur(d.onDutyTotalMin),
          counted_toward_cycle: dur(d.countedOnDutyMin),
          coverage: d.coverage,
          is_today: d.isToday,
          before_restart: d.isBeforeRestart,
        })),
        projection: r.cycle.projection.map((p) => ({
          date: p.date,
          day_starts_at: localTs(p.dayStartsAt, tz),
          hours_regained_at_day_start: dur(p.hoursRegainedAtDayStartMin),
          available_at_day_start: dur(p.availableAtDayStartMin),
          available_with_34h_restart: dur(p.availableWithRestartMin),
          restart_complete_by_day_start: p.restartCompleteByDayStart,
          assumes: "no further on-duty time after now",
        })),
        data_quality: r.dataQuality.map((q) => q.code),
        disclaimer: HOS_DISCLAIMER,
      },
    };
  },
};

const activityInput = z.object({ driver_id: UUID, from: DATE.nullable().optional(), to: DATE.nullable().optional() });
const getDriverActivity: ToolSpec<typeof activityInput> = {
  name: "get_driver_activity",
  startLabel: "Loading driver activity",
  description:
    "A driver's recent activity: per-day duty totals from the engine recap, the effective duty-status events (status changes with local time, location and origin) and the loads picked up or delivered in the range. Dates are carrier days (YYYY-MM-DD) in the driver's home-terminal timezone; only the last 8 carrier days are available. Defaults to the last 7 days. Use to summarize logs or a driver's week.",
  inputSchema: {
    type: "object",
    properties: {
      driver_id: { type: "string", format: "uuid" },
      from: { ...nullableString, description: "First carrier day YYYY-MM-DD, or null for 7 days ago." },
      to: { ...nullableString, description: "Last carrier day YYYY-MM-DD, or null for today." },
    },
    required: ["driver_id", "from", "to"],
    additionalProperties: false,
  },
  input: activityInput,
  async run({ driver_id, from, to }, ctx) {
    const hos = await requireHos(ctx, driver_id);
    const tz = hos.driver.timezone;
    const recap = hos.result.cycle.recap;
    const available = recap.map((d) => d.date);
    let f = from && available.includes(from) ? from : (available.at(-7) ?? available[0] ?? null);
    let t = to && available.includes(to) ? to : (available.at(-1) ?? null);
    if (f && t && t < f) [f, t] = [t, f];
    const days = recap.filter((d) => f !== null && t !== null && d.date >= f && d.date <= t);
    const start = days[0] ? Date.parse(days[0].startsAt) : Number.POSITIVE_INFINITY;
    const end = days.at(-1) ? Date.parse(days.at(-1)!.endsAt) : Number.NEGATIVE_INFINITY;
    const sorted = hos.events.slice().sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    const inRange = sorted.filter((e) => Date.parse(e.startedAt) >= start && Date.parse(e.startedAt) < end);
    const before = sorted.filter((e) => Date.parse(e.startedAt) < start).at(-1);
    const events = (before ? [before, ...inRange] : inRange).slice(-200);
    const loads = (await ctx.data.listDriverLoads(driver_id)).filter((l) => {
      const p = Date.parse(l.pickupAt);
      const dl = Date.parse(l.deliveryAt);
      return (p >= start && p < end) || (dl >= start && dl < end) || (p < start && dl >= end);
    });
    return {
      label: `Loaded activity for ${driverLabel(hos.driver)}`,
      result: {
        driver: { driver_id: hos.driver.id, code: hos.driver.driverCode, name: hos.driver.fullName },
        timezone: tz,
        range: { from: f, to: t, available_from: available[0] ?? null, available_to: available.at(-1) ?? null },
        requested_range_adjusted: Boolean((from && from !== f) || (to && to !== t)),
        days: days.map((d) => ({
          date: d.date,
          drive: dur(d.driveMin),
          on_duty_not_driving: dur(d.onDutyNotDrivingMin),
          off_duty: dur(d.offDutyMin),
          sleeper: dur(d.sleeperMin),
          personal_conveyance: dur(d.personalConveyanceMin),
          yard_move: dur(d.yardMoveMin),
          coverage: d.coverage,
        })),
        events: events.map((e) => ({
          status: e.status,
          started_at: localTs(e.startedAt, tz),
          special_category: e.specialCategory === "none" ? null : e.specialCategory,
          adverse_driving: e.adverseDriving || undefined,
          origin: e.origin,
          location: truncate(e.locationText, 120),
          notes: truncate(e.notes, 160),
          before_range: e === before || undefined,
        })),
        loads: loads.map((l) => ({
          load_id: l.loadId,
          load_number: l.loadNumber,
          status: l.status,
          role: l.role,
          pickup: `${l.pickupCity}, ${l.pickupState} — ${localTs(l.pickupAt, l.pickupTimezone)}`,
          delivery: `${l.deliveryCity}, ${l.deliveryState} — ${localTs(l.deliveryAt, l.deliveryTimezone)}`,
          miles: l.miles,
        })),
        disclaimer: HOS_DISCLAIMER,
      },
    };
  },
};

const feasibilityInput = z.object({ driver_id: UUID, load: z.string().trim().min(1).max(60) });
const checkLoadFeasibility: ToolSpec<typeof feasibilityInput> = {
  name: "check_load_feasibility",
  startLabel: "Checking load feasibility",
  description:
    "Estimates whether a driver can run a load under HOS, from the engine's current clocks, the load miles and the company planning speed: status, estimated drive time, shifts needed, what runs short at pickup, a needed reset, and whether a 30-minute break is needed. Always an ESTIMATE. `load` is the load number (e.g. 'L-10023') or the load id.",
  inputSchema: {
    type: "object",
    properties: {
      driver_id: { type: "string", format: "uuid" },
      load: { type: "string", description: "Load number or load id." },
    },
    required: ["driver_id", "load"],
    additionalProperties: false,
  },
  input: feasibilityInput,
  async run({ driver_id, load }, ctx) {
    const row = UUID.safeParse(load).success
      ? await ctx.data.getLoadById(load)
      : await ctx.data.findLoadByNumber(load);
    if (!row) throw new ToolNotFoundError(`No load "${load}" is visible to you.`);
    const f = await ctx.data.getLoadFeasibility(row, driver_id);
    if (!f) throw new ToolNotFoundError(`No driver with id ${driver_id} is visible to you.`);
    const r = f.result;
    return {
      label: `Checked ${row.loadNumber} for ${f.driverName}`,
      result: {
        estimate: true,
        load_number: row.loadNumber,
        load_id: row.id,
        driver: { driver_id: f.driverId, name: f.driverName },
        timezone: f.timeZone,
        hos_as_of: localTs(f.asOf, f.timeZone),
        hos_headline: f.hosHeadline,
        status: r.status,
        label: r.label,
        reason: r.reason,
        miles: row.miles,
        planning_avg_speed_mph: r.avgSpeedMph,
        estimated_drive_time: dur(r.estimatedDriveMin),
        shifts_needed: r.shiftsNeeded,
        available_driving_now: dur(r.availableNowMin),
        available_before_break_now: dur(r.availableBeforeBreakNowMin),
        cycle_remaining_now: dur(r.cycleRemainingNowMin),
        shift_available_at_pickup: dur(r.shiftAvailableAtPickupMin),
        cycle_available_at_pickup: dur(r.cycleAvailableAtPickupMin),
        limited_by: r.limitedBy,
        break_needed_en_route: r.breakNeeded,
        pickup_time_used: localTs(new Date(r.pickupAt).toISOString(), f.timeZone),
        reset: r.reset ? { kind: r.reset.kind, at: localTs(new Date(r.reset.at).toISOString(), f.timeZone) } : null,
        disclaimer: HOS_DISCLAIMER,
      },
    };
  },
};

const loadNumberInput = z.object({ load_number: z.string().trim().min(1).max(60) });
const getLoadTool: ToolSpec<typeof loadNumberInput> = {
  name: "get_load",
  startLabel: "Loading load",
  description:
    "One load by its load number (e.g. 'L-10023'): status, broker, pickup/delivery facility, city and scheduled/actual times in the stop's timezone, miles, assigned driver, truck and trailer.",
  inputSchema: {
    type: "object",
    properties: { load_number: { type: "string", description: "Load number exactly as shown in the app." } },
    required: ["load_number"],
    additionalProperties: false,
  },
  input: loadNumberInput,
  async run({ load_number }, ctx) {
    const row = await ctx.data.findLoadByNumber(load_number);
    if (!row) throw new ToolNotFoundError(`No load "${load_number}" is visible to you.`);
    return { label: `Opened load ${row.loadNumber}`, result: loadPublic(row, ctx.staff) };
  },
};

const listLoadsInput = z.object({
  query: z.string().trim().max(100).nullable().optional(),
  statuses: z.array(z.enum(LOAD_STATUSES)).max(7).nullable().optional(),
  driver_id: UUID.nullable().optional(),
  pickup_from: DATE.nullable().optional(),
  pickup_to: DATE.nullable().optional(),
  limit: z.number().int().min(1).max(25).nullable().optional(),
});
const listLoadsTool: ToolSpec<typeof listLoadsInput> = {
  name: "list_loads",
  startLabel: "Listing loads",
  description:
    "Lists loads with optional filters: free-text query (load number, broker, city), statuses, current driver, pickup date range (YYYY-MM-DD in the company timezone). Returns at most `limit` (default 10, max 25) rows plus the total count.",
  inputSchema: {
    type: "object",
    properties: {
      query: nullableString,
      statuses: { type: ["array", "null"], items: { type: "string", enum: [...LOAD_STATUSES] } },
      driver_id: { type: ["string", "null"], format: "uuid" },
      pickup_from: nullableString,
      pickup_to: nullableString,
      limit: { type: ["integer", "null"] },
    },
    required: ["query", "statuses", "driver_id", "pickup_from", "pickup_to", "limit"],
    additionalProperties: false,
  },
  input: listLoadsInput,
  async run(input, ctx) {
    const res = await ctx.data.listLoads({
      query: input.query ?? "",
      statuses: input.statuses ?? [],
      driverId: input.driver_id ?? null,
      pickupFrom: input.pickup_from ?? null,
      pickupTo: input.pickup_to ?? null,
      limit: input.limit ?? 10,
    });
    return {
      label: `Listed loads (${res.total})`,
      result: {
        timezone_for_date_filters: res.timeZone,
        total: res.total,
        returned: res.rows.length,
        loads: res.rows.map((l) => {
          const p = loadPublic(l, ctx.staff);
          return {
            load_id: p.load_id,
            load_number: p.load_number,
            status: p.status,
            is_overdue: p.is_overdue,
            pickup: `${p.pickup.city}, ${p.pickup.state} — ${p.pickup.scheduled_at}`,
            delivery: `${p.delivery.city}, ${p.delivery.state} — ${p.delivery.scheduled_at}`,
            miles: p.miles,
            driver: p.driver?.name ?? null,
            truck: p.truck,
          };
        }),
      },
    };
  },
};

const emptyInput = z.object({});
const getFleetSummary: ToolSpec<typeof emptyInput> = {
  name: "get_fleet_summary",
  startLabel: "Loading fleet summary",
  description:
    "Company-wide dashboard numbers: drivers (total, active, available, on duty, driving, sleeper, on break), HOS warnings, active loads, pending and overdue deliveries, loads completed in the last 30 days, open violations, pending log corrections and expiring items.",
  inputSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
  input: emptyInput,
  async run(_input, ctx) {
    const { stats, timeZone } = await ctx.data.getFleetSummary();
    return {
      label: "Loaded fleet summary",
      result: {
        timezone: timeZone,
        generated_at: localTs(stats.generated_at, timeZone),
        drivers: {
          total: stats.total_drivers,
          active: stats.active_drivers,
          available: stats.available_drivers,
          on_duty: stats.drivers_on_duty,
          driving: stats.drivers_driving ?? null,
          on_duty_not_driving: stats.drivers_on_duty_not_driving ?? null,
          sleeper: stats.drivers_sleeper,
          on_break: stats.drivers_on_break,
        },
        hos_warnings: stats.hos_warnings,
        loads: {
          active: stats.active_loads,
          pending_deliveries: stats.pending_deliveries,
          overdue_deliveries: stats.overdue_deliveries ?? null,
          completed_since: stats.completed_since,
          completed_last_30_days: stats.completed_loads_30d,
        },
        compliance: {
          open_violations: stats.open_violations,
          pending_corrections: stats.pending_corrections,
          expiring_items: stats.expiring_items,
        },
      },
    };
  },
};

const documentIdInput = z.object({ document_id: UUID });
const getDocumentAnalysis: ToolSpec<typeof documentIdInput> = {
  name: "get_document_analysis",
  startLabel: "Loading document analysis",
  description:
    "A document's metadata (type, title, linked driver/load/truck, issue and expiry dates, review status) and the latest AI extraction stored for it, if any. Extracted values are suggestions until a person applies them.",
  inputSchema: {
    type: "object",
    properties: { document_id: { type: "string", format: "uuid" } },
    required: ["document_id"],
    additionalProperties: false,
  },
  input: documentIdInput,
  async run({ document_id }, ctx) {
    const doc = await ctx.data.getDocument(document_id);
    if (!doc) throw new ToolNotFoundError(`No document with id ${document_id} is visible to you.`);
    const analysis = await ctx.data.getLatestDocumentAnalysis(document_id);
    let compact: unknown = null;
    if (analysis && analysis !== "unavailable") {
      const json = JSON.stringify(analysis);
      compact = json.length > 6000 ? { truncated: true, json: json.slice(0, 6000) } : analysis;
    }
    return {
      label: `Opened document “${truncate(doc.title, 40)}”`,
      result: {
        document: {
          document_id: doc.id,
          type: doc.documentType,
          title: doc.title,
          file_name: doc.fileName,
          driver: doc.driver?.name ?? null,
          load: doc.load?.number ?? null,
          truck: doc.truck?.unit ?? null,
          trailer: doc.trailer?.unit ?? null,
          issued_on: doc.issuedOn,
          expires_on: doc.expiresOn,
          expiry_state: doc.expiryState,
          days_until_expiry: doc.expiryDaysRemaining,
          review_status: doc.reviewStatus,
          archived: doc.archivedAt !== null,
        },
        analysis:
          analysis === "unavailable"
            ? { available: false, note: "Document analysis is not available in this installation." }
            : analysis === null
              ? { available: true, exists: false, note: "This document has not been analyzed yet." }
              : { available: true, exists: true, latest: compact, note: "AI-extracted values are suggestions; verify against the document." },
      },
    };
  },
};

const complianceInput = z.object({ driver_id: UUID.nullable().optional() });
const listOpenComplianceItems: ToolSpec<typeof complianceInput> = {
  name: "list_open_compliance_items",
  startLabel: "Checking compliance items",
  description:
    "Open compliance items for the fleet or one driver: expired/expiring documents and credentials, open or under-review violations, pending log corrections, and (for Safety/Admin) required documents that are missing. Use for 'what is missing', 'what needs attention' questions.",
  inputSchema: {
    type: "object",
    properties: { driver_id: { type: ["string", "null"], format: "uuid", description: "Driver id, or null for the whole fleet." } },
    required: ["driver_id"],
    additionalProperties: false,
  },
  input: complianceInput,
  async run({ driver_id }, ctx) {
    const driverId = driver_id ?? null;
    const showMissing = can(ctx.staff.role, "safety.access");
    const [exp, violations, corrections, missing, tz] = await Promise.all([
      ctx.data.listComplianceExpirations(),
      ctx.data.listOpenViolations(driverId),
      ctx.data.listPendingCorrections(driverId),
      showMissing ? ctx.data.listMissingDocuments() : Promise.resolve(null),
      ctx.data.getCompanyTimezone(),
    ]);
    const expRows = exp.rows.filter((r) => !driverId || (r.subjectType === "driver" && r.subjectId === driverId));
    const missingRows = missing?.filter((m) => !driverId || (m.subjectType === "driver" && m.subjectId === driverId)) ?? null;
    const cap = <T,>(rows: T[], n = 40) => rows.slice(0, n);
    return {
      label: driverId ? "Checked compliance items for the driver" : "Checked fleet compliance items",
      result: {
        timezone: tz,
        scope: driverId ? { driver_id: driverId } : "fleet",
        expirations: {
          total: expRows.length,
          items: cap(expRows).map((r) => ({
            subject: `${r.subjectType}: ${r.subjectLabel ?? "company"}`,
            item: r.item,
            expires_on: r.expiresOn,
            days_remaining: r.daysRemaining,
            state: r.state,
          })),
        },
        open_violations: {
          total: violations.length,
          items: cap(violations).map((v) => ({
            driver: `${v.driverName} (${v.driverCode})`,
            rule: v.ruleLabel,
            severity: v.severity,
            status: v.status,
            source: v.source,
            occurred_at: localTs(v.occurredAt, tz),
            over_by: dur(v.overByMin),
            provisional: v.provisional,
          })),
        },
        pending_corrections: {
          total: corrections.length,
          items: cap(corrections).map((c) => ({
            driver: `${c.driver.fullName} (${c.driver.driverCode})`,
            kind: c.kind,
            requested_by: c.requestedBy.name,
            requested_at: localTs(c.requestedAt, tz),
            reason: truncate(c.reason, 160),
          })),
          note: "Corrections are reviewed by a person in Logs → Corrections; the assistant cannot approve them.",
        },
        missing_documents: missingRows
          ? {
              total: missingRows.length,
              items: cap(missingRows).map((m) => ({
                subject: `${m.subjectType}: ${m.subjectLabel}`,
                document_type: m.documentType,
                reason: m.reason,
                detail: m.detail,
              })),
            }
          : { available: false, note: "Missing-document checks are available to Safety and Admin." },
      },
    };
  },
};

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const SPECS: readonly ToolSpec<any>[] = [
  searchDrivers,
  getDriverProfile,
  getDriverHosTool,
  getCycleRecap,
  getDriverActivity,
  checkLoadFeasibility,
  getLoadTool,
  listLoadsTool,
  getFleetSummary,
  getDocumentAnalysis,
  listOpenComplianceItems,
];

export const TOOL_NAMES = SPECS.map((s) => s.name);

/** All tools are read-only by construction; the registry carries the flag for tests and audits. */
export const TOOL_REGISTRY: ReadonlyMap<string, { readOnly: true; startLabel: string }> = new Map(
  SPECS.map((s) => [s.name, { readOnly: true as const, startLabel: s.startLabel }]),
);

/**
 * Tool definitions for the Messages API, in a fixed order (stable prompt-cache prefix).
 * `strict: true` keeps inputs schema-valid; `eager_input_streaming` streams the (small)
 * inputs as generated — inputs are validated with zod before any tool runs either way.
 */
export const TOOL_DEFINITIONS: Anthropic.Beta.BetaTool[] = SPECS.map((s) => ({
  name: s.name,
  description: s.description,
  input_schema: s.inputSchema,
  strict: true,
  eager_input_streaming: true,
}));

export function toolStartLabel(name: string): string {
  return TOOL_REGISTRY.get(name)?.startLabel ?? "Running tool";
}

export type ToolExecution =
  | { ok: true; name: string; label: string; content: string; durationMs: number }
  | { ok: false; name: string; label: string; content: string; durationMs: number; errorKind: "invalid_input" | "not_found" | "unknown_tool" | "failed" };

/**
 * Validates and runs one tool call. Never throws: failures become an error result the
 * model can read (`is_error: true`). Unknown names are rejected (no dynamic dispatch).
 */
export async function executeTool(name: string, rawInput: unknown, ctx: ToolContext): Promise<ToolExecution> {
  const started = Date.now();
  const spec = SPECS.find((s) => s.name === name);
  const done = <T extends object>(x: T) => ({ ...x, name, durationMs: Date.now() - started });
  if (!spec) {
    return done({ ok: false as const, label: "Unknown tool", errorKind: "unknown_tool" as const, content: JSON.stringify({ error: `Unknown tool ${name}` }) });
  }
  const parsed = spec.input.safeParse(rawInput ?? {});
  if (!parsed.success) {
    return done({
      ok: false as const,
      label: `${spec.startLabel} — invalid input`,
      errorKind: "invalid_input" as const,
      content: JSON.stringify({
        error: "INVALID_INPUT",
        issues: parsed.error.issues.map((i: { path: PropertyKey[]; message: string }) => `${i.path.map(String).join(".") || "input"}: ${i.message}`),
        received: rawInput,
      }),
    });
  }
  try {
    const { result, label } = await spec.run(parsed.data, ctx);
    return done({ ok: true as const, label, content: JSON.stringify(result) });
  } catch (err) {
    if (err instanceof ToolNotFoundError) {
      return done({ ok: false as const, label: `${spec.startLabel} — not found`, errorKind: "not_found" as const, content: JSON.stringify({ error: "NOT_FOUND", message: err.message }) });
    }
    console.error(`[ai] tool ${name} failed`, err);
    return done({
      ok: false as const,
      label: `${spec.startLabel} — failed`,
      errorKind: "failed" as const,
      content: JSON.stringify({ error: "TOOL_FAILED", message: "The data could not be loaded. Tell the user to try again." }),
    });
  }
}

// ---------------------------------------------------------------------------
// Default data source: the existing (RLS-scoped, read-only) query functions.
// Imported lazily so unit tests can run the registry with a fake data source.
// ---------------------------------------------------------------------------
export function createDefaultToolDataSource(): ToolDataSource {
  return {
    async searchDrivers(query, limit) {
      const { listDrivers, sanitizeSearch } = await import("@/server/queries/drivers");
      const res = await listDrivers({
        q: sanitizeSearch(query),
        page: 1,
        pageSize: limit,
        sort: { id: "name", desc: false },
        scope: "all",
        status: [],
        availability: [],
        activity: [],
        cdl: [],
        dispatcher: [],
      });
      return { rows: res.rows, total: res.total };
    },
    async getDriver(id) {
      return (await import("@/server/queries/drivers")).getDriver(id);
    },
    async getDriverHos(id) {
      return (await import("@/server/queries/hos")).getDriverHos(id);
    },
    async listDriverLoads(id) {
      return (await import("@/server/queries/loads")).listDriverLoads(id);
    },
    async getLoadById(id) {
      return (await import("@/server/queries/loads")).getLoad(id);
    },
    async findLoadByNumber(loadNumber) {
      const { listLoads, sanitizeLoadSearch } = await import("@/server/queries/loads");
      const q = sanitizeLoadSearch(loadNumber);
      if (!q) return null;
      const res = await listLoads({
        q,
        page: 1,
        pageSize: 25,
        sort: { id: "pickup", desc: true },
        scope: "all",
        status: [],
        driver: [],
        from: null,
        to: null,
        deliveredFrom: null,
      });
      const want = loadNumber.trim().toLowerCase();
      return res.rows.find((r) => r.loadNumber.toLowerCase() === want) ?? null;
    },
    async listLoads(f) {
      const { listLoads, sanitizeLoadSearch } = await import("@/server/queries/loads");
      const res = await listLoads({
        q: sanitizeLoadSearch(f.query),
        page: 1,
        pageSize: f.limit,
        sort: { id: "pickup", desc: true },
        scope: "all",
        status: f.statuses,
        driver: f.driverId ? [f.driverId] : [],
        from: f.pickupFrom,
        to: f.pickupTo,
        deliveredFrom: null,
      });
      return { rows: res.rows, total: res.total, timeZone: res.timeZone };
    },
    async getLoadFeasibility(load, driverId) {
      return (await import("@/server/queries/loads")).getLoadFeasibility(load, driverId);
    },
    async getFleetSummary() {
      const { getDashboardStats, getDashboardTimezone } = await import("@/server/queries/dashboard");
      const [{ stats, scope }, timeZone] = await Promise.all([getDashboardStats("all"), getDashboardTimezone()]);
      return { stats, scope, timeZone };
    },
    async listComplianceExpirations() {
      return (await import("@/server/queries/compliance")).listComplianceExpirations("all");
    },
    async listOpenViolations(driverId) {
      return (await import("@/server/queries/violations")).listViolations({
        driverId: driverId ?? undefined,
        statuses: ["open", "under_review"],
        limit: 200,
      });
    },
    async listPendingCorrections(driverId) {
      return (await import("@/server/queries/corrections")).listCorrections({
        driverId: driverId ?? undefined,
        status: "pending",
        limit: 200,
      });
    },
    async listMissingDocuments() {
      return (await import("@/server/queries/safety")).listMissingDocuments();
    },
    async getDocument(id) {
      return (await import("@/server/queries/documents")).getDocumentRow(id);
    },
    async getLatestDocumentAnalysis(documentId) {
      const { createClient } = await import("@/lib/supabase/server");
      const supabase = await createClient();
      const { data, error } = await supabase
        .from("document_analyses")
        .select("id, document_type, status, model, extracted, error_code, created_at")
        .eq("document_id", documentId)
        .eq("status", "completed")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) {
        // Table missing (AI document analysis not installed): PostgREST PGRST205 / Postgres 42P01.
        if (error.code === "PGRST205" || error.code === "42P01") return "unavailable";
        throw new Error(`document_analyses: ${error.message}`);
      }
      return (data as Record<string, unknown> | null) ?? null;
    },
    async getCompanyTimezone() {
      const { getCompanySettings } = await import("@/server/queries/settings");
      return (await getCompanySettings())?.homeTerminalTimezone ?? "America/Chicago";
    },
  };
}
