/**
 * HOS engine types (docs/ARCHITECTURE_PLAN.md §5.1).
 *
 * Inputs mirror the database contract:
 *   - DutyStatus / SpecialCategory  → enums `duty_status`, `special_driving_category`
 *   - HosRulesetConfig              → `company_settings.hos_*` columns
 *   - HosViolation.dbRule           → enum `violation_rule`
 *   - HosViolation.severity         → enum `violation_severity`
 *   - HosResult.alertLevel          → enum `hos_alert_level`
 *
 * All instants are epoch milliseconds (UTC) on input and ISO-8601 UTC strings on
 * output. All durations on output are whole minutes (remaining values are
 * floored, used values are ceiled: conservative).
 */

export type DutyStatus = "off_duty" | "sleeper_berth" | "driving" | "on_duty_not_driving";
export type SpecialCategory = "none" | "personal_conveyance" | "yard_move";
export type HosCycleRule = "us_60_7" | "us_70_8";
export type HosAlertLevel = "ok" | "warning" | "out_of_hours" | "violation";
export type HosClock = "drive" | "shift" | "break" | "cycle";

export interface DutyEventInput {
  id: string;
  status: DutyStatus;
  /** Epoch ms UTC. Callers convert from ISO (`Date.parse`). */
  startedAt: number;
  specialCategory?: SpecialCategory;
  /** Only meaningful on `driving` events (DB check constraint). */
  adverseDriving?: boolean;
}

/** Regulatory limits in minutes. Defaults: `US_PROPERTY_LIMITS`. */
export interface HosLimits {
  /** §395.3(a)(3)(i) — 11 hours driving. */
  driveMin: number;
  /** §395.3(a)(2) — 14-hour window. */
  windowMin: number;
  /** §395.3(a)(3)(ii) — 8 cumulative hours of driving before a break is required. */
  breakAfterDrivingMin: number;
  /** §395.3(a)(3)(ii) — the break: 30 consecutive minutes of non-driving. */
  breakMin: number;
  /** §395.3(a)(1) — 10 consecutive hours off duty (OFF + SB combined). */
  resetMin: number;
  /** §395.3(c) — 34 consecutive hours off duty. */
  restartMin: number;
  /** §395.1(g)(1)(ii) — the long split period: consecutive sleeper berth. */
  splitLongSleeperMin: number;
  /** §395.1(g)(1)(ii) — the short split period: OFF, SB or a combination. */
  splitShortMin: number;
  /** §395.1(g)(1)(ii) — both split periods together. */
  splitTotalMin: number;
  /** §395.1(b)(1) — adverse driving extension of the 11- and 14-hour limits. */
  adverseExtensionMin: number;
}

export interface HosWarnThresholds {
  drive: number;
  shift: number;
  break: number;
  cycle: number;
}

export interface HosRulesetConfig {
  cycle: HosCycleRule;
  /** 'HH:mm' (or 'HH:mm:ss' as Postgres returns `time`): start of the carrier 24-hour period, home-terminal time. */
  dayStartLocalTime: string;
  splitSleeperEnabled: boolean;
  restart34Enabled: boolean;
  /** Requires verification: applied only to shifts that contain a driving event flagged `adverseDriving`. */
  adverseDrivingEnabled: boolean;
  /** Reserved: NOT implemented. Reported in `notApplied` when enabled. */
  shortHaulEnabled: boolean;
  /** Reserved: NOT implemented. Reported in `notApplied` when enabled. */
  bigDay16hEnabled: boolean;
  warnThresholdsMin: HosWarnThresholds;
  /**
   * Test / future-ruleset hook only. Do not expose in the UI. Any override marks
   * `rulesetVersion` with a `+custom` suffix.
   */
  limitsOverride?: Partial<HosLimits>;
}

export interface HosInput {
  /** Effective events (v_duty_events_effective), any order. Should cover ≥ 8 days before `now`. */
  events: readonly DutyEventInput[];
  /** Epoch ms. The engine never reads the clock. */
  now: number;
  /** IANA home-terminal timezone, e.g. 'America/Chicago'. */
  timezone: string;
  config: HosRulesetConfig;
}

export interface Period {
  startedAt: string;
  endedAt: string;
  durationMin: number;
  /** True when the period is still in progress at `now` (its end is `now`). */
  ongoing: boolean;
}

export type SplitSleeperState = "none" | "first_qualified" | "paired";

export interface SplitSleeperInfo {
  state: SplitSleeperState;
  /** The latest completed pair (state 'paired'), or the pending first period (state 'first_qualified'). */
  firstPeriod: Period | null;
  secondPeriod: Period | null;
  /** The most recent completed pair, also when a newer pending period exists. */
  lastPair: { firstPeriod: Period; secondPeriod: Period } | null;
  /**
   * What would complete a pair with the pending period. `anyRestMin`: OFF/SB (or a mix)
   * of at least this length (null when the pending period is not a ≥ 7 h sleeper period);
   * `sleeperMin`: consecutive sleeper berth of at least this length.
   */
  pendingRequirement: { anyRestMin: number | null; sleeperMin: number } | null;
}

export interface ShiftInfo {
  /** Start of the 14-hour calculation (end of the first split period when a pair applies). */
  anchorAt: string | null;
  /** First on-duty moment after the last 10-hour reset. */
  startedAt: string | null;
  drivenMin: number;
  /** Window time counted against the 14 hours (excluded split periods removed). */
  elapsedMin: number;
  /** Split-sleeper time excluded from the 14 hours. */
  excludedMin: number;
  adverseDrivingApplied: boolean;
  driveLimitMin: number;
  windowLimitMin: number;
  splitSleeper: SplitSleeperInfo;
}

export interface DailyRecapRow {
  kind: "actual";
  /** YYYY-MM-DD: the home-terminal date on which this carrier 24-hour period starts. */
  date: string;
  startsAt: string;
  endsAt: string;
  /** 1440, or 1380/1500 on DST transition days. */
  dayLengthMin: number;
  driveMin: number;
  onDutyNotDrivingMin: number;
  offDutyMin: number;
  sleeperMin: number;
  /** Subsets of offDutyMin / onDutyNotDrivingMin. */
  personalConveyanceMin: number;
  yardMoveMin: number;
  onDutyTotalMin: number;
  /** On-duty minutes of this day that count toward the cycle (after the last 34-hour restart). */
  countedOnDutyMin: number;
  /** 'none' when the day is entirely before the first known event, 'partial' when partly. */
  coverage: "full" | "partial" | "none";
  isToday: boolean;
  isBeforeRestart: boolean;
}

export interface CycleProjectionRow {
  kind: "projected";
  /** Assumes no further on-duty time after `now`. */
  assumes: "no_further_on_duty";
  date: string;
  dayStartsAt: string;
  /** On-duty minutes of the day that leaves the window at this day start. */
  hoursRegainedAtDayStartMin: number;
  /** Cycle minutes available at this day start from roll-off alone. */
  availableAtDayStartMin: number;
  /** Same, but counting a 34-hour restart that would be complete by this day start if the driver stays off duty. */
  availableWithRestartMin: number;
  restartCompleteByDayStart: boolean;
}

export interface CycleInfo {
  rule: HosCycleRule;
  limitMin: number;
  windowDays: number;
  usedMin: number;
  remainingMin: number;
  windowStart: string;
  /** End of the latest completed 34-hour restart (start + 34 h when a restart is still in progress). */
  lastRestartEndedAt: string | null;
  recap: DailyRecapRow[];
  projection: CycleProjectionRow[];
}

export interface Restart34Tracker {
  enabled: boolean;
  /** Resting now (OFF/SB) — the rest in progress counts toward 10 h and 34 h. */
  resting: boolean;
  restStartedAt: string | null;
  restElapsedMin: number;
  tenHourRemainingMin: number;
  restart34RemainingMin: number | null;
  tenHourResetAt: string | null;
  restart34At: string | null;
  lastCompletedAt: string | null;
}

export type HosViolationRule = "DRIVE_11" | "WINDOW_14" | "BREAK_30" | "CYCLE_60_7" | "CYCLE_70_8";
export type HosViolationDbRule =
  | "hos_11_hour_driving"
  | "hos_14_hour_window"
  | "hos_30_min_break"
  | "hos_60_7_cycle"
  | "hos_70_8_cycle";
export type HosSeverity = "low" | "medium" | "high" | "critical";

export interface HosViolation {
  rule: HosViolationRule;
  dbRule: HosViolationDbRule;
  cfr: string;
  severity: HosSeverity;
  startedAt: string;
  endedAt: string;
  /** Driving minutes past the limit (ceil). */
  overByMin: number;
  eventIds: string[];
  /** The violating driving is still in progress at `now`. */
  ongoing: boolean;
  /**
   * WINDOW_14 only: a pending split-sleeper period could still pair and exclude time
   * from the 14 hours, which would cancel this interval. Re-evaluate later.
   */
  provisional: boolean;
}

export type HosWarningCode =
  | "DRIVE_LOW"
  | "SHIFT_LOW"
  | "BREAK_LOW"
  | "CYCLE_LOW"
  | "ADVERSE_DRIVING_APPLIED"
  | "ADVERSE_FLAG_IGNORED"
  | "SPLIT_SLEEPER_PENDING"
  | "PERSONAL_CONVEYANCE_USED"
  | "YARD_MOVE_USED"
  | "CYCLE_UNVERIFIED";

export interface HosWarning {
  code: HosWarningCode;
  kind: "threshold" | "review" | "info" | "data";
  clock?: HosClock;
  remainingMin?: number;
  thresholdMin?: number;
  message: string;
}

export type DataQualityCode =
  | "insufficient_history"
  | "unknown_initial_status"
  | "future_event"
  | "invalid_event"
  | "duplicate_event_id"
  | "conflicting_duplicate_id"
  | "duplicate_timestamp"
  | "collapsed_duplicate_status"
  | "inconsistent_special_category"
  | "adverse_flag_on_non_driving"
  | "invalid_timezone"
  | "invalid_day_start"
  /** Not emitted by computeHos: added by the service layer (src/server/services/hos-window.ts). */
  | "log_possibly_incomplete";

export interface DataQualityIssue {
  code: DataQualityCode;
  severity: "info" | "warning" | "error";
  message: string;
  eventIds: string[];
}

export interface HosAssumption {
  code: string;
  category: "scope" | "assumption" | "configuration" | "not_implemented" | "out_of_scope" | "disclaimer";
  requiresVerification: boolean;
  text: string;
}

export type ExplainCode =
  | "DISCLAIMER"
  | "NO_DATA"
  | "CAN_DRIVE"
  | "DRIVE_LIMIT_REACHED"
  | "SHIFT_EXPIRED"
  | "BREAK_REQUIRED"
  | "CYCLE_EXHAUSTED"
  | "CLOCK_LOW"
  | "RESTING"
  | "RESET_COMPLETE"
  | "RESTART_COMPLETE"
  | "SPLIT_PAIRED"
  | "SPLIT_PENDING"
  | "ADVERSE_APPLIED"
  | "ADVERSE_IGNORED"
  | "VIOLATION"
  | "CYCLE_REGAIN"
  | "EARLIEST_DRIVE"
  | "DATA_QUALITY"
  | "NOT_APPLIED";

export interface ExplainReason {
  code: ExplainCode;
  severity: "info" | "warning" | "critical";
  /** Human-readable sentence, deterministic for a given result. */
  text: string;
  clock?: HosClock;
  at?: string;
  minutes?: number;
  cfr?: string;
}

export interface HosExplanation {
  headline: string;
  reasons: ExplainReason[];
}

export interface HosResult {
  rulesetVersion: string;
  /** Hash of events + config + timezone + ruleset version (not `now`; pair it with `asOf`). */
  inputHash: string;
  asOf: string;
  timezone: string;
  currentStatus: DutyStatus | null;
  currentStatusSince: string | null;
  currentSpecialCategory: SpecialCategory | null;
  canDrive: boolean;
  limitingFactor: HosClock | null;
  alertLevel: HosAlertLevel;
  clocks: {
    driveRemainingMin: number;
    shiftRemainingMin: number;
    breakRemainingMin: number;
    cycleRemainingMin: number;
    availableDrivingNowMin: number;
    availableBeforeBreakMin: number;
  };
  timestamps: {
    shiftStartedAt: string | null;
    shiftEndsAt: string | null;
    breakRequiredAt: string | null;
    cycleExhaustedAt: string | null;
    tenHourResetAt: string | null;
    restart34At: string | null;
    earliestDriveAt: string | null;
  };
  /** Minutes from `now` to each timestamp (0 when it is in the past, null when the timestamp is null). */
  untilMin: {
    breakRequired: number | null;
    shiftEnds: number | null;
    cycleExhausted: number | null;
    tenHourReset: number | null;
    restart34: number | null;
    earliestDrive: number | null;
  };
  /**
   * The next reset milestone reachable by resting from now (continuing the current rest
   * if resting): the 10-hour reset, else the 34-hour restart; null when both are reached
   * (or there is no data).
   */
  nextReset: { kind: "10h_reset" | "34h_restart"; at: string } | null;
  /** Clocks at 0 that block driving now (empty when the driver can drive). */
  blockers: HosClock[];
  shift: ShiftInfo;
  cycle: CycleInfo;
  restart34: Restart34Tracker;
  violations: HosViolation[];
  warnings: HosWarning[];
  dataQuality: DataQualityIssue[];
  assumptions: readonly HosAssumption[];
  notApplied: string[];
  explain: HosExplanation;
}
