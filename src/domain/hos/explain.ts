/**
 * Human-readable, structured reasons for an HOS result (ARCHITECTURE_PLAN §5.3 step 9).
 * The UI and the AI assistant render these; the AI must never compute hours itself —
 * every number here comes from the engine result.
 */
import { HOS_DISCLAIMER } from "./assumptions";
import { CFR } from "./constants";
import { formatDuration } from "../format/duration";
import { makeCalendar } from "./time";
import type { ExplainReason, HosClock, HosExplanation, HosResult, HosViolationRule } from "./types";

type ExplainInput = Omit<HosResult, "explain">;

const CLOCK_LABEL: Record<HosClock, string> = {
  drive: "11-hour driving limit",
  shift: "14-hour window",
  break: "30-minute break requirement",
  cycle: "cycle limit",
};

/** Human rule names for violation text (never raw codes such as CYCLE_70_8). */
export const VIOLATION_LABEL: Readonly<Record<HosViolationRule, string>> = Object.freeze({
  DRIVE_11: "11-hour driving limit",
  WINDOW_14: "14-hour window",
  BREAK_30: "30-minute break",
  CYCLE_60_7: "60-hour/7-day cycle",
  CYCLE_70_8: "70-hour/8-day cycle",
});

const STATUS_LABEL = {
  off_duty: "off duty",
  sleeper_berth: "in the sleeper berth",
  driving: "driving",
  on_duty_not_driving: "on duty (not driving)",
} as const;

export function explainHos(r: ExplainInput): HosExplanation {
  const cal = makeCalendar(r.timezone, 0);
  const at = (iso: string) => cal.formatLocal(Date.parse(iso));
  const dur = (min: number) => formatDuration(min);
  const cycleName = r.cycle.rule === "us_60_7" ? "60-hour/7-day" : "70-hour/8-day";
  const reasons: ExplainReason[] = [];
  const noData = r.currentStatus === null;

  if (noData) {
    reasons.push({
      code: "NO_DATA",
      severity: "warning",
      text: "No duty-status events are on record, so the clocks assume a full rest. Add duty events to get real numbers.",
    });
  }

  if (r.canDrive) {
    const limiting = r.limitingFactor ?? "drive";
    reasons.push({
      code: "CAN_DRIVE",
      severity: "info",
      clock: limiting,
      minutes: r.clocks.availableBeforeBreakMin,
      text: `Can drive ${dur(r.clocks.availableBeforeBreakMin)} now, limited by the ${CLOCK_LABEL[limiting]}. Driving ${dur(r.clocks.driveRemainingMin)}, window ${dur(r.clocks.shiftRemainingMin)}, until break ${dur(r.clocks.breakRemainingMin)}, cycle ${dur(r.clocks.cycleRemainingMin)}.`,
    });
  } else {
    for (const b of r.blockers) {
      if (b === "drive") {
        reasons.push({
          code: "DRIVE_LIMIT_REACHED",
          severity: "critical",
          clock: "drive",
          cfr: CFR.DRIVE_11,
          minutes: r.shift.drivenMin,
          text: `Driving limit reached: ${dur(r.shift.drivenMin)} driven of ${dur(r.shift.driveLimitMin)} since ${r.shift.anchorAt ? at(r.shift.anchorAt) : "the shift start"}. A 10-hour reset is needed.`,
        });
      } else if (b === "shift") {
        reasons.push({
          code: "SHIFT_EXPIRED",
          severity: "critical",
          clock: "shift",
          cfr: CFR.WINDOW_14,
          at: r.timestamps.shiftEndsAt ?? undefined,
          text: `The ${dur(r.shift.windowLimitMin)} window ${r.timestamps.shiftEndsAt ? `ended at ${at(r.timestamps.shiftEndsAt)}` : "has ended"}. Off-duty time does not extend it; a 10-hour reset is needed before driving.`,
        });
      } else if (b === "break") {
        reasons.push({
          code: "BREAK_REQUIRED",
          severity: "critical",
          clock: "break",
          cfr: CFR.BREAK_30,
          text: "8 hours of driving without a 30-minute interruption: take 30 consecutive minutes off duty, in the sleeper berth or on duty not driving before driving again.",
        });
      } else {
        reasons.push({
          code: "CYCLE_EXHAUSTED",
          severity: "critical",
          clock: "cycle",
          cfr: r.cycle.rule === "us_60_7" ? CFR.CYCLE_60_7 : CFR.CYCLE_70_8,
          minutes: r.cycle.usedMin,
          text: `The ${cycleName} limit is used up (${dur(r.cycle.usedMin)} on duty in the window). Hours return as days leave the window, or after a 34-hour restart${r.restart34.enabled ? "" : " (restart disabled in settings)"}.`,
        });
      }
    }
    if (r.timestamps.earliestDriveAt) {
      reasons.push({
        code: "EARLIEST_DRIVE",
        severity: "warning",
        at: r.timestamps.earliestDriveAt,
        minutes: r.untilMin.earliestDrive ?? undefined,
        text: `Earliest driving time if the driver stays off duty: ${at(r.timestamps.earliestDriveAt)} (in ${dur(r.untilMin.earliestDrive ?? 0)}).`,
      });
    }
  }

  for (const w of r.warnings) {
    if (w.kind === "threshold" && w.clock) {
      reasons.push({
        code: "CLOCK_LOW",
        severity: "warning",
        clock: w.clock,
        minutes: w.remainingMin,
        text: `Only ${dur(w.remainingMin ?? 0)} left on the ${CLOCK_LABEL[w.clock]} (warning at ${dur(w.thresholdMin ?? 0)}).`,
      });
    }
  }

  if (r.restart34.resting && r.restart34.restStartedAt) {
    const t = r.restart34;
    reasons.push({
      code: "RESTING",
      severity: "info",
      at: t.restStartedAt ?? undefined,
      minutes: t.restElapsedMin,
      text: `Currently ${STATUS_LABEL[r.currentStatus ?? "off_duty"]}; resting since ${at(t.restStartedAt as string)} (${dur(t.restElapsedMin)}).${
        t.tenHourRemainingMin > 0 ? ` 10-hour reset at ${at(t.tenHourResetAt as string)}.` : ""
      }${t.restart34RemainingMin !== null && t.restart34RemainingMin > 0 ? ` 34-hour restart at ${at(t.restart34At as string)}.` : ""}`,
    });
    if (t.tenHourRemainingMin === 0) {
      reasons.push({
        code: "RESET_COMPLETE",
        severity: "info",
        cfr: CFR.RESET_10,
        text: "10 consecutive hours of rest completed: the 11-hour, 14-hour and break clocks are reset.",
      });
    }
    if (t.restart34RemainingMin === 0) {
      reasons.push({
        code: "RESTART_COMPLETE",
        severity: "info",
        cfr: CFR.RESTART_34,
        text: "34 consecutive hours of rest completed: cycle hours are reset to zero.",
      });
    }
  }

  const split = r.shift.splitSleeper;
  if (split.state === "paired" && split.firstPeriod && split.secondPeriod) {
    reasons.push({
      code: "SPLIT_PAIRED",
      severity: "info",
      cfr: CFR.SPLIT_SLEEPER,
      minutes: r.shift.excludedMin,
      text: `Split sleeper pair: ${dur(split.firstPeriod.durationMin)} (from ${at(split.firstPeriod.startedAt)}) and ${dur(split.secondPeriod.durationMin)} (from ${at(split.secondPeriod.startedAt)}). Limits are recalculated from ${at(split.firstPeriod.endedAt)}; ${dur(r.shift.excludedMin)} is excluded from the 14-hour window.`,
    });
  } else if (split.state === "first_qualified" && split.firstPeriod && split.pendingRequirement) {
    const req = split.pendingRequirement;
    const options = [
      req.anyRestMin !== null ? `${dur(req.anyRestMin)} off duty or in the sleeper berth` : null,
      `${dur(req.sleeperMin)} consecutive in the sleeper berth`,
    ].filter(Boolean);
    reasons.push({
      code: "SPLIT_PENDING",
      severity: "info",
      cfr: CFR.SPLIT_SLEEPER,
      text: `The ${dur(split.firstPeriod.durationMin)} rest from ${at(split.firstPeriod.startedAt)} can pair with a later rest of ${options.join(" or ")}. Until then the clocks do not exclude it (conservative).`,
    });
  }

  if (r.shift.adverseDrivingApplied) {
    reasons.push({
      code: "ADVERSE_APPLIED",
      severity: "warning",
      cfr: CFR.ADVERSE,
      text: "Adverse driving conditions were flagged this shift: the driving limit and window are extended by 2 hours. Safety must review this use.",
    });
  }
  if (r.warnings.some((w) => w.code === "ADVERSE_FLAG_IGNORED")) {
    reasons.push({
      code: "ADVERSE_IGNORED",
      severity: "info",
      cfr: CFR.ADVERSE,
      text: "Adverse-driving flags were ignored because the exception is disabled in company settings.",
    });
  }

  for (const v of r.violations) {
    reasons.push({
      code: "VIOLATION",
      severity: "critical",
      cfr: v.cfr,
      at: v.startedAt,
      minutes: v.overByMin,
      text: `${VIOLATION_LABEL[v.rule]}: drove ${dur(v.overByMin)} past the limit between ${at(v.startedAt)} and ${at(v.endedAt)}${v.ongoing ? " (still driving)" : ""}${
        v.provisional ? "; provisional — a pending split-sleeper period could still cancel it" : ""
      }.`,
    });
  }

  const next = r.cycle.projection[0];
  if (next && !noData) {
    reasons.push({
      code: "CYCLE_REGAIN",
      severity: "info",
      at: next.dayStartsAt,
      minutes: next.hoursRegainedAtDayStartMin,
      text: `Projection: at ${at(next.dayStartsAt)} ${dur(next.hoursRegainedAtDayStartMin)} returns to the ${cycleName} cycle, leaving ${dur(next.availableAtDayStartMin)} available if no more on-duty time is logged.`,
    });
  }

  for (const d of r.dataQuality) {
    if (d.severity === "info") continue;
    reasons.push({ code: "DATA_QUALITY", severity: "warning", text: d.message });
  }

  for (const n of r.notApplied) {
    reasons.push({
      code: "NOT_APPLIED",
      severity: "info",
      text: `The ${n.replace(/_/g, " ")} exception is enabled in settings but not implemented; calculations do not apply it.`,
    });
  }

  reasons.push({ code: "DISCLAIMER", severity: "info", cfr: CFR.ELD, text: HOS_DISCLAIMER });

  let headline: string;
  if (noData) headline = "No duty data: clocks assume a full rest.";
  else if (!r.canDrive) {
    headline = `Out of hours (${r.blockers.map((b) => CLOCK_LABEL[b]).join(", ")}).${
      r.timestamps.earliestDriveAt ? ` Earliest drive ${at(r.timestamps.earliestDriveAt)}.` : ""
    }`;
  } else {
    headline = `Can drive ${dur(r.clocks.availableBeforeBreakMin)} (limited by the ${CLOCK_LABEL[r.limitingFactor ?? "drive"]}).`;
  }
  if (r.alertLevel === "violation") {
    const rules = [...new Set(r.violations.map((v) => VIOLATION_LABEL[v.rule]))];
    headline = `Violation on record: ${rules.join(", ")}. ${headline}`;
  }
  return { headline, reasons };
}
