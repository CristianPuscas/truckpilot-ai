/**
 * The report catalog (ARCHITECTURE_PLAN §7 PHASE 5 "Reports" table, §6.6).
 * Single source for the /reports index, the report pages, the export route and
 * the Proxy's 403 layer. Isomorphic and pure.
 */
import { can, type Permission } from "@/lib/auth/permissions";
import type { AppRole } from "@/lib/auth/roles";

export const REPORT_SLUGS = [
  "driver-activity",
  "hos-usage",
  "cycle-utilization",
  "load-performance",
  "miles-driven",
  "revenue",
  "delivery-performance",
  "compliance-events",
] as const;

export type ReportSlug = (typeof REPORT_SLUGS)[number];
export type ReportKind = "operations" | "financial" | "compliance";

export type ReportDefinition = {
  slug: ReportSlug;
  title: string;
  /** One line for the index card. */
  summary: string;
  kind: ReportKind;
  permission: Permission;
  /** Longest allowed from–to span in days (inclusive). */
  maxDays: number;
};

export const REPORT_KIND_LABELS: Record<ReportKind, string> = {
  operations: "Operations",
  financial: "Financial",
  compliance: "Compliance",
};

const PERMISSION_BY_KIND = {
  operations: "reports.operations",
  financial: "reports.financial",
  compliance: "reports.compliance",
} as const satisfies Record<ReportKind, Permission>;

/** Default range: the last 30 local days including today. */
export const DEFAULT_REPORT_DAYS = 30;
/** Most reports run one SQL query; up to a year (matches the RPC limit of 367 days). */
export const MAX_REPORT_DAYS = 366;
/** Cycle utilization runs the HOS engine once per driver per day: keep it to a quarter. */
export const MAX_CYCLE_REPORT_DAYS = 92;

function def(slug: ReportSlug, title: string, kind: ReportKind, summary: string, maxDays = MAX_REPORT_DAYS): ReportDefinition {
  return { slug, title, kind, summary, permission: PERMISSION_BY_KIND[kind], maxDays };
}

export const REPORTS: Record<ReportSlug, ReportDefinition> = {
  "driver-activity": def(
    "driver-activity",
    "Driver activity",
    "operations",
    "Driving, on-duty, sleeper and off-duty hours per driver, with delivered loads and miles.",
  ),
  "hos-usage": def(
    "hos-usage",
    "HOS usage",
    "compliance",
    "Average and peak daily drive and on-duty hours; drivers near their limits.",
  ),
  "cycle-utilization": def(
    "cycle-utilization",
    "Cycle utilization",
    "compliance",
    "Cycle hours used versus the 60/7 or 70/8 limit, per driver and day, from the HOS engine.",
    MAX_CYCLE_REPORT_DAYS,
  ),
  "load-performance": def(
    "load-performance",
    "Load performance",
    "financial",
    "Loads by status and average planned and actual transit time.",
  ),
  "miles-driven": def(
    "miles-driven",
    "Miles driven",
    "operations",
    "Loaded and deadhead miles of delivered loads per driver and truck.",
  ),
  revenue: def(
    "revenue",
    "Revenue per load / per mile",
    "financial",
    "Revenue of delivered loads: total, average per load and per mile, by broker and driver.",
  ),
  "delivery-performance": def(
    "delivery-performance",
    "Delivery performance",
    "operations",
    "On-time delivery rate per driver and the list of late deliveries.",
  ),
  "compliance-events": def(
    "compliance-events",
    "Compliance events",
    "compliance",
    "Violations, log corrections and safety reviews by type and outcome.",
  ),
};

export function isReportSlug(value: string): value is ReportSlug {
  return (REPORT_SLUGS as readonly string[]).includes(value);
}

export function canViewReport(role: AppRole | null | undefined, slug: ReportSlug): boolean {
  return can(role, REPORTS[slug].permission);
}

/** Reports `role` may open, in catalog order. */
export function reportsForRole(role: AppRole | null | undefined): ReportDefinition[] {
  return REPORT_SLUGS.filter((s) => canViewReport(role, s)).map((s) => REPORTS[s]);
}

/**
 * `/reports/<slug>` → permission, for reports that need more than
 * `reports.operations` (the /reports module itself). Feeds the Proxy 403 layer.
 */
export function reportSubRoutePermissions(): Record<string, Permission> {
  const out: Record<string, Permission> = {};
  for (const slug of REPORT_SLUGS) {
    const p = REPORTS[slug].permission;
    if (p !== "reports.operations") out[`/reports/${slug}`] = p;
  }
  return out;
}
