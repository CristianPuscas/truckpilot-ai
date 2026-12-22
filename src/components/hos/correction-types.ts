/**
 * View types for HOS-DATA components (duty-event entry, ELD import, corrections,
 * violations). Built by src/server/queries/{corrections,violations}.ts and the
 * actions in src/server/actions/{duty-events,corrections}.ts. Isomorphic.
 */
import type { DutyStatus, HosAlertLevel, HosClock, HosSeverity, SpecialCategory } from "@/domain/hos";

/** Minimal event shape the correction dialog needs (structurally compatible with HosEvent). */
export type CorrectableEvent = {
  id: string;
  status: DutyStatus;
  startedAt: string;
  specialCategory: SpecialCategory;
  adverseDriving: boolean;
  locationText: string | null;
  notes: string | null;
};

export type HosDriverRef = {
  id: string;
  fullName: string;
  driverCode?: string;
  /** Driver home-terminal IANA timezone (times are entered and shown in it). */
  timezone: string;
};

export type CorrectionEventValues = {
  status: DutyStatus | null;
  startedAt: string | null;
  specialCategory: SpecialCategory | null;
  adverseDriving: boolean | null;
  locationText: string | null;
  notes: string | null;
  origin?: string | null;
};

export type CorrectionView = {
  id: string;
  kind: "edit" | "insert" | "void";
  status: "pending" | "approved" | "rejected" | "cancelled";
  driver: { id: string; fullName: string; driverCode: string; timezone: string };
  targetEventId: string | null;
  /** The target event as it was when the correction was requested (null for inserts). */
  original: CorrectionEventValues | null;
  /** The proposed values (null for voids). */
  proposed: CorrectionEventValues | null;
  reason: string;
  requestedBy: { id: string; name: string };
  requestedAt: string;
  reviewedBy: { id: string; name: string } | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  appliedEventId: string | null;
  /** When the requester cancelled it (status cancelled). */
  cancelledAt: string | null;
};

export type CorrectionQueue = {
  corrections: CorrectionView[];
  currentUserId: string;
  canReview: boolean;
  /** company_settings.require_independent_correction_review */
  requireIndependentReview: boolean;
};

export type HosSummaryView = {
  alertLevel: HosAlertLevel;
  canDrive: boolean;
  limitingFactor: HosClock | null;
  currentStatus: DutyStatus | null;
  headline: string;
  clocks: {
    driveRemainingMin: number;
    shiftRemainingMin: number;
    breakRemainingMin: number;
    cycleRemainingMin: number;
    availableDrivingNowMin: number;
    availableBeforeBreakMin: number;
  };
  cycleUsedMin: number;
  violations: {
    rule: string;
    dbRule: string;
    label: string;
    severity: HosSeverity;
    startedAt: string;
    endedAt: string;
    overByMin: number;
    provisional: boolean;
    ongoing: boolean;
  }[];
  dataQuality: { code: string; severity: string; message: string }[];
};

export type CorrectionPreviewTimelineEvent = {
  id: string;
  status: DutyStatus;
  startedAt: number;
  specialCategory: SpecialCategory;
  origin: string;
  locationText: string | null;
  notes: string | null;
};

export type CorrectionPreview = {
  timeline: {
    days: { date: string; startsAt: number; endsAt: number }[];
    now: number;
    original: CorrectionPreviewTimelineEvent[];
    proposed: CorrectionPreviewTimelineEvent[];
    focusDate: string | null;
  };
  timezone: string;
  asOf: string;
  rulesetVersion: string;
  before: HosSummaryView;
  after: HosSummaryView;
  withinWindow: boolean;
};

export type EldPreviewRow = {
  line: number;
  driverCode: string;
  driverName: string | null;
  driverTimezone: string | null;
  status: DutyStatus | null;
  startedAt: string | null;
  location: string | null;
  sourceRef: string;
  state: "new" | "duplicate" | "error";
  errors: string[];
};

export type EldPreview = {
  fileErrors: string[];
  totalRows: number;
  newRows: number;
  duplicateRows: number;
  errorRows: number;
  rows: EldPreviewRow[];
};

export type EldCommitResult = {
  inserted: number;
  skipped: number;
  drivers: number;
};

export type ViolationView = {
  id: string;
  driverId: string;
  driverName: string;
  driverCode: string;
  rule: string;
  ruleLabel: string;
  severity: HosSeverity;
  status: "open" | "under_review" | "confirmed" | "dismissed" | "resolved";
  source: "hos_engine" | "manual" | "roadside_inspection" | "audit";
  occurredAt: string;
  endedAt: string | null;
  overByMin: number | null;
  description: string;
  rulesetVersion: string | null;
  /** Engine flags from violations.details. */
  ongoing: boolean;
  provisional: boolean;
  supersededByRecalc: boolean;
  detectedAt: string;
};
