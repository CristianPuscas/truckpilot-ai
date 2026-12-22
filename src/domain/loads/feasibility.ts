import { US_PROPERTY_LIMITS } from "../hos/constants";
import type { HosResult } from "../hos/types";

/**
 * HOS feasibility of a load for a driver (ARCHITECTURE_PLAN §7 PHASE 4).
 *
 * An ESTIMATE for dispatch planning, never a block and never a compliance
 * determination. Estimated driving = loaded miles ÷ the company's planning
 * average speed (`company_settings.planning_avg_speed_mph`). It is compared with
 * the HOS engine's own numbers for the driver (`computeHos`): drivable now,
 * available before the 30-minute break, 14-hour shift and cycle remaining, the
 * 10-hour reset / 34-hour restart times and the cycle projection. Nothing here
 * re-derives hours from duty events.
 *
 * Pure: `now` comes from the HOS result (`asOf`).
 */

export type FeasibilityStatus = "sufficient" | "needs_reset" | "insufficient" | "unknown";

export const FEASIBILITY_LABELS: Record<FeasibilityStatus, string> = {
  sufficient: "Sufficient",
  needs_reset: "Needs reset before pickup",
  insufficient: "Insufficient",
  unknown: "No estimate",
};

export const FEASIBILITY_ASSUMPTIONS = [
  "Estimate only: driving time = loaded miles ÷ the planning average speed (Settings → Company).",
  "Assumes the driver is off duty from now until pickup; loading, fuel and inspection time are not counted.",
  "Trips longer than one 11-hour driving shift need 10-hour breaks en route; only the cycle total is checked for them.",
  "Hours come from the HOS engine for this driver. Not a legal compliance determination.",
] as const;

/** The subset of the engine's result the estimate needs (all instants in epoch ms). */
export type FeasibilityHos = {
  /** False when the driver has no duty-status data (the engine has nothing to go on). */
  hasData: boolean;
  nowMs: number;
  clocks: HosResult["clocks"];
  /** Set while a 14-hour shift is running (its window keeps elapsing until a reset). */
  shiftRunning: boolean;
  /** When a 10-hour reset completes if the driver rests from now (or continues resting). */
  tenHourResetAt: number | null;
  /** When a 34-hour restart completes if the driver rests from now (null when restarts are disabled). */
  restart34At: number | null;
  cycleLimitMin: number;
  /** Engine projection: cycle minutes available at each upcoming day start (no further on-duty time). */
  cycleProjection: ReadonlyArray<{ dayStartsAt: number; availableAtDayStartMin: number }>;
  limits: { driveMin: number; windowMin: number; breakAfterDrivingMin: number; breakMin: number };
};

const ms = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const v = Date.parse(iso);
  return Number.isFinite(v) ? v : null;
};

/** Maps a full engine result to the feasibility input. */
export function feasibilityHosFromResult(result: HosResult): FeasibilityHos {
  return {
    hasData: result.currentStatus !== null,
    nowMs: Date.parse(result.asOf),
    clocks: result.clocks,
    shiftRunning: result.timestamps.shiftEndsAt !== null,
    tenHourResetAt: ms(result.timestamps.tenHourResetAt),
    restart34At: result.restart34.enabled ? ms(result.timestamps.restart34At) : null,
    cycleLimitMin: result.cycle.limitMin,
    cycleProjection: result.cycle.projection
      .map((p) => ({ dayStartsAt: Date.parse(p.dayStartsAt), availableAtDayStartMin: p.availableAtDayStartMin }))
      .filter((p) => Number.isFinite(p.dayStartsAt)),
    limits: {
      driveMin: US_PROPERTY_LIMITS.driveMin,
      windowMin: US_PROPERTY_LIMITS.windowMin,
      breakAfterDrivingMin: US_PROPERTY_LIMITS.breakAfterDrivingMin,
      breakMin: US_PROPERTY_LIMITS.breakMin,
    },
  };
}

export type FeasibilityInput = {
  /** Loaded miles; null/0 → no estimate. */
  miles: number | null;
  avgSpeedMph: number;
  /** Scheduled pickup (epoch ms). A pickup in the past is treated as "now". */
  pickupAt: number;
  /** Null when the driver's HOS could not be computed. */
  hos: FeasibilityHos | null;
};

export type ResetMilestone = { kind: "10h_reset" | "34h_restart" | "cycle_day_start"; at: number };

export type FeasibilityResult = {
  status: FeasibilityStatus;
  label: string;
  /** Always true: the UI must label the result "Estimate". */
  estimate: true;
  reason: "no_miles" | "no_hos_data" | null;
  avgSpeedMph: number;
  estimatedDriveMin: number | null;
  /** Number of 11-hour driving shifts the trip needs (1 = fits one shift). */
  shiftsNeeded: number | null;
  /** Engine: min(drive, shift, cycle) right now. */
  availableNowMin: number | null;
  /** Engine: available before the 30-minute break right now. */
  availableBeforeBreakNowMin: number | null;
  cycleRemainingNowMin: number | null;
  /** Estimated drivable in one shift at pickup (min of drive and 14-hour window), assuming rest until then. */
  shiftAvailableAtPickupMin: number | null;
  /** Estimated cycle minutes available at pickup (roll-off and restart included). */
  cycleAvailableAtPickupMin: number | null;
  /** What runs short at pickup ("shift" before "cycle" when both do). */
  limitedBy: "shift" | "cycle" | null;
  /** A 30-minute break will be needed en route. */
  breakNeeded: boolean;
  /** needs_reset: the reset/restart (before pickup) that makes the load feasible; insufficient: the earliest one after pickup. */
  reset: ResetMilestone | null;
  /** Pickup instant used (max of scheduled pickup and now). */
  pickupAt: number;
};

/** Estimated driving minutes: miles ÷ mph, rounded up to the minute. */
export function estimateDriveMinutes(miles: number, avgSpeedMph: number): number {
  if (!Number.isFinite(miles) || miles <= 0) return 0;
  if (!Number.isFinite(avgSpeedMph) || avgSpeedMph <= 0) throw new RangeError(`Invalid planning speed: ${avgSpeedMph}`);
  // Round the product first so 50 mi at 50 mph is exactly 60, not 60.000000001 → 61.
  return Math.ceil(Number(((miles / avgSpeedMph) * 60).toFixed(6)));
}

type Availability = { shift: number; cycle: number };

function availabilityAt(hos: FeasibilityHos, t: number): Availability {
  const elapsedMin = Math.max(0, Math.floor((t - hos.nowMs) / 60_000));
  const resetDone = hos.tenHourResetAt !== null && hos.tenHourResetAt <= t;
  const restartDone = hos.restart34At !== null && hos.restart34At <= t;

  const shift = resetDone
    ? Math.min(hos.limits.driveMin, hos.limits.windowMin)
    : Math.max(
        0,
        Math.min(
          hos.clocks.driveRemainingMin,
          hos.shiftRunning ? hos.clocks.shiftRemainingMin - elapsedMin : hos.clocks.shiftRemainingMin,
        ),
      );

  let cycle = hos.clocks.cycleRemainingMin;
  if (restartDone) cycle = hos.cycleLimitMin;
  else {
    for (const p of hos.cycleProjection) {
      if (p.dayStartsAt <= t) cycle = Math.max(cycle, p.availableAtDayStartMin);
    }
  }
  return { shift, cycle: Math.min(cycle, hos.cycleLimitMin) };
}

function milestones(hos: FeasibilityHos): ResetMilestone[] {
  const out: ResetMilestone[] = [];
  if (hos.tenHourResetAt !== null && hos.tenHourResetAt > hos.nowMs) out.push({ kind: "10h_reset", at: hos.tenHourResetAt });
  if (hos.restart34At !== null && hos.restart34At > hos.nowMs) out.push({ kind: "34h_restart", at: hos.restart34At });
  for (const p of hos.cycleProjection) {
    if (p.dayStartsAt > hos.nowMs) out.push({ kind: "cycle_day_start", at: p.dayStartsAt });
  }
  const rank = { "10h_reset": 0, "34h_restart": 1, cycle_day_start: 2 } as const;
  return out.sort((a, b) => a.at - b.at || rank[a.kind] - rank[b.kind]);
}

/**
 * Sufficient: the driver has the hours now and still at pickup.
 * Needs reset before pickup: not enough hours now, but a 10-hour reset, a
 * 34-hour restart or cycle hours regained at a day start (resting until
 * pickup) make the load fit by pickup.
 * Insufficient: even resting until pickup the hours do not fit; `reset` says
 * when they would (after the scheduled pickup), or null when no reset helps.
 */
export function assessLoadFeasibility(input: FeasibilityInput): FeasibilityResult {
  const base = {
    estimate: true as const,
    avgSpeedMph: input.avgSpeedMph,
    breakNeeded: false,
    reset: null,
    limitedBy: null,
  };
  const miles = input.miles ?? 0;
  const hos = input.hos;
  const pickupAt = hos ? Math.max(input.pickupAt, hos.nowMs) : input.pickupAt;

  if (!(miles > 0)) {
    return {
      ...base,
      status: "unknown",
      label: FEASIBILITY_LABELS.unknown,
      reason: "no_miles",
      estimatedDriveMin: null,
      shiftsNeeded: null,
      availableNowMin: hos?.hasData ? hos.clocks.availableDrivingNowMin : null,
      availableBeforeBreakNowMin: hos?.hasData ? hos.clocks.availableBeforeBreakMin : null,
      cycleRemainingNowMin: hos?.hasData ? hos.clocks.cycleRemainingMin : null,
      shiftAvailableAtPickupMin: null,
      cycleAvailableAtPickupMin: null,
      pickupAt,
    };
  }

  const est = estimateDriveMinutes(miles, input.avgSpeedMph);
  if (!hos || !hos.hasData) {
    return {
      ...base,
      status: "unknown",
      label: FEASIBILITY_LABELS.unknown,
      reason: "no_hos_data",
      estimatedDriveMin: est,
      shiftsNeeded: Math.max(1, Math.ceil(est / US_PROPERTY_LIMITS.driveMin)),
      availableNowMin: null,
      availableBeforeBreakNowMin: null,
      cycleRemainingNowMin: null,
      shiftAvailableAtPickupMin: null,
      cycleAvailableAtPickupMin: null,
      pickupAt,
    };
  }

  const shiftNeed = Math.min(est, hos.limits.driveMin);
  const cycleNeed = est;
  const fits = (a: Availability) => a.shift >= shiftNeed && a.cycle >= cycleNeed;

  const now = availabilityAt(hos, hos.nowMs);
  const atPickup = availabilityAt(hos, pickupAt);

  // 30-minute break: resting ≥ 30 min before pickup (or a reset) resets the 8-hour counter.
  const restedBeforePickup = pickupAt - hos.nowMs >= hos.limits.breakMin * 60_000;
  const breakAvailable = restedBeforePickup ? hos.limits.breakAfterDrivingMin : hos.clocks.breakRemainingMin;
  const breakNeeded = shiftNeed > breakAvailable;

  const common = {
    ...base,
    reason: null,
    estimatedDriveMin: est,
    shiftsNeeded: Math.max(1, Math.ceil(est / hos.limits.driveMin)),
    availableNowMin: hos.clocks.availableDrivingNowMin,
    availableBeforeBreakNowMin: hos.clocks.availableBeforeBreakMin,
    cycleRemainingNowMin: hos.clocks.cycleRemainingMin,
    shiftAvailableAtPickupMin: atPickup.shift,
    cycleAvailableAtPickupMin: atPickup.cycle,
    breakNeeded,
    pickupAt,
  };

  const points = milestones(hos);

  if (fits(atPickup)) {
    if (fits(now)) {
      return { ...common, status: "sufficient", label: FEASIBILITY_LABELS.sufficient };
    }
    const reset = points.find((m) => m.at <= pickupAt && fits(availabilityAt(hos, m.at))) ?? null;
    return {
      ...common,
      status: "needs_reset",
      label: FEASIBILITY_LABELS.needs_reset,
      limitedBy: now.shift < shiftNeed ? "shift" : "cycle",
      reset,
    };
  }

  const later = points.find((m) => m.at > pickupAt && fits(availabilityAt(hos, m.at))) ?? null;
  return {
    ...common,
    status: "insufficient",
    label: FEASIBILITY_LABELS.insufficient,
    limitedBy: atPickup.shift < shiftNeed ? "shift" : "cycle",
    reset: later,
  };
}
