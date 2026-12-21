/**
 * computeHos — the deterministic HOS engine entry point (ARCHITECTURE_PLAN §5).
 * Pure and total: never reads the clock or the environment, never throws on data
 * (problems are reported in `dataQuality`). Throws only on a non-finite `now`.
 */
import { ASSUMPTIONS } from "./assumptions";
import {
  CYCLE_RULES,
  DEFAULT_HOS_CONFIG,
  HOS_RULESET_VERSION,
  MS_PER_MIN,
  NOT_APPLIED,
  REQUIRED_HISTORY_MIN,
  US_PROPERTY_LIMITS,
  VIOLATION_LOOKBACK_MIN,
} from "./constants";
import { cycleContext, cycleExhaustedAt, cycleUsedAt, dailyRecap, windowStartAt } from "./cycle";
import { explainHos } from "./explain";
import { hashHosInput } from "./hash";
import { isRest, normalizeEvents } from "./normalize";
import { cycleProjection, firstCycleAvailableAt } from "./projection";
import { buildTimeline, lastRestartEndAt, type Interval, type RestBlock } from "./rest-periods";
import { breakAt, shiftAt } from "./shift";
import { ceilMin, floorMin, isValidTimeZone, makeCalendar, parseDayStart, toIso } from "./time";
import type {
  DataQualityIssue,
  HosClock,
  HosCycleRule,
  HosInput,
  HosLimits,
  HosResult,
  HosRulesetConfig,
  HosWarning,
  Period,
  SplitSleeperInfo,
} from "./types";
import { replayViolations } from "./violations";

const CLOCK_ORDER: HosClock[] = ["drive", "shift", "break", "cycle"];

function resolveConfig(config: HosRulesetConfig | undefined): HosRulesetConfig {
  const c = { ...DEFAULT_HOS_CONFIG, ...(config ?? {}) };
  const cycle: HosCycleRule = c.cycle in CYCLE_RULES ? c.cycle : "us_70_8";
  return {
    ...c,
    cycle,
    warnThresholdsMin: { ...DEFAULT_HOS_CONFIG.warnThresholdsMin, ...(c.warnThresholdsMin ?? {}) },
  };
}

function toPeriod(iv: Interval, now: number, resting: boolean): Period {
  return {
    startedAt: toIso(iv.start),
    endedAt: toIso(iv.end),
    durationMin: floorMin(iv.end - iv.start),
    ongoing: resting && iv.end === now,
  };
}

export function computeHos(input: HosInput): HosResult {
  const now = input.now;
  if (typeof now !== "number" || !Number.isFinite(now)) {
    throw new RangeError("computeHos: `now` must be a finite epoch-millisecond number");
  }
  const dataQuality: DataQualityIssue[] = [];
  const config = resolveConfig(input.config);

  let timezone = input.timezone;
  if (!isValidTimeZone(timezone)) {
    dataQuality.push({
      code: "invalid_timezone",
      severity: "error",
      message: `Unknown timezone "${String(timezone)}"; UTC was used for day boundaries.`,
      eventIds: [],
    });
    timezone = "UTC";
  }
  let dayStartMinutes = parseDayStart(config.dayStartLocalTime);
  if (dayStartMinutes === null) {
    dataQuality.push({
      code: "invalid_day_start",
      severity: "error",
      message: `Invalid day start "${String(config.dayStartLocalTime)}"; midnight was used.`,
      eventIds: [],
    });
    dayStartMinutes = 0;
  }

  const override = config.limitsOverride;
  const hasOverride = !!override && Object.keys(override).length > 0;
  const limits: HosLimits = { ...US_PROPERTY_LIMITS, ...(override ?? {}) };
  const rulesetVersion = hasOverride ? `${HOS_RULESET_VERSION}+custom` : HOS_RULESET_VERSION;
  const M = (min: number) => min * MS_PER_MIN;

  // 1–2. Normalize and build the timeline.
  const log = normalizeEvents(input.events ?? [], now);
  dataQuality.push(...log.issues);
  const tl = buildTimeline(log.segments, now, limits, {
    splitSleeperEnabled: config.splitSleeperEnabled,
    restart34Enabled: config.restart34Enabled,
  });
  const cal = makeCalendar(timezone, dayStartMinutes);
  const cyc = cycleContext(tl, cal, config.cycle);
  const hasData = log.segments.length > 0;
  const lastSeg = log.segments[log.segments.length - 1];
  const resting = !!lastSeg && isRest(lastSeg.status);
  const currentRest: RestBlock | null = resting ? tl.restBlocks[tl.restBlocks.length - 1] : null;
  const restStart = currentRest ? currentRest.start : now;
  const restElapsedMs = now - restStart;

  // 3. Shift (11/14) state at now.
  const st = shiftAt(tl, now, config.adverseDrivingEnabled);
  const shiftStarted = hasData && !(currentRest && currentRest.isReset);

  // 4. Break.
  const br = breakAt(tl, now);
  const breakAfterMs = M(limits.breakAfterDrivingMin);

  // 5. Cycle.
  const cycleUsedMs = cycleUsedAt(cyc, now);
  const restartEnd = lastRestartEndAt(tl, now);

  const driveRemainingMs = st.driveLimitMs - st.drivenMs;
  const shiftRemainingMs = st.windowLimitMs - st.elapsedMs;
  const breakRemainingMs = breakAfterMs - br.counterMs;
  const cycleRemainingMs = cyc.limitMs - cycleUsedMs;

  const clocksMin = {
    drive: floorMin(driveRemainingMs),
    shift: floorMin(shiftRemainingMs),
    break: floorMin(breakRemainingMs),
    cycle: Math.max(0, floorMin(cyc.limitMs) - ceilMin(cycleUsedMs)),
  };
  const availableDrivingNowMin = Math.min(clocksMin.drive, clocksMin.shift, clocksMin.cycle);
  const availableBeforeBreakMin = Math.min(availableDrivingNowMin, clocksMin.break);
  const canDrive = availableBeforeBreakMin > 0;
  const limitingFactor: HosClock = CLOCK_ORDER.reduce((best, c) => (clocksMin[c] < clocksMin[best] ? c : best), CLOCK_ORDER[0]);
  const blockers = CLOCK_ORDER.filter((c) => clocksMin[c] === 0);

  // Timestamps.
  const tenHourResetAt = hasData ? restStart + M(limits.resetMin) : null;
  const restart34At = hasData && config.restart34Enabled ? restStart + M(limits.restartMin) : null;
  const shiftEndsAt = shiftStarted ? (st.anchor as number) + st.excludedMs + st.windowLimitMs : null;
  const breakRequiredAt = now + Math.max(0, breakRemainingMs);
  const exhaustedAt = cycleExhaustedAt(cyc);

  const projection = cycleProjection(cyc, { restartEnabled: config.restart34Enabled, restStart });
  let earliestDriveAt: number | null = null;
  if (!canDrive) {
    const candidates: number[] = [];
    if (clocksMin.drive === 0 || clocksMin.shift === 0) candidates.push(tenHourResetAt ?? now);
    if (clocksMin.break === 0) {
      const lastRun = tl.nonDrivingRuns[tl.nonDrivingRuns.length - 1];
      const breakStart = lastSeg && lastSeg.status !== "driving" && lastRun ? lastRun.start : now;
      candidates.push(breakStart + M(limits.breakMin));
    }
    if (clocksMin.cycle === 0) {
      const options = [firstCycleAvailableAt(projection), restart34At].filter((x): x is number => x !== null);
      // Roll-off always frees hours within the window length, so options is never empty.
      candidates.push(Math.min(...options));
    }
    earliestDriveAt = Math.max(now, ...candidates);
  }

  let nextReset: HosResult["nextReset"] = null;
  if (hasData && tenHourResetAt !== null) {
    if (restElapsedMs < M(limits.resetMin)) nextReset = { kind: "10h_reset", at: toIso(tenHourResetAt) };
    else if (restart34At !== null && restElapsedMs < M(limits.restartMin)) nextReset = { kind: "34h_restart", at: toIso(restart34At) };
  }

  const until = (t: number | null) => (t === null ? null : floorMin(t - now));

  // Split-sleeper info.
  const lastPair = st.latestPair
    ? { firstPeriod: toPeriod(st.latestPair.first, now, resting), secondPeriod: toPeriod(st.latestPair.second, now, resting) }
    : null;
  let splitSleeper: SplitSleeperInfo;
  if (st.pending) {
    const p = st.pending;
    const blockMin = floorMin(p.durationMs);
    const sbMin = p.sbRun ? floorMin(p.sbRun.end - p.sbRun.start) : 0;
    splitSleeper = {
      state: "first_qualified",
      firstPeriod: toPeriod(p, now, resting),
      secondPeriod: null,
      lastPair,
      pendingRequirement: {
        anyRestMin:
          sbMin >= limits.splitLongSleeperMin ? Math.max(limits.splitShortMin, limits.splitTotalMin - sbMin) : null,
        sleeperMin: Math.max(limits.splitLongSleeperMin, limits.splitTotalMin - blockMin),
      },
    };
  } else if (lastPair) {
    splitSleeper = { state: "paired", ...lastPair, lastPair, pendingRequirement: null };
  } else {
    splitSleeper = { state: "none", firstPeriod: null, secondPeriod: null, lastPair: null, pendingRequirement: null };
  }

  // 6. Violations.
  const violations = replayViolations(tl, cyc, {
    adverseEnabled: config.adverseDrivingEnabled,
    pendingSplitEnd: st.pending ? st.pending.end : null,
    currentShiftStart: shiftStarted ? st.start : null,
  });

  // Data quality: history coverage.
  const historyShort = !hasData || (tl.firstStart as number) > now - M(REQUIRED_HISTORY_MIN);
  if (historyShort) {
    dataQuality.push({
      code: "unknown_initial_status",
      severity: "info",
      message: hasData
        ? `Status before the first event (${toIso(tl.firstStart as number)}) is unknown and was treated as off duty.`
        : "No duty events: status is unknown and was treated as off duty.",
      eventIds: [],
    });
    if (restartEnd === null) {
      dataQuality.push({
        code: "insufficient_history",
        severity: "warning",
        message: `Less than ${REQUIRED_HISTORY_MIN / 60 / 24} days of history and no 34-hour restart on record: cycle hours are unverified.`,
        eventIds: [],
      });
    }
  }
  const insufficientHistory = dataQuality.some((d) => d.code === "insufficient_history");

  // Warnings.
  const warnings: HosWarning[] = [];
  const thresholdCodes = { drive: "DRIVE_LOW", shift: "SHIFT_LOW", break: "BREAK_LOW", cycle: "CYCLE_LOW" } as const;
  const clockNames = { drive: "Driving", shift: "14-hour window", break: "Time until a 30-minute break", cycle: "Cycle" };
  for (const c of CLOCK_ORDER) {
    const thr = config.warnThresholdsMin[c];
    if (clocksMin[c] > 0 && clocksMin[c] <= thr) {
      warnings.push({
        code: thresholdCodes[c],
        kind: "threshold",
        clock: c,
        remainingMin: clocksMin[c],
        thresholdMin: thr,
        message: `${clockNames[c]}: ${clocksMin[c]} min remaining (threshold ${thr} min).`,
      });
    }
  }
  const lookbackStart = now - M(VIOLATION_LOOKBACK_MIN);
  const recent = log.segments.filter((s) => s.end > lookbackStart);
  if (st.adverse) {
    warnings.push({
      code: "ADVERSE_DRIVING_APPLIED",
      kind: "review",
      message: "Adverse driving conditions extended the 11- and 14-hour limits by 2 hours this shift. Safety must review.",
    });
  }
  if (!config.adverseDrivingEnabled && recent.some((s) => s.adverse)) {
    warnings.push({
      code: "ADVERSE_FLAG_IGNORED",
      kind: "review",
      message: "Driving events are flagged as adverse conditions, but the adverse-driving exception is disabled; the flag was ignored.",
    });
  }
  if (splitSleeper.state === "first_qualified") {
    warnings.push({
      code: "SPLIT_SLEEPER_PENDING",
      kind: "info",
      message: "A rest period could become the first half of a split-sleeper pair; clocks stay conservative until it is paired.",
    });
  }
  if (recent.some((s) => s.special === "personal_conveyance")) {
    warnings.push({ code: "PERSONAL_CONVEYANCE_USED", kind: "review", message: "Personal conveyance was used in the last 8 days (counted as off duty). Safety review item." });
  }
  if (recent.some((s) => s.special === "yard_move")) {
    warnings.push({ code: "YARD_MOVE_USED", kind: "review", message: "Yard moves were recorded in the last 8 days (counted as on duty not driving). Safety review item." });
  }
  if (insufficientHistory) {
    warnings.push({ code: "CYCLE_UNVERIFIED", kind: "data", message: "Cycle hours are unverified: not enough history before the first event." });
  }

  // 7. Alert level.
  const cycleWindowStart = windowStartAt(cyc, now);
  const relevantFrom = Math.min(cycleWindowStart, shiftStarted ? (st.start as number) : Number.POSITIVE_INFINITY);
  const alertLevel: HosResult["alertLevel"] = violations.some((v) => Date.parse(v.endedAt) > relevantFrom)
    ? "violation"
    : !canDrive
      ? "out_of_hours"
      : warnings.some((w) => w.kind === "threshold")
        ? "warning"
        : "ok";

  const notApplied: string[] = [];
  if (config.shortHaulEnabled) notApplied.push(NOT_APPLIED.SHORT_HAUL);
  if (config.bigDay16hEnabled) notApplied.push(NOT_APPLIED.BIG_DAY);

  const lastCompletedRestart =
    restartEnd === null ? null : currentRest && currentRest.isRestart ? currentRest.start + M(limits.restartMin) : restartEnd;

  const base: Omit<HosResult, "explain"> = {
    rulesetVersion,
    inputHash: hashHosInput({ events: input.events ?? [], timezone: input.timezone, config: input.config }),
    asOf: toIso(now),
    timezone,
    currentStatus: lastSeg ? lastSeg.status : null,
    currentStatusSince: lastSeg ? toIso(lastSeg.start) : null,
    currentSpecialCategory: lastSeg ? lastSeg.special : null,
    canDrive,
    limitingFactor: hasData ? limitingFactor : null,
    alertLevel,
    clocks: {
      driveRemainingMin: clocksMin.drive,
      shiftRemainingMin: clocksMin.shift,
      breakRemainingMin: clocksMin.break,
      cycleRemainingMin: clocksMin.cycle,
      availableDrivingNowMin,
      availableBeforeBreakMin,
    },
    timestamps: {
      shiftStartedAt: shiftStarted ? toIso(st.start as number) : null,
      shiftEndsAt: shiftEndsAt === null ? null : toIso(shiftEndsAt),
      breakRequiredAt: toIso(breakRequiredAt),
      cycleExhaustedAt: toIso(exhaustedAt),
      tenHourResetAt: tenHourResetAt === null ? null : toIso(tenHourResetAt),
      restart34At: restart34At === null ? null : toIso(restart34At),
      earliestDriveAt: earliestDriveAt === null ? null : toIso(earliestDriveAt),
    },
    untilMin: {
      breakRequired: until(breakRequiredAt),
      shiftEnds: until(shiftEndsAt),
      cycleExhausted: until(exhaustedAt),
      tenHourReset: until(tenHourResetAt),
      restart34: until(restart34At),
      earliestDrive: until(earliestDriveAt),
    },
    nextReset,
    blockers,
    shift: {
      anchorAt: shiftStarted ? toIso(st.anchor as number) : null,
      startedAt: shiftStarted ? toIso(st.start as number) : null,
      drivenMin: ceilMin(st.drivenMs),
      elapsedMin: ceilMin(st.elapsedMs),
      excludedMin: floorMin(st.excludedMs),
      adverseDrivingApplied: st.adverse,
      driveLimitMin: st.driveLimitMs / MS_PER_MIN,
      windowLimitMin: st.windowLimitMs / MS_PER_MIN,
      splitSleeper,
    },
    cycle: {
      rule: config.cycle,
      limitMin: CYCLE_RULES[config.cycle].limitMin,
      windowDays: cyc.windowDays,
      usedMin: ceilMin(cycleUsedMs),
      remainingMin: clocksMin.cycle,
      windowStart: toIso(cycleWindowStart),
      lastRestartEndedAt: lastCompletedRestart === null ? null : toIso(lastCompletedRestart),
      recap: dailyRecap(cyc),
      projection,
    },
    restart34: {
      enabled: config.restart34Enabled,
      resting,
      restStartedAt: resting ? toIso(restStart) : null,
      restElapsedMin: resting ? floorMin(restElapsedMs) : 0,
      tenHourRemainingMin: resting ? floorMin(M(limits.resetMin) - restElapsedMs) : limits.resetMin,
      restart34RemainingMin: config.restart34Enabled
        ? resting
          ? floorMin(M(limits.restartMin) - restElapsedMs)
          : limits.restartMin
        : null,
      tenHourResetAt: tenHourResetAt === null ? null : toIso(tenHourResetAt),
      restart34At: restart34At === null ? null : toIso(restart34At),
      lastCompletedAt: lastCompletedRestart === null ? null : toIso(lastCompletedRestart),
    },
    violations,
    warnings,
    dataQuality,
    assumptions: ASSUMPTIONS,
    notApplied,
  };
  return { ...base, explain: explainHos(base) };
}
