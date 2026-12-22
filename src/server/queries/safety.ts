import "server-only";

import { cache } from "react";

import type { CorrectionView } from "@/components/hos/correction-types";
import type { HosEvent, TimelineDayRef } from "@/components/hos/types";
import {
  findMissingDocuments,
  REQUIRED_DOCS_CONFIG,
  type DocumentFact,
  type MissingDocItem,
} from "@/domain/compliance/required-docs";
import { isValidTimeZone } from "@/domain/format";
import type { HosResult, HosRulesetConfig, HosViolation } from "@/domain/hos";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { Database, Json } from "@/lib/supabase/database.types";
import type {
  AuditFilter,
  ExpirationKind,
  ReviewOutcome,
  ReviewStatus,
  ReviewType,
  ViolationsFilter,
  ViolationStatus,
} from "@/lib/validation/safety";
import { listComplianceExpirations, type ComplianceExpirationRow } from "@/server/queries/compliance";
import { countCorrectionsByStatus, listCorrections } from "@/server/queries/corrections";
import { getDashboardStats } from "@/server/queries/dashboard";
import { getDriverHos, getHosSettings, timelineDays } from "@/server/queries/hos";
import { hosInputWindowDays, hosInputWindowStart } from "@/server/services/hos-window";

/**
 * Safety module reads (ARCHITECTURE_PLAN §7 PHASE 5). Admin + safety only
 * (`safety.access`; the audit trail needs `audit.read`). Every count on the
 * /safety header cards comes from the same function as the list it links to, so
 * a card and its list can never disagree. Reads use the user's JWT (RLS).
 * HOS numbers come from the existing engine reads (getDriverHos); nothing here
 * writes, and duty logs are never modified by the safety module.
 */

const PAGE = 1000;
export const SAFETY_PAGE_SIZE = 25;

type ViolationRule = Database["public"]["Enums"]["violation_rule"];

export const VIOLATION_RULE_LABELS: Record<ViolationRule, string> = {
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

function details(j: Json): Record<string, Json | undefined> {
  return j && typeof j === "object" && !Array.isArray(j) ? (j as Record<string, Json | undefined>) : {};
}

/** YYYY-MM-DD of `ms` in `timeZone`. */
export function localDate(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
}

const companyTimeZone = cache(async (): Promise<string> => {
  const s = await getHosSettings();
  return isValidTimeZone(s.homeTerminalTimezone) ? s.homeTerminalTimezone : "America/Chicago";
});

// ---------------------------------------------------------------------------
// Staff (assignees)
// ---------------------------------------------------------------------------
export type SafetyStaffOption = { id: string; name: string; role: "admin" | "safety" };

export const listSafetyStaff = cache(async (): Promise<SafetyStaffOption[]> => {
  await requirePermission("safety.access");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("id, full_name, role")
    .eq("is_active", true)
    .in("role", ["admin", "safety"])
    .order("full_name");
  if (error) throw new Error(`profiles: ${error.message}`);
  return (data ?? []).map((p) => ({ id: p.id, name: p.full_name, role: p.role as "admin" | "safety" }));
});

// ---------------------------------------------------------------------------
// Violations queue
// ---------------------------------------------------------------------------
export type SafetyViolationRow = {
  id: string;
  driverId: string;
  driverName: string;
  driverCode: string;
  rule: ViolationRule;
  ruleLabel: string;
  severity: "low" | "medium" | "high" | "critical";
  status: ViolationStatus;
  source: "hos_engine" | "manual" | "roadside_inspection" | "audit";
  occurredAt: string;
  endedAt: string | null;
  overByMin: number | null;
  description: string;
  rulesetVersion: string | null;
  detectedAt: string;
  assignedTo: { id: string; name: string } | null;
  resolutionNote: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  /** Engine violation closed automatically after a recalculation (cannot be reopened). */
  autoResolved: boolean;
  ongoing: boolean;
  provisional: boolean;
  driverTimezone: string;
  investigationIds: string[];
};

const VIOLATION_SELECT = `id, driver_id, rule, severity, status, source, occurred_at, ended_at, over_by_min, description,
  hos_ruleset_version, details, detected_at, assigned_to, resolution_note, resolved_by, resolved_at,
  driver:drivers!violations_driver_id_fkey(full_name, driver_code, timezone),
  assignee:profiles!violations_assigned_to_fkey(full_name),
  resolver:profiles!violations_resolved_by_fkey(full_name),
  reviews:safety_reviews!safety_reviews_violation_id_fkey(id)`;

type ViolationRowRaw = {
  id: string;
  driver_id: string;
  rule: ViolationRule;
  severity: SafetyViolationRow["severity"];
  status: ViolationStatus;
  source: SafetyViolationRow["source"];
  occurred_at: string;
  ended_at: string | null;
  over_by_min: number | null;
  description: string;
  hos_ruleset_version: string | null;
  details: Json;
  detected_at: string;
  assigned_to: string | null;
  resolution_note: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  driver: { full_name: string; driver_code: string; timezone: string | null } | null;
  assignee: { full_name: string } | null;
  resolver: { full_name: string } | null;
  reviews: { id: string }[] | null;
};

function toViolationRow(v: ViolationRowRaw, fallbackTz: string): SafetyViolationRow {
  const d = details(v.details);
  return {
    id: v.id,
    driverId: v.driver_id,
    driverName: v.driver?.full_name ?? "Unknown driver",
    driverCode: v.driver?.driver_code ?? "",
    rule: v.rule,
    ruleLabel: VIOLATION_RULE_LABELS[v.rule] ?? v.rule,
    severity: v.severity,
    status: v.status,
    source: v.source,
    occurredAt: v.occurred_at,
    endedAt: v.ended_at,
    overByMin: v.over_by_min,
    description: v.description,
    rulesetVersion: v.hos_ruleset_version,
    detectedAt: v.detected_at,
    assignedTo: v.assigned_to ? { id: v.assigned_to, name: v.assignee?.full_name ?? "Unknown user" } : null,
    resolutionNote: v.resolution_note,
    resolvedBy: v.resolved_by ? (v.resolver?.full_name ?? "Unknown user") : null,
    resolvedAt: v.resolved_at,
    autoResolved: d.resolution === "superseded_by_recalc" || d.superseded_by_recalc === true,
    ongoing: d.ongoing === true,
    provisional: d.provisional === true,
    driverTimezone: v.driver?.timezone && isValidTimeZone(v.driver.timezone) ? v.driver.timezone : fallbackTz,
    investigationIds: (v.reviews ?? []).map((r) => r.id),
  };
}

export type ViolationStatusCounts = Record<ViolationStatus | "active" | "all", number>;

/** Exact per-status counts (the queue's filter pills; `active` = the "Open violations" card). */
export async function countViolationsByStatus(): Promise<ViolationStatusCounts> {
  await requirePermission("safety.access");
  const supabase = await createClient();
  const statuses = ["open", "under_review", "confirmed", "dismissed", "resolved"] as const;
  const entries = await Promise.all(
    statuses.map(async (s) => {
      const { count, error } = await supabase.from("violations").select("id", { count: "exact", head: true }).eq("status", s);
      if (error) throw new Error(`violations: ${error.message}`);
      return [s, count ?? 0] as const;
    }),
  );
  const c = Object.fromEntries(entries) as Record<ViolationStatus, number>;
  return {
    ...c,
    active: c.open + c.under_review,
    all: c.open + c.under_review + c.confirmed + c.dismissed + c.resolved,
  };
}

export async function listSafetyViolations(
  filter: ViolationsFilter,
  currentUserId: string,
): Promise<{ rows: SafetyViolationRow[]; total: number; page: number; pageSize: number }> {
  await requirePermission("safety.access");
  const supabase = await createClient();
  const tz = await companyTimeZone();
  let q = supabase.from("violations").select(VIOLATION_SELECT, { count: "exact" });
  if (filter.status === "active") q = q.in("status", ["open", "under_review"]);
  else if (filter.status !== "all") q = q.eq("status", filter.status);
  if (filter.source !== "all") q = q.eq("source", filter.source);
  if (filter.severity !== "all") q = q.eq("severity", filter.severity);
  if (filter.driverId) q = q.eq("driver_id", filter.driverId);
  if (filter.assignee === "me") q = q.eq("assigned_to", currentUserId);
  else if (filter.assignee === "unassigned") q = q.is("assigned_to", null);
  else if (filter.assignee) q = q.eq("assigned_to", filter.assignee);
  const from = (filter.page - 1) * SAFETY_PAGE_SIZE;
  const { data, error, count } = await q
    .order("occurred_at", { ascending: false })
    .order("id", { ascending: true })
    .range(from, from + SAFETY_PAGE_SIZE - 1);
  if (error) throw new Error(`violations: ${error.message}`);
  return {
    rows: ((data ?? []) as unknown as ViolationRowRaw[]).map((v) => toViolationRow(v, tz)),
    total: count ?? 0,
    page: filter.page,
    pageSize: SAFETY_PAGE_SIZE,
  };
}

/** One violation (deep link from notifications), or null. */
export async function getSafetyViolation(id: string): Promise<SafetyViolationRow | null> {
  await requirePermission("safety.access");
  const supabase = await createClient();
  const tz = await companyTimeZone();
  const { data, error } = await supabase.from("violations").select(VIOLATION_SELECT).eq("id", id).maybeSingle();
  if (error) throw new Error(`violations: ${error.message}`);
  return data ? toViolationRow(data as unknown as ViolationRowRaw, tz) : null;
}

// ---------------------------------------------------------------------------
// Log reviews
// ---------------------------------------------------------------------------
export type LogReviewDueRow = {
  driverId: string;
  driverCode: string;
  fullName: string;
  eventsInWindow: number;
  lastEventAt: string;
  lastReviewedThrough: string | null;
};

/** Window of the "Log reviews due" rule (days). */
export const LOG_REVIEW_DUE_DAYS = 7;

export const listLogReviewsDue = cache(async (): Promise<LogReviewDueRow[]> => {
  await requirePermission("safety.access");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_safety_log_reviews_due", { p_days: LOG_REVIEW_DUE_DAYS });
  if (error) throw new Error(`get_safety_log_reviews_due: ${error.message}`);
  return (data ?? []).map((r) => ({
    driverId: r.driver_id,
    driverCode: r.driver_code,
    fullName: r.full_name,
    eventsInWindow: r.events_in_window,
    lastEventAt: r.last_event_at,
    lastReviewedThrough: r.last_reviewed_through,
  }));
});

export type LogReviewRecord = {
  id: string;
  periodStart: string | null;
  periodEnd: string | null;
  outcome: ReviewOutcome | null;
  summary: string | null;
  closedAt: string | null;
  closedBy: string | null;
};

export type LogReviewData = {
  driver: { id: string; fullName: string; driverCode: string; timezone: string };
  now: number;
  config: HosRulesetConfig;
  result: HosResult;
  /** Carrier days available for review (the engine's input window), oldest first. */
  availableDays: TimelineDayRef[];
  /** Days in the selected range. */
  days: TimelineDayRef[];
  from: string;
  to: string;
  /** Events in the range plus the last one before it (sets the starting status). */
  events: HosEvent[];
  windowStart: string;
  /** Engine violations overlapping the range. */
  violations: HosViolation[];
  previousReviews: LogReviewRecord[];
};

/**
 * Log review for one driver and date range, built from the existing engine read
 * (getDriverHos): the range must lie inside the engine's input window (the last
 * 16–17 carrier days), so every number shown is the engine's.
 */
export async function getLogReview(driverId: string, from: string | null, to: string | null): Promise<LogReviewData | null> {
  await requirePermission("safety.access");
  const hos = await getDriverHos(driverId);
  if (!hos) return null;
  const { driver, result, config, now } = hos;
  const availableDays = timelineDays(result, driver.timezone, config.dayStartLocalTime, hosInputWindowDays(config) - 1);
  const first = availableDays[0]?.date ?? localDate(now, driver.timezone);
  const last = availableDays.at(-1)?.date ?? localDate(now, driver.timezone);
  const defaultFrom = availableDays.at(-LOG_REVIEW_DUE_DAYS)?.date ?? first;
  let f = from && from >= first && from <= last ? from : defaultFrom;
  let t = to && to >= first && to <= last ? to : last;
  if (t < f) [f, t] = [t, f];
  const days = availableDays.filter((d) => d.date >= f && d.date <= t);
  const rangeStart = days[0]?.startsAt ?? now;
  const rangeEnd = days.at(-1)?.endsAt ?? now;

  const sorted = hos.events.slice().sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const inRange = sorted.filter((e) => Date.parse(e.startedAt) >= rangeStart && Date.parse(e.startedAt) < rangeEnd);
  const before = sorted.filter((e) => Date.parse(e.startedAt) < rangeStart).at(-1);
  const events = before ? [before, ...inRange] : inRange;
  const violations = result.violations.filter(
    (v) => Date.parse(v.endedAt) > rangeStart && Date.parse(v.startedAt) < rangeEnd,
  );

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("safety_reviews")
    .select("id, period_start, period_end, outcome, summary, closed_at, closer:profiles!safety_reviews_closed_by_fkey(full_name)")
    .eq("driver_id", driver.id)
    .eq("review_type", "log_review")
    .order("period_end", { ascending: false })
    .limit(20);
  if (error) throw new Error(`safety_reviews: ${error.message}`);

  return {
    driver: { id: driver.id, fullName: driver.fullName, driverCode: driver.driverCode, timezone: driver.timezone },
    now,
    config,
    result,
    availableDays,
    days,
    from: f,
    to: t,
    events,
    windowStart: new Date(hosInputWindowStart(now, config)).toISOString(),
    violations,
    previousReviews: (data ?? []).map((r) => ({
      id: r.id,
      periodStart: r.period_start,
      periodEnd: r.period_end,
      outcome: r.outcome,
      summary: r.summary,
      closedAt: r.closed_at,
      closedBy: (r.closer as { full_name: string } | null)?.full_name ?? null,
    })),
  };
}

// ---------------------------------------------------------------------------
// Investigations (safety_reviews + append-only notes)
// ---------------------------------------------------------------------------
export type ReviewNote = { id: number; authorName: string; body: string; createdAt: string };

export type SafetyReviewRow = {
  id: string;
  reviewType: ReviewType;
  status: ReviewStatus;
  title: string;
  summary: string | null;
  driver: { id: string; name: string; code: string } | null;
  load: { id: string; number: string } | null;
  violation: { id: string; label: string; occurredAt: string } | null;
  periodStart: string | null;
  periodEnd: string | null;
  assignedTo: { id: string; name: string } | null;
  openedBy: string;
  openedAt: string;
  outcome: ReviewOutcome | null;
  closedBy: string | null;
  closedAt: string | null;
  noteCount: number;
};

const REVIEW_SELECT = `id, review_type, status, title, summary, driver_id, load_id, violation_id, period_start, period_end,
  assigned_to, opened_at, outcome, closed_at,
  driver:drivers!safety_reviews_driver_id_fkey(full_name, driver_code),
  load:loads!safety_reviews_load_id_fkey(load_number),
  violation:violations!safety_reviews_violation_id_fkey(rule, occurred_at),
  assignee:profiles!safety_reviews_assigned_to_fkey(full_name),
  opener:profiles!safety_reviews_opened_by_fkey(full_name),
  closer:profiles!safety_reviews_closed_by_fkey(full_name),
  notes:safety_review_notes(count)`;

type ReviewRaw = {
  id: string;
  review_type: ReviewType;
  status: ReviewStatus;
  title: string;
  summary: string | null;
  driver_id: string | null;
  load_id: string | null;
  violation_id: string | null;
  period_start: string | null;
  period_end: string | null;
  assigned_to: string | null;
  opened_at: string;
  outcome: ReviewOutcome | null;
  closed_at: string | null;
  driver: { full_name: string; driver_code: string } | null;
  load: { load_number: string } | null;
  violation: { rule: ViolationRule; occurred_at: string } | null;
  assignee: { full_name: string } | null;
  opener: { full_name: string } | null;
  closer: { full_name: string } | null;
  notes: { count: number }[] | null;
};

function toReviewRow(r: ReviewRaw): SafetyReviewRow {
  return {
    id: r.id,
    reviewType: r.review_type,
    status: r.status,
    title: r.title,
    summary: r.summary,
    driver: r.driver_id ? { id: r.driver_id, name: r.driver?.full_name ?? "Unknown driver", code: r.driver?.driver_code ?? "" } : null,
    load: r.load_id ? { id: r.load_id, number: r.load?.load_number ?? "Load" } : null,
    violation: r.violation_id
      ? {
          id: r.violation_id,
          label: r.violation ? VIOLATION_RULE_LABELS[r.violation.rule] : "Violation",
          occurredAt: r.violation?.occurred_at ?? "",
        }
      : null,
    periodStart: r.period_start,
    periodEnd: r.period_end,
    assignedTo: r.assigned_to ? { id: r.assigned_to, name: r.assignee?.full_name ?? "Unknown user" } : null,
    openedBy: r.opener?.full_name ?? "Unknown user",
    openedAt: r.opened_at,
    outcome: r.outcome,
    closedBy: r.closer?.full_name ?? null,
    closedAt: r.closed_at,
    noteCount: r.notes?.[0]?.count ?? 0,
  };
}

export async function listSafetyReviews(opts: {
  status: ReviewStatus | "active" | "all";
  driverId?: string;
  includeLogReviews?: boolean;
  limit?: number;
}): Promise<SafetyReviewRow[]> {
  await requirePermission("safety.access");
  const supabase = await createClient();
  let q = supabase.from("safety_reviews").select(REVIEW_SELECT);
  if (opts.status === "active") q = q.in("status", ["open", "in_progress"]);
  else if (opts.status !== "all") q = q.eq("status", opts.status);
  if (!opts.includeLogReviews) q = q.neq("review_type", "log_review");
  if (opts.driverId) q = q.eq("driver_id", opts.driverId);
  const { data, error } = await q.order("opened_at", { ascending: false }).limit(Math.min(opts.limit ?? 200, 500));
  if (error) throw new Error(`safety_reviews: ${error.message}`);
  return ((data ?? []) as unknown as ReviewRaw[]).map(toReviewRow);
}

export async function getSafetyReview(id: string): Promise<{ review: SafetyReviewRow; notes: ReviewNote[] } | null> {
  await requirePermission("safety.access");
  const supabase = await createClient();
  const [{ data, error }, notes] = await Promise.all([
    supabase.from("safety_reviews").select(REVIEW_SELECT).eq("id", id).maybeSingle(),
    supabase
      .from("safety_review_notes")
      .select("id, body, created_at, author:profiles!safety_review_notes_author_id_fkey(full_name)")
      .eq("review_id", id)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true }),
  ]);
  if (error) throw new Error(`safety_reviews: ${error.message}`);
  if (notes.error) throw new Error(`safety_review_notes: ${notes.error.message}`);
  if (!data) return null;
  return {
    review: toReviewRow(data as unknown as ReviewRaw),
    notes: (notes.data ?? []).map((n) => ({
      id: n.id,
      body: n.body,
      createdAt: n.created_at,
      authorName: (n.author as { full_name: string } | null)?.full_name ?? "Unknown user",
    })),
  };
}

export type LinkOption = { id: string; label: string };

/** Options for "Open investigation": drivers, recent loads, recent violations. */
export async function getInvestigationLinkOptions(): Promise<{
  drivers: LinkOption[];
  loads: LinkOption[];
  violations: LinkOption[];
}> {
  await requirePermission("safety.access");
  const supabase = await createClient();
  const [drivers, loads, violations] = await Promise.all([
    supabase.from("drivers").select("id, full_name, driver_code").neq("employment_status", "terminated").order("full_name").limit(500),
    supabase.from("loads").select("id, load_number, status").order("created_at", { ascending: false }).limit(200),
    supabase
      .from("violations")
      .select("id, rule, occurred_at, status, driver:drivers!violations_driver_id_fkey(full_name)")
      .order("occurred_at", { ascending: false })
      .limit(200),
  ]);
  for (const r of [drivers, loads, violations]) if (r.error) throw new Error(`investigation options: ${r.error.message}`);
  return {
    drivers: (drivers.data ?? []).map((d) => ({ id: d.id, label: `${d.full_name} (${d.driver_code})` })),
    loads: (loads.data ?? []).map((l) => ({ id: l.id, label: `${l.load_number} · ${l.status.replace(/_/g, " ")}` })),
    violations: (violations.data ?? []).map((v) => ({
      id: v.id,
      label: `${VIOLATION_RULE_LABELS[v.rule]} — ${(v.driver as { full_name: string } | null)?.full_name ?? "driver"} · ${v.occurred_at.slice(0, 10)} · ${v.status.replace(/_/g, " ")}`,
    })),
  };
}

// ---------------------------------------------------------------------------
// Expirations (reuses the /documents/expirations query)
// ---------------------------------------------------------------------------
export type SafetyExpirationRow = ComplianceExpirationRow & { kind: Exclude<ExpirationKind, "all"> | "other" };

export const listSafetyExpirations = cache(async (): Promise<{ rows: SafetyExpirationRow[]; total: number }> => {
  await requirePermission("safety.access");
  const { rows, total } = await listComplianceExpirations("all");
  const docIds = rows.map((r) => r.documentId).filter((id): id is string => !!id);
  const insurance = new Set<string>();
  if (docIds.length) {
    const supabase = await createClient();
    const { data, error } = await supabase.from("documents").select("id").in("id", docIds).eq("document_type", "insurance");
    if (error) throw new Error(`documents: ${error.message}`);
    for (const d of data ?? []) insurance.add(d.id);
  }
  return {
    total,
    rows: rows.map((r) => ({
      ...r,
      kind:
        r.documentId && insurance.has(r.documentId)
          ? "insurance"
          : !r.documentId && r.subjectType === "driver" && r.item === "CDL"
            ? "cdl"
            : !r.documentId && r.subjectType === "driver" && r.item === "Medical card"
              ? "medical_card"
              : "other",
    })),
  };
});

// ---------------------------------------------------------------------------
// Missing documents (src/domain/compliance/required-docs.ts)
// ---------------------------------------------------------------------------
async function readAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  what: string,
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(`${what}: ${error.message}`);
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) return out;
  }
}

export type MissingDocRow = MissingDocItem & { href: string };

export const listMissingDocuments = cache(async (): Promise<MissingDocRow[]> => {
  await requirePermission("safety.access");
  const supabase = await createClient();
  const tz = await companyTimeZone();
  const now = Date.now();
  const sinceIso = new Date(now - REQUIRED_DOCS_CONFIG.loadLookbackDays * 86_400_000).toISOString();
  const types = [
    ...REQUIRED_DOCS_CONFIG.driverDocTypes,
    ...REQUIRED_DOCS_CONFIG.loadDocTypes,
    ...REQUIRED_DOCS_CONFIG.truckDocTypes,
  ];
  const [drivers, trucks, loads, docs] = await Promise.all([
    readAll(
      (a, b) => supabase.from("drivers").select("id, full_name, driver_code, employment_status").eq("employment_status", "active").order("id").range(a, b),
      "drivers",
    ),
    readAll((a, b) => supabase.from("trucks").select("id, unit_number, status").neq("status", "retired").order("id").range(a, b), "trucks"),
    readAll(
      (a, b) =>
        supabase
          .from("loads")
          .select("id, load_number, status, actual_delivery_at")
          .eq("status", "delivered")
          .gte("actual_delivery_at", sinceIso)
          .order("id")
          .range(a, b),
      "loads",
    ),
    readAll(
      (a, b) =>
        supabase
          .from("documents")
          .select("id, document_type, driver_id, load_id, truck_id, trailer_id, issued_on, expires_on, uploaded_at, review_status, archived_at")
          .in("document_type", types)
          .is("archived_at", null)
          .order("id")
          .range(a, b),
      "documents",
    ),
  ]);
  const documents: DocumentFact[] = docs.map((d) => ({
    id: d.id,
    documentType: d.document_type,
    driverId: d.driver_id,
    loadId: d.load_id,
    truckId: d.truck_id,
    trailerId: d.trailer_id,
    issuedOn: d.issued_on,
    expiresOn: d.expires_on,
    uploadedOn: localDate(Date.parse(d.uploaded_at), tz),
    reviewStatus: d.review_status,
    archived: d.archived_at !== null,
  }));
  const items = findMissingDocuments({
    drivers: drivers.map((d) => ({ id: d.id, label: `${d.full_name} (${d.driver_code})`, employmentStatus: d.employment_status })),
    trucks: trucks.map((t) => ({ id: t.id, label: t.unit_number, status: t.status })),
    loads: loads.map((l) => ({ id: l.id, label: l.load_number, status: l.status, deliveredAt: l.actual_delivery_at })),
    documents,
    today: localDate(now, tz),
    now,
  });
  return items.map((i) => ({
    ...i,
    href: i.subjectType === "driver" ? `/drivers/${i.subjectId}` : i.subjectType === "truck" ? `/trucks/${i.subjectId}` : `/loads/${i.subjectId}`,
  }));
});

// ---------------------------------------------------------------------------
// Header cards
// ---------------------------------------------------------------------------
export type SafetyOverview = {
  hosWarnings: number | null;
  openViolations: number;
  pendingCorrections: number;
  logReviewsDue: number;
  missingDocuments: number;
  cdlExpiring: number;
  insuranceExpiring: number;
  medicalExpiring: number;
};

export async function getSafetyOverview(): Promise<SafetyOverview> {
  await requirePermission("safety.access");
  const [dash, violations, corrections, due, missing, expirations] = await Promise.all([
    getDashboardStats("all"),
    countViolationsByStatus(),
    countCorrectionsByStatus({}),
    listLogReviewsDue(),
    listMissingDocuments(),
    listSafetyExpirations(),
  ]);
  const kinds = (k: SafetyExpirationRow["kind"]) => expirations.rows.filter((r) => r.kind === k).length;
  return {
    hosWarnings: dash.stats.hos_warnings,
    openViolations: violations.active,
    pendingCorrections: corrections.pending,
    logReviewsDue: due.length,
    missingDocuments: missing.length,
    cdlExpiring: kinds("cdl"),
    insuranceExpiring: kinds("insurance"),
    medicalExpiring: kinds("medical_card"),
  };
}

// ---------------------------------------------------------------------------
// Driver compliance history
// ---------------------------------------------------------------------------
export type HistoryItem = {
  key: string;
  at: string;
  kind: "violation" | "review" | "correction" | "document";
  title: string;
  detail: string | null;
  status: string | null;
  href: string | null;
};

export async function getDriverComplianceHistory(driverId: string): Promise<{
  driver: { id: string; name: string; code: string; timezone: string };
  items: HistoryItem[];
} | null> {
  await requirePermission("safety.access");
  const supabase = await createClient();
  const tz = await companyTimeZone();
  const { data: driver, error } = await supabase
    .from("drivers")
    .select("id, full_name, driver_code, timezone")
    .eq("id", driverId)
    .maybeSingle();
  if (error) throw new Error(`drivers: ${error.message}`);
  if (!driver) return null;
  const [violations, reviews, corrections, documents] = await Promise.all([
    supabase
      .from("violations")
      .select("id, rule, severity, status, source, occurred_at, description, resolution_note, resolved_at")
      .eq("driver_id", driverId)
      .order("occurred_at", { ascending: false })
      .limit(200),
    listSafetyReviews({ status: "all", driverId, includeLogReviews: true, limit: 200 }),
    listCorrections({ driverId, status: "all", limit: 200 }),
    supabase
      .from("documents")
      .select("id, document_type, title, uploaded_at, review_status, reviewed_at, review_note, archived_at, expires_on")
      .eq("driver_id", driverId)
      .order("uploaded_at", { ascending: false })
      .limit(200),
  ]);
  if (violations.error) throw new Error(`violations: ${violations.error.message}`);
  if (documents.error) throw new Error(`documents: ${documents.error.message}`);

  const items: HistoryItem[] = [];
  for (const v of violations.data ?? []) {
    items.push({
      key: `v:${v.id}`,
      at: v.occurred_at,
      kind: "violation",
      title: `Violation: ${VIOLATION_RULE_LABELS[v.rule]} (${v.severity})`,
      detail: v.resolution_note
        ? `${v.description} — ${["resolved", "dismissed", "confirmed"].includes(v.status) ? "Resolution" : "Note"}: ${v.resolution_note}`
        : v.description,
      status: v.status,
      href: `/safety?tab=violations&status=all&driver=${driverId}`,
    });
  }
  for (const r of reviews) {
    items.push({
      key: `r:${r.id}`,
      at: r.openedAt,
      kind: "review",
      title: `${r.reviewType === "log_review" ? "Log review" : "Investigation"}: ${r.title}`,
      detail: [r.outcome ? `Outcome: ${r.outcome.replace(/_/g, " ")}` : null, r.summary].filter(Boolean).join(" — ") || null,
      status: r.status,
      href: r.reviewType === "log_review" ? null : `/safety?tab=investigations&review=${r.id}`,
    });
  }
  for (const c of corrections as CorrectionView[]) {
    items.push({
      key: `c:${c.id}`,
      at: c.requestedAt,
      kind: "correction",
      title: `Log correction (${c.kind}) requested by ${c.requestedBy.name}`,
      detail: [c.reason, c.reviewNote ? `Review: ${c.reviewNote}` : null].filter(Boolean).join(" — "),
      status: c.status,
      href: `/hos/${driverId}`,
    });
  }
  for (const d of documents.data ?? []) {
    items.push({
      key: `d:${d.id}:up`,
      at: d.uploaded_at,
      kind: "document",
      title: `Document uploaded: ${d.title}`,
      detail: `${d.document_type.replace(/_/g, " ")}${d.expires_on ? ` · expires ${d.expires_on}` : ""}`,
      status: null,
      href: `/documents?doc=${d.id}`,
    });
    if (d.reviewed_at && d.review_status !== "pending") {
      items.push({
        key: `d:${d.id}:rv`,
        at: d.reviewed_at,
        kind: "document",
        title: `Document ${d.review_status}: ${d.title}`,
        detail: d.review_note,
        status: d.review_status,
        href: `/documents?doc=${d.id}`,
      });
    }
    if (d.archived_at) {
      items.push({
        key: `d:${d.id}:ar`,
        at: d.archived_at,
        kind: "document",
        title: `Document archived: ${d.title}`,
        detail: null,
        status: null,
        href: null,
      });
    }
  }
  items.sort((a, b) => b.at.localeCompare(a.at) || a.key.localeCompare(b.key));
  return {
    driver: {
      id: driver.id,
      name: driver.full_name,
      code: driver.driver_code,
      timezone: driver.timezone && isValidTimeZone(driver.timezone) ? driver.timezone : tz,
    },
    items,
  };
}

// ---------------------------------------------------------------------------
// Audit trail
// ---------------------------------------------------------------------------
export type AuditRow = {
  id: number;
  occurredAt: string;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
  action: string;
  tableName: string | null;
  recordId: string | null;
  oldData: Json | null;
  newData: Json | null;
  changedFields: string[] | null;
  context: Json;
};

export const AUDIT_TABLES = [
  "profiles",
  "company_settings",
  "drivers",
  "trucks",
  "trailers",
  "driver_assignments",
  "duty_status_events",
  "duty_event_corrections",
  "loads",
  "load_assignments",
  "documents",
  "violations",
  "safety_reviews",
  "safety_review_notes",
] as const;

/** Local day bounds in the company timezone → ISO instants. */
function dayStartIso(day: string, tz: string): string {
  // Find the UTC instant whose local date in `tz` is `day` at 00:00 (DST-safe within ±14 h).
  const guess = Date.parse(`${day}T00:00:00Z`);
  const offsetMin = (ms: number) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).formatToParts(ms);
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
    return (asUtc - ms) / 60_000;
  };
  let ms = guess - offsetMin(guess) * 60_000;
  ms = guess - offsetMin(ms) * 60_000;
  return new Date(ms).toISOString();
}

function nextDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export async function listAuditLogs(
  filter: AuditFilter,
): Promise<{ rows: AuditRow[]; total: number; page: number; pageSize: number; timeZone: string; actors: LinkOption[] }> {
  await requirePermission("audit.read");
  const supabase = await createClient();
  const tz = await companyTimeZone();
  let q = supabase
    .from("audit_logs")
    .select("id, occurred_at, actor_id, actor_role, action, table_name, record_id, old_data, new_data, changed_fields, context", {
      count: "exact",
    });
  if (filter.actorId) q = q.eq("actor_id", filter.actorId);
  if (filter.action) q = q.ilike("action", `${filter.action.replace(/[%_]/g, (m) => `\\${m}`)}%`);
  if (filter.table) q = q.eq("table_name", filter.table);
  if (filter.recordId) q = q.eq("record_id", filter.recordId);
  if (filter.from) q = q.gte("occurred_at", dayStartIso(filter.from, tz));
  if (filter.to) q = q.lt("occurred_at", dayStartIso(nextDay(filter.to), tz));
  const from = (filter.page - 1) * SAFETY_PAGE_SIZE;
  const [{ data, error, count }, profiles] = await Promise.all([
    q.order("occurred_at", { ascending: false }).order("id", { ascending: false }).range(from, from + SAFETY_PAGE_SIZE - 1),
    supabase.from("profiles").select("id, full_name").order("full_name"),
  ]);
  if (error) throw new Error(`audit_logs: ${error.message}`);
  if (profiles.error) throw new Error(`profiles: ${profiles.error.message}`);
  const names = new Map((profiles.data ?? []).map((p) => [p.id, p.full_name]));
  return {
    rows: (data ?? []).map((r) => ({
      id: r.id,
      occurredAt: r.occurred_at,
      actorId: r.actor_id,
      actorName: r.actor_id ? (names.get(r.actor_id) ?? "Deleted user") : null,
      actorRole: r.actor_role,
      action: r.action,
      tableName: r.table_name,
      recordId: r.record_id,
      oldData: r.old_data,
      newData: r.new_data,
      changedFields: r.changed_fields,
      context: r.context,
    })),
    total: count ?? 0,
    page: filter.page,
    pageSize: SAFETY_PAGE_SIZE,
    timeZone: tz,
    actors: (profiles.data ?? []).map((p) => ({ id: p.id, label: p.full_name })),
  };
}

/** Company timezone (labels). */
export async function getSafetyTimeZone(): Promise<string> {
  await requirePermission("safety.access");
  return companyTimeZone();
}
