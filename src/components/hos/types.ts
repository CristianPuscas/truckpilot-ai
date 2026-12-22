/**
 * View types shared by the HOS pages and components (src/server/queries/hos.ts
 * builds them). Components import types from here, never from server queries.
 */
import type { DutyStatus, HosResult, HosRulesetConfig, SpecialCategory } from "@/domain/hos";

export type HosEventOrigin = "manual" | "eld_import" | "correction";

export type HosEvent = {
  id: string;
  status: DutyStatus;
  startedAt: string;
  specialCategory: SpecialCategory;
  adverseDriving: boolean;
  origin: HosEventOrigin;
  locationText: string | null;
  notes: string | null;
  sourceRef: string | null;
  createdAt: string;
  correctionId: string | null;
  supersedesEventId: string | null;
};

export type HosBoardRow = {
  driverId: string;
  fullName: string;
  driverCode: string;
  timezone: string;
  dispatcherName: string | null;
  employmentStatus: string;
  /** False when the driver has no effective duty event: the UI says so instead of drawing clocks. */
  hasData: boolean;
  lastEvent: { status: DutyStatus; startedAt: string; origin: HosEventOrigin } | null;
  result: Pick<
    HosResult,
    | "currentStatus"
    | "currentStatusSince"
    | "currentSpecialCategory"
    | "canDrive"
    | "limitingFactor"
    | "alertLevel"
    | "clocks"
    | "timestamps"
    | "blockers"
    | "nextReset"
    | "inputHash"
    | "asOf"
  > & {
    limits: { driveMin: number; windowMin: number; breakAfterDrivingMin: number; cycleMin: number };
    violationCount: number;
    dataIssueCount: number;
    headline: string;
  };
};

export type HosDriver = {
  id: string;
  fullName: string;
  driverCode: string;
  timezone: string;
  /** True when the driver's own timezone was missing/invalid and the home terminal's was used. */
  timezoneFallback: boolean;
  dispatcherId: string | null;
  dispatcherName: string | null;
  employmentStatus: string;
};

export type TimelineDayRef = { date: string; startsAt: number; endsAt: number };

export type DriverHos = {
  driver: HosDriver;
  now: number;
  config: HosRulesetConfig;
  homeTerminalTimezone: string;
  result: HosResult;
  /** Effective events loaded for the engine (oldest first), with display metadata. */
  events: HosEvent[];
  /** Carrier 24-hour periods for the timeline, oldest first (8 days, today last). */
  days: TimelineDayRef[];
};

export type HosDriverOption = { id: string; fullName: string; driverCode: string; mine: boolean };

/** One side of a what-if comparison: engine output fields only. */
export type WhatIfSide = {
  evaluatedAt: string;
  canDrive: boolean;
  alertLevel: HosResult["alertLevel"];
  clocks: HosResult["clocks"];
  cycleUsedMin: number;
  cycleLimitMin: number;
  earliestDriveAt: string | null;
  headline: string;
  projection: HosResult["cycle"]["projection"];
  violations: HosResult["violations"];
};

export type WhatIfTimelineEvent = {
  id: string;
  status: DutyStatus;
  startedAt: number;
  specialCategory?: SpecialCategory;
  origin?: string | null;
  locationText?: string | null;
  notes?: string | null;
};

/** Result of the read-only what-if (nothing is persisted). */
export type WhatIfResult = {
  timezone: string;
  block: { startsAt: string; endsAt: string; status: "on_duty_not_driving" | "driving"; hours: number };
  /** Plain-language assumptions the projection makes. */
  assumptions: string[];
  /** Real log (plus the same off-duty assumption), evaluated at the same instant. */
  baseline: WhatIfSide;
  /** Log with the hypothetical block. */
  projected: WhatIfSide;
  /** Violations in the projection that the baseline does not have. */
  newViolations: HosResult["violations"];
  timeline: {
    events: WhatIfTimelineEvent[];
    baseEvents: WhatIfTimelineEvent[];
    days: TimelineDayRef[];
    initialDate: string;
    now: number;
  };
};
