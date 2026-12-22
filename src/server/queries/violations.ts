import "server-only";

import type { ViolationView } from "@/components/hos/correction-types";
import { requireStaff } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { Database, Json } from "@/lib/supabase/database.types";

/**
 * Violations for the driver HOS page and the safety module. Engine violations
 * (source = 'hos_engine') carry flags in `details`: ongoing, provisional,
 * superseded_by_recalc (the engine no longer finds it after a recalculation —
 * never deleted; Safety dismisses it with a note). Reads with the user's JWT.
 */

const RULE_LABELS: Record<Database["public"]["Enums"]["violation_rule"], string> = {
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

function flag(details: Json, key: string): boolean {
  return Boolean(details && typeof details === "object" && !Array.isArray(details) && details[key] === true);
}

export async function listViolations(
  opts: {
    driverId?: string;
    statuses?: ViolationView["status"][];
    source?: ViolationView["source"];
    limit?: number;
  } = {},
): Promise<ViolationView[]> {
  await requireStaff();
  const supabase = await createClient();
  let q = supabase
    .from("violations")
    .select(
      "id, driver_id, rule, severity, status, source, occurred_at, ended_at, over_by_min, description, hos_ruleset_version, details, detected_at, driver:drivers!violations_driver_id_fkey(full_name, driver_code)",
    );
  if (opts.driverId) q = q.eq("driver_id", opts.driverId);
  if (opts.statuses?.length) q = q.in("status", opts.statuses);
  if (opts.source) q = q.eq("source", opts.source);
  const { data, error } = await q
    .order("occurred_at", { ascending: false })
    .limit(Math.min(Math.max(opts.limit ?? 50, 1), 200));
  if (error) throw new Error(`violations: ${error.message}`);
  return (data ?? []).map((v) => {
    const driver = v.driver as { full_name: string; driver_code: string } | null;
    return {
      id: v.id,
      driverId: v.driver_id,
      driverName: driver?.full_name ?? "Unknown driver",
      driverCode: driver?.driver_code ?? "",
      rule: v.rule,
      ruleLabel: RULE_LABELS[v.rule] ?? v.rule,
      severity: v.severity,
      status: v.status,
      source: v.source,
      occurredAt: v.occurred_at,
      endedAt: v.ended_at,
      overByMin: v.over_by_min,
      description: v.description,
      rulesetVersion: v.hos_ruleset_version,
      ongoing: flag(v.details, "ongoing"),
      provisional: flag(v.details, "provisional"),
      supersededByRecalc: flag(v.details, "superseded_by_recalc"),
      detectedAt: v.detected_at,
    };
  });
}
