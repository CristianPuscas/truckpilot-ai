import type { HosAssumption } from "./types";

/**
 * Every assumption, exception and item needing verification
 * (docs/ARCHITECTURE_PLAN.md §5.4). Versioned with HOS_RULESET_VERSION; shown in the
 * UI "HOS assumptions" drawer and handed to the AI assistant verbatim.
 */
export const HOS_DISCLAIMER =
  "Calculations are an operational aid and have not been independently validated for regulatory compliance. TruckPilot AI is not a registered ELD (49 CFR 395 Subpart B).";

export const ASSUMPTIONS: readonly HosAssumption[] = Object.freeze([
  {
    code: "NOT_AN_ELD",
    category: "disclaimer",
    requiresVerification: true,
    text: `${HOS_DISCLAIMER} Results are not a legal compliance determination until independently validated.`,
  },
  {
    code: "PROPERTY_CARRYING_ONLY",
    category: "scope",
    requiresVerification: false,
    text: "Rules for property-carrying CMV drivers only (49 CFR 395.3). Passenger-carrying rules (395.5) are not covered.",
  },
  {
    code: "DAY_START",
    category: "configuration",
    requiresVerification: true,
    text: "Cycle days are carrier 24-hour periods starting at the configured local time (default midnight) in the driver's home-terminal timezone. A day start inside a DST gap moves to the first valid local time after it. Verify per carrier.",
  },
  {
    code: "CYCLE_RULE",
    category: "configuration",
    requiresVerification: true,
    text: "The carrier is assumed to operate every day of the week: 70 hours / 8 days by default, 60 hours / 7 days selectable. Verify per carrier.",
  },
  {
    code: "OFF_SB_COMBINE",
    category: "assumption",
    requiresVerification: true,
    text: "Off-duty and sleeper-berth time combine (consecutively) toward the 10-hour reset and the 34-hour restart.",
  },
  {
    code: "BREAK_2020",
    category: "assumption",
    requiresVerification: false,
    text: "30-minute break (2020 rule): required after 8 cumulative hours of driving; satisfied by any 30 consecutive minutes of non-driving status (off duty, sleeper berth, on duty not driving, or a combination). Shorter interruptions do not add up.",
  },
  {
    code: "WINDOW_NOT_EXTENDED",
    category: "assumption",
    requiresVerification: false,
    text: "Off-duty and on-duty breaks do not extend the 14-hour window; only qualifying split-sleeper periods are excluded from it. Only driving after a limit is a violation; on-duty work after the 14th hour is not.",
  },
  {
    code: "SPLIT_SLEEPER_PAIRING",
    category: "assumption",
    requiresVerification: true,
    text: "Split sleeper (2020 rule): a period of at least 7 consecutive hours in the sleeper berth plus a separate period of at least 2 hours off duty, sleeper berth or a combination, totalling at least 10 hours, in either order. Only adjacent qualifying periods (rest periods of 2 h or more since the last 10-hour reset) are paired; pairs chain. The long period counts only its consecutive sleeper-berth part. Neither period counts against the 14 hours and limits are recalculated from the end of the first period. A 10-hour reset is never used as a split period. Verify against the FMCSA split-sleeper guidance examples.",
  },
  {
    code: "SPLIT_PENDING_CONSERVATIVE",
    category: "assumption",
    requiresVerification: true,
    text: "Until a split pair is complete, current clocks use the normal calculation (the pending period is not excluded). This is conservative. Past driving is evaluated with every pair known at the time of calculation; a 14-hour violation that a pending period could still cure is marked provisional.",
  },
  {
    code: "RESTART_34",
    category: "assumption",
    requiresVerification: false,
    text: "A 34-hour restart is any 34 or more consecutive hours off duty / sleeper berth and sets cycle hours to zero at its end. The suspended 2013 provisions (two 1–5 a.m. periods, once per 168 hours) are not applied.",
  },
  {
    code: "ADVERSE_DRIVING",
    category: "configuration",
    requiresVerification: true,
    text: "Adverse driving conditions (395.1(b)(1)): when enabled, the 11- and 14-hour limits are extended by up to 2 hours for a shift that contains a driving event manually flagged as adverse. The engine does not judge whether conditions qualified; Safety must review every use.",
  },
  {
    code: "SHORT_HAUL_NOT_IMPLEMENTED",
    category: "not_implemented",
    requiresVerification: true,
    text: "Short-haul 150 air-mile exception (395.1(e)(1)) and the 16-hour big-day exception (395.1(o)) are reserved toggles, not implemented; when enabled they are listed in notApplied and calculations are unchanged.",
  },
  {
    code: "OTHER_EXCEPTIONS_OUT_OF_SCOPE",
    category: "out_of_scope",
    requiresVerification: false,
    text: "Out of scope: agricultural (395.1(k)), oilfield and construction/ground-water drilling 24-hour restarts (395.1(d)), Alaska/Hawaii (395.1(h)/(i)), emergency relief (390.23), and state intrastate variations.",
  },
  {
    code: "PC_YM_TRUSTED",
    category: "assumption",
    requiresVerification: true,
    text: "Personal conveyance is counted as off duty and yard moves as on duty not driving, as entered. Whether each use was legitimate is a Safety review item.",
  },
  {
    code: "TEAM_PASSENGER_SEAT",
    category: "not_implemented",
    requiresVerification: true,
    text: "Team driving: each driver's log is calculated on its own. The provision allowing up to 2 hours in the passenger seat as off duty is not implemented; passenger-seat time is treated as entered.",
  },
  {
    code: "UNKNOWN_INITIAL_STATUS",
    category: "assumption",
    requiresVerification: false,
    text: "The status before the first known event is unknown. For the 11/14-hour and break clocks it is treated as off duty (the first event starts a fresh shift); it is not treated as a 34-hour restart, and on-duty hours before the first event are unknown (counted as zero). Such results are flagged insufficient_history and cycle numbers are unverified.",
  },
  {
    code: "INPUT_NORMALIZATION",
    category: "assumption",
    requiresVerification: false,
    text: "Events are sorted by time (then id). Events after the calculation time are ignored and flagged. Events with the same id are kept once; events with the same timestamp keep only the last one in (time, id) order. Consecutive identical statuses are merged.",
  },
  {
    code: "ROUNDING",
    category: "assumption",
    requiresVerification: false,
    text: "Times are computed in milliseconds. Remaining minutes are rounded down and used minutes are rounded up (conservative).",
  },
  {
    code: "CYCLE_PROJECTION",
    category: "assumption",
    requiresVerification: false,
    text: "Projected cycle availability assumes no further on-duty time after the calculation time; rows are projections, not actual hours. cycleExhaustedAt assumes continuous on-duty time from now and includes hours regained at day starts.",
  },
  {
    code: "VIOLATION_SCOPE",
    category: "assumption",
    requiresVerification: false,
    text: "Violations are evaluated over the supplied events and reported for the last 8 days. Cycle checks for driving near the start of the supplied history may be undercounted when earlier events are missing.",
  },
  {
    code: "SEVERITY_TRIAGE",
    category: "assumption",
    requiresVerification: false,
    text: "Violation severity is an operational triage band by driving minutes past the limit (≤15 low, ≤60 medium, ≤180 high, otherwise critical), not a regulatory classification.",
  },
  {
    code: "CFR_CITATIONS",
    category: "disclaimer",
    requiresVerification: true,
    text: "Paragraph-level CFR citations shown in the UI must be verified before release.",
  },
]);
