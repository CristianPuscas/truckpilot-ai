// HOS: the bundled engine (engine/hos-engine.js, unchanged from the full app) is the ONLY
// source of HOS numbers. This file only feeds it effective events and translates its output.
import { computeHos, DEFAULT_HOS_CONFIG, CYCLE_RULES, HOS_DISCLAIMER, ASSUMPTIONS, VIOLATION_LABEL } from "../engine/hos-engine.js";
import { settings, effectiveRecords, get } from "./store.js";
import { t, tMaybe, dur, fdt } from "./i18n.js";
import { DAY } from "./util.js";

export { HOS_DISCLAIMER, ASSUMPTIONS, CYCLE_RULES, VIOLATION_LABEL };

export function hosConfig(s = settings()) {
  return {
    ...DEFAULT_HOS_CONFIG,
    cycle: s.cycle === "us_60_7" ? "us_60_7" : "us_70_8",
    dayStartLocalTime: s.dayStart || "00:00",
    splitSleeperEnabled: !!s.splitSleeper,
    restart34Enabled: !!s.restart34,
    adverseDrivingEnabled: !!s.adverse,
    shortHaulEnabled: !!s.shortHaul,
    bigDay16hEnabled: !!s.bigDay,
    warnThresholdsMin: {
      drive: num(s.warnDrive, 60), shift: num(s.warnShift, 60), break: num(s.warnBreak, 30), cycle: num(s.warnCycle, 120),
    },
  };
}
const num = (v, d) => (Number.isFinite(+v) && +v >= 0 ? Math.round(+v) : d);

export const driverTz = (driver) => driver?.timezone || settings().timezone || "America/Chicago";

/** Input window like the full app's service: 8 reporting days + cycle days + 1, plus the last event before it. */
export function windowDays(cfg) { return 8 + CYCLE_RULES[cfg.cycle].windowDays + 1; }

export function toEngineEvents(records) {
  return records.map((r) => ({
    id: r.id,
    status: r.status,
    startedAt: r.startedAt,
    specialCategory: r.special || "none",
    adverseDriving: r.status === "driving" && !!r.adverse,
  }));
}

export function inputFor(driverId, now = Date.now(), extra = [], cfg = hosConfig()) {
  const driver = get("drivers", driverId);
  const recs = effectiveRecords(driverId);
  const from = now - windowDays(cfg) * DAY;
  let startIdx = recs.findIndex((r) => r.startedAt >= from);
  if (startIdx === -1) startIdx = recs.length;
  const slice = recs.slice(Math.max(0, startIdx - 1)).filter((r) => r.startedAt <= now);
  return { events: [...toEngineEvents(slice), ...extra], now, timezone: driverTz(driver), config: cfg };
}

const memo = new Map();
/** computeHos for a driver at `now` (memoized per data version and minute). */
export function hosFor(driverId, now = Date.now(), version = 0) {
  const key = `${driverId}|${Math.floor(now / 60000)}|${version}`;
  let r = memo.get(key);
  if (!r) {
    r = computeHos(inputFor(driverId, now));
    if (memo.size > 300) memo.clear();
    memo.set(key, r);
  }
  return r;
}
export const runEngine = (input) => computeHos(input);

// ---------- translation of engine output (numbers are the engine's, unchanged) ----------
export const clockName = (c) => t(`hos.clock.${c}`);
export const statusName = (s) => (s ? t(`duty.${s}`) : t("duty.none"));
export const statusCode = (s) => ({ off_duty: "OFF", sleeper_berth: "SB", driving: "D", on_duty_not_driving: "ON" })[s] || "—";
export const ruleName = (rule) => tMaybe(`hos.rule.${rule}`) ?? VIOLATION_LABEL[rule] ?? rule;
const cycleName = (r) => t(r.cycle.rule === "us_60_7" ? "hos.cycle607" : "hos.cycle708");

/**
 * Localized reasons built from the engine result, in the engine's own order
 * (explain.reasons). Each keeps `engineText` (the engine's English sentence) for reference.
 */
export function localReasons(r) {
  const tz = r.timezone;
  const at = (iso) => fdt(iso, tz);
  const out = [];
  let vi = 0;
  const dq = r.dataQuality.filter((d) => d.severity !== "info");
  let di = 0, ni = 0;
  const lows = r.warnings.filter((w) => w.kind === "threshold" && w.clock);
  let li = 0;
  for (const reason of r.explain.reasons) {
    let text;
    const c = reason.code;
    try {
      if (c === "NO_DATA") text = t("explain.NO_DATA");
      else if (c === "CAN_DRIVE") text = t("explain.CAN_DRIVE", { avail: dur(r.clocks.availableBeforeBreakMin), clock: clockName(r.limitingFactor ?? "drive"), drive: dur(r.clocks.driveRemainingMin), shift: dur(r.clocks.shiftRemainingMin), brk: dur(r.clocks.breakRemainingMin), cycle: dur(r.clocks.cycleRemainingMin) });
      else if (c === "DRIVE_LIMIT_REACHED") text = t("explain.DRIVE_LIMIT_REACHED", { driven: dur(r.shift.drivenMin), limit: dur(r.shift.driveLimitMin), at: r.shift.anchorAt ? at(r.shift.anchorAt) : t("explain.shiftStart") });
      else if (c === "SHIFT_EXPIRED") text = t("explain.SHIFT_EXPIRED", { limit: dur(r.shift.windowLimitMin), at: r.timestamps.shiftEndsAt ? at(r.timestamps.shiftEndsAt) : "—" });
      else if (c === "BREAK_REQUIRED") text = t("explain.BREAK_REQUIRED");
      else if (c === "CYCLE_EXHAUSTED") text = t("explain.CYCLE_EXHAUSTED", { cycle: cycleName(r), used: dur(r.cycle.usedMin) }) + (r.restart34.enabled ? "" : " " + t("explain.restartDisabled"));
      else if (c === "EARLIEST_DRIVE") text = t("explain.EARLIEST_DRIVE", { at: at(r.timestamps.earliestDriveAt), in: dur(r.untilMin.earliestDrive ?? 0) });
      else if (c === "CLOCK_LOW") { const w = lows[li++]; text = t("explain.CLOCK_LOW", { rem: dur(w.remainingMin), clock: clockName(w.clock), thr: dur(w.thresholdMin) }); }
      else if (c === "RESTING") {
        const k = r.restart34;
        text = t("explain.RESTING", { status: statusName(r.currentStatus ?? "off_duty"), at: at(k.restStartedAt), dur: dur(k.restElapsedMin) });
        if (k.tenHourRemainingMin > 0) text += " " + t("explain.resetAt", { at: at(k.tenHourResetAt) });
        if (k.restart34RemainingMin !== null && k.restart34RemainingMin > 0) text += " " + t("explain.restartAt", { at: at(k.restart34At) });
      }
      else if (c === "RESET_COMPLETE") text = t("explain.RESET_COMPLETE");
      else if (c === "RESTART_COMPLETE") text = t("explain.RESTART_COMPLETE");
      else if (c === "SPLIT_PAIRED") { const s = r.shift.splitSleeper; text = t("explain.SPLIT_PAIRED", { a: dur(s.firstPeriod.durationMin), aAt: at(s.firstPeriod.startedAt), b: dur(s.secondPeriod.durationMin), bAt: at(s.secondPeriod.startedAt), from: at(s.firstPeriod.endedAt), excl: dur(r.shift.excludedMin) }); }
      else if (c === "SPLIT_PENDING") {
        const s = r.shift.splitSleeper, req = s.pendingRequirement;
        const opts = [req.anyRestMin !== null ? t("explain.splitAny", { d: dur(req.anyRestMin) }) : null, t("explain.splitSb", { d: dur(req.sleeperMin) })].filter(Boolean).join(t("explain.or"));
        text = t("explain.SPLIT_PENDING", { d: dur(s.firstPeriod.durationMin), at: at(s.firstPeriod.startedAt), opts });
      }
      else if (c === "ADVERSE_APPLIED") text = t("explain.ADVERSE_APPLIED");
      else if (c === "ADVERSE_IGNORED") text = t("explain.ADVERSE_IGNORED");
      else if (c === "VIOLATION") {
        const v = r.violations[vi++];
        text = t("explain.VIOLATION", { rule: ruleName(v.rule), over: dur(v.overByMin), from: at(v.startedAt), to: at(v.endedAt) });
        if (v.ongoing) text += " " + t("explain.stillDriving");
        if (v.provisional) text += " " + t("explain.provisional");
      }
      else if (c === "CYCLE_REGAIN") { const p = r.cycle.projection[0]; text = t("explain.CYCLE_REGAIN", { at: at(p.dayStartsAt), back: dur(p.hoursRegainedAtDayStartMin), cycle: cycleName(r), avail: dur(p.availableAtDayStartMin) }); }
      else if (c === "DATA_QUALITY") { const d = dq[di++]; text = dqText(d); }
      else if (c === "NOT_APPLIED") { const n = r.notApplied[ni++]; text = t("explain.NOT_APPLIED", { name: t(`hos.notApplied.${n}`) }); }
      else if (c === "DISCLAIMER") text = t("hos.disclaimer");
    } catch { text = undefined; }
    out.push({ ...reason, text: text || reason.text, engineText: reason.text });
  }
  return out;
}

export function dqText(d) {
  return tMaybe(`hos.dq.${d.code}`, { n: d.eventIds?.length || 0 }) ?? d.message;
}
export function warningText(w) {
  if (w.kind === "threshold" && w.clock) return t("explain.CLOCK_LOW", { rem: dur(w.remainingMin), clock: clockName(w.clock), thr: dur(w.thresholdMin) });
  return tMaybe(`hos.warn.${w.code}`) ?? w.message;
}

export function headline(r) {
  const tz = r.timezone;
  let h;
  if (r.currentStatus === null) h = t("explain.hNoData");
  else if (!r.canDrive) {
    h = t("explain.hOut", { clocks: r.blockers.map(clockName).join(", ") });
    if (r.timestamps.earliestDriveAt) h += " " + t("explain.hEarliest", { at: fdt(r.timestamps.earliestDriveAt, tz) });
  } else h = t("explain.hCan", { avail: dur(r.clocks.availableBeforeBreakMin), clock: clockName(r.limitingFactor ?? "drive") });
  if (r.alertLevel === "violation") h = t("explain.hViolation", { rules: [...new Set(r.violations.map((v) => ruleName(v.rule)))].join(", ") }) + " " + h;
  return h;
}
export const assumptionText = (a) => tMaybe(`assumptions.${a.code}`) ?? a.text;
