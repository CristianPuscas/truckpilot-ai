/**
 * Display labels for report categories. Mirrors the Postgres enums
 * (violation_rule, violation_status, correction_kind, approval_status,
 * safety_review_type, safety_review_status, safety_review_outcome) and the SQL
 * label helpers (app.violation_rule_label). Unknown values fall back to a
 * humanized form so a new enum value never breaks a report. Pure.
 */

export const VIOLATION_RULE_LABELS: Record<string, string> = {
  hos_11_hour_driving: "11-hour driving limit",
  hos_14_hour_window: "14-hour window",
  hos_30_min_break: "30-minute break",
  hos_60_7_cycle: "60-hour/7-day cycle",
  hos_70_8_cycle: "70-hour/8-day cycle",
  missing_log: "Missing log",
  form_and_manner: "Form and manner",
  cdl_expired: "CDL expired",
  medical_card_expired: "Medical card expired",
  other: "Other",
};

export const CORRECTION_KIND_LABELS: Record<string, string> = {
  edit: "Edit event",
  insert: "Insert event",
  void: "Void event",
};

export const REVIEW_TYPE_LABELS: Record<string, string> = {
  log_review: "Log review",
  violation_investigation: "Violation investigation",
  document_review: "Document review",
  driver_compliance: "Driver compliance",
};

export const OUTCOME_LABELS: Record<string, string> = {
  // violations
  open: "Open",
  under_review: "Under review",
  confirmed: "Confirmed",
  dismissed: "Dismissed",
  resolved: "Resolved",
  // corrections
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
  // reviews (status while open, outcome once closed)
  in_progress: "In progress",
  no_action: "Closed: no action",
  coaching: "Closed: coaching",
  written_warning: "Closed: written warning",
  corrective_action: "Closed: corrective action",
  escalated: "Closed: escalated",
};

export const EVENT_CATEGORY_LABELS: Record<string, string> = {
  violation: "Violations",
  correction: "Log corrections",
  review: "Safety reviews",
};

export function humanize(value: string): string {
  const s = value.replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function labelFor(map: Record<string, string>, value: string | null | undefined): string {
  if (!value) return "—";
  return map[value] ?? humanize(value);
}

export function eventTypeLabel(category: string, type: string): string {
  if (category === "violation") return labelFor(VIOLATION_RULE_LABELS, type);
  if (category === "correction") return labelFor(CORRECTION_KIND_LABELS, type);
  if (category === "review") return labelFor(REVIEW_TYPE_LABELS, type);
  return humanize(type);
}
