/**
 * Cycle utilization (ARCHITECTURE_PLAN §7 PHASE 5): cycle hours used versus the
 * 60/7 or 70/8 limit per driver and carrier day. Every number comes from the HOS
 * engine (`computeHos`, the same code as /cycle): for each carrier day the engine
 * runs with `now` = the last instant of that day (or the real now for today) and
 * the report keeps `cycle.usedMin` / `cycle.limitMin` / `cycle.remainingMin`.
 * Pure: callers pass the events, the clock and the settings.
 */
import { TZDate } from "@date-fns/tz";

import { addDays } from "@/domain/compliance/expiry";
import { CYCLE_RULES, computeHos, type DutyEventInput, type HosRulesetConfig } from "@/domain/hos";

const DAY_MS = 86_400_000;

export type CycleDayUsage = {
  /** Carrier day (`YYYY-MM-DD`, driver home-terminal timezone). */
  date: string;
  usedMin: number;
  limitMin: number;
  availableMin: number;
  /** usedMin / limitMin in percent, one decimal. */
  utilizationPct: number;
  /** False when the engine flags the cycle as unverified (short history, no restart). */
  verified: boolean;
  /** True for today: measured at `now`, not at the end of the day. */
  partial: boolean;
};

/** Start (epoch ms) of carrier day `date` in `timeZone`, given the `HH:mm` day start. */
export function carrierDayStart(date: string, timeZone: string, dayStartLocalTime: string): number {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = dayStartLocalTime.split(":").map(Number);
  return new TZDate(y!, m! - 1, d!, hh ?? 0, mm ?? 0, timeZone).getTime();
}

/**
 * Events the engine needs at instant `at`: those in the cycle window plus slack
 * (cycle days + 2) and the last one before it (it sets the status at the window
 * start) — the same input shape as the /cycle page loads. `events` sorted by startedAt.
 */
function eventsFor(events: readonly DutyEventInput[], at: number, windowDays: number): DutyEventInput[] {
  const from = at - (windowDays + 2) * DAY_MS;
  let lo = 0;
  while (lo < events.length && events[lo]!.startedAt < from) lo++;
  const start = Math.max(0, lo - 1);
  const out: DutyEventInput[] = [];
  for (let i = start; i < events.length && events[i]!.startedAt <= at; i++) out.push(events[i]!);
  return out;
}

/**
 * One row per carrier day in `days` that has started by `nowMs` and on which the
 * driver has any duty data (days before the first event are skipped).
 */
export function cycleUsageByDay(input: {
  events: readonly DutyEventInput[];
  timezone: string;
  config: HosRulesetConfig;
  days: readonly string[];
  nowMs: number;
}): CycleDayUsage[] {
  const { timezone, config, nowMs } = input;
  const windowDays = (CYCLE_RULES[config.cycle] ?? CYCLE_RULES.us_70_8).windowDays;
  const events = [...input.events].sort((a, b) => a.startedAt - b.startedAt);
  const out: CycleDayUsage[] = [];
  for (const date of input.days) {
    const start = carrierDayStart(date, timezone, config.dayStartLocalTime);
    if (start > nowMs) continue;
    const end = carrierDayStart(addDays(date, 1), timezone, config.dayStartLocalTime);
    const at = Math.min(end - 1, nowMs);
    const slice = eventsFor(events, at, windowDays);
    if (slice.length === 0) continue;
    const r = computeHos({ events: slice, now: at, timezone, config });
    if (r.currentStatus === null) continue;
    const { usedMin, limitMin, remainingMin } = r.cycle;
    out.push({
      date,
      usedMin,
      limitMin,
      availableMin: remainingMin,
      utilizationPct: limitMin > 0 ? Math.round((usedMin / limitMin) * 1000) / 10 : 0,
      verified: !r.warnings.some((w) => w.code === "CYCLE_UNVERIFIED"),
      partial: at < end - 1,
    });
  }
  return out;
}

/** Utilization at or above this share of the limit counts as a "high" day. */
export const HIGH_UTILIZATION_PCT = 90;

export type CycleUsageSummary = {
  daysWithData: number;
  avgUsedMin: number;
  peakUsedMin: number;
  peakDate: string | null;
  limitMin: number | null;
  highDays: number;
  unverifiedDays: number;
};

export function summarizeCycleUsage(days: readonly CycleDayUsage[]): CycleUsageSummary {
  let peak: CycleDayUsage | null = null;
  let sum = 0;
  for (const d of days) {
    sum += d.usedMin;
    if (!peak || d.usedMin > peak.usedMin) peak = d;
  }
  return {
    daysWithData: days.length,
    avgUsedMin: days.length ? Math.round(sum / days.length) : 0,
    peakUsedMin: peak?.usedMin ?? 0,
    peakDate: peak?.date ?? null,
    limitMin: days.length ? days[days.length - 1]!.limitMin : null,
    highDays: days.filter((d) => d.utilizationPct >= HIGH_UTILIZATION_PCT).length,
    unverifiedDays: days.filter((d) => !d.verified).length,
  };
}
