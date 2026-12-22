import type {
  HosCycleRule,
  HosLimits,
  HosRulesetConfig,
  HosSeverity,
  HosViolationDbRule,
  HosViolationRule,
} from "./types";

/** Bump when any rule, rounding or output semantics change (stored on every snapshot). */
export const HOS_RULESET_VERSION = "us-property-2020.1";

export const MS_PER_MIN = 60_000;

/** 49 CFR 395 property-carrying limits (2020 final rule), in minutes. */
export const US_PROPERTY_LIMITS: Readonly<HosLimits> = Object.freeze({
  driveMin: 11 * 60,
  windowMin: 14 * 60,
  breakAfterDrivingMin: 8 * 60,
  breakMin: 30,
  resetMin: 10 * 60,
  restartMin: 34 * 60,
  splitLongSleeperMin: 7 * 60,
  splitShortMin: 2 * 60,
  splitTotalMin: 10 * 60,
  adverseExtensionMin: 2 * 60,
});

export interface CycleRuleDef {
  limitMin: number;
  windowDays: number;
  violation: Extract<HosViolationRule, "CYCLE_60_7" | "CYCLE_70_8">;
}

export const CYCLE_RULES: Readonly<Record<HosCycleRule, CycleRuleDef>> = Object.freeze({
  us_60_7: { limitMin: 60 * 60, windowDays: 7, violation: "CYCLE_60_7" },
  us_70_8: { limitMin: 70 * 60, windowDays: 8, violation: "CYCLE_70_8" },
});

/** Violations are reported for driving that ended within this many minutes before `now`. */
export const VIOLATION_LOOKBACK_MIN = 8 * 24 * 60;

/** History shorter than this before `now` (without a known 34 h restart) is flagged. */
export const REQUIRED_HISTORY_MIN = 8 * 24 * 60;

/**
 * CFR references. Paragraph-level citations must be verified before release
 * (assumption CFR_CITATIONS).
 */
export const CFR = Object.freeze({
  RESET_10: "49 CFR 395.3(a)(1)",
  WINDOW_14: "49 CFR 395.3(a)(2)",
  DRIVE_11: "49 CFR 395.3(a)(3)(i)",
  BREAK_30: "49 CFR 395.3(a)(3)(ii)",
  CYCLE_60_7: "49 CFR 395.3(b)(1)",
  CYCLE_70_8: "49 CFR 395.3(b)(2)",
  RESTART_34: "49 CFR 395.3(c)",
  SPLIT_SLEEPER: "49 CFR 395.1(g)(1)(ii)",
  ADVERSE: "49 CFR 395.1(b)(1)",
  SHORT_HAUL: "49 CFR 395.1(e)(1)",
  BIG_DAY: "49 CFR 395.1(o)",
  ELD: "49 CFR 395 Subpart B",
});

export const VIOLATION_CFR: Readonly<Record<HosViolationRule, string>> = Object.freeze({
  DRIVE_11: CFR.DRIVE_11,
  WINDOW_14: CFR.WINDOW_14,
  BREAK_30: CFR.BREAK_30,
  CYCLE_60_7: CFR.CYCLE_60_7,
  CYCLE_70_8: CFR.CYCLE_70_8,
});

/** Engine rule → `violation_rule` enum value. */
export const VIOLATION_RULE_DB: Readonly<Record<HosViolationRule, HosViolationDbRule>> = Object.freeze({
  DRIVE_11: "hos_11_hour_driving",
  WINDOW_14: "hos_14_hour_window",
  BREAK_30: "hos_30_min_break",
  CYCLE_60_7: "hos_60_7_cycle",
  CYCLE_70_8: "hos_70_8_cycle",
});

/**
 * Operational triage only (not a regulatory classification): severity by driving
 * minutes past the limit. Upper bounds are inclusive.
 */
export const SEVERITY_BANDS: ReadonlyArray<{ maxOverByMin: number; severity: HosSeverity }> = Object.freeze([
  { maxOverByMin: 15, severity: "low" },
  { maxOverByMin: 60, severity: "medium" },
  { maxOverByMin: 180, severity: "high" },
  { maxOverByMin: Number.POSITIVE_INFINITY, severity: "critical" },
]);

export function severityFor(overByMin: number): HosSeverity {
  return SEVERITY_BANDS.find((band) => overByMin <= band.maxOverByMin)?.severity ?? "critical";
}

/** Mirrors the `company_settings` column defaults. */
export const DEFAULT_HOS_CONFIG: Readonly<HosRulesetConfig> = Object.freeze({
  cycle: "us_70_8",
  dayStartLocalTime: "00:00",
  splitSleeperEnabled: true,
  restart34Enabled: true,
  adverseDrivingEnabled: false,
  shortHaulEnabled: false,
  bigDay16hEnabled: false,
  warnThresholdsMin: Object.freeze({ drive: 60, shift: 60, break: 30, cycle: 120 }),
});

/** Identifiers listed in `HosResult.notApplied` when the matching toggle is on. */
export const NOT_APPLIED = Object.freeze({
  SHORT_HAUL: "short_haul_150_air_mile",
  BIG_DAY: "big_day_16h",
});
