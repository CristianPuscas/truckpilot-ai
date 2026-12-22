import "server-only";

import { requireStaff } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

/**
 * Compliance expirations (v_compliance_expirations, state expiring | expired): the
 * list behind the dashboard's "Expiring or expired items" count. Same rows and the
 * same scope rule as get_dashboard_stats.expiring_items: `mine` (dispatchers only)
 * keeps driver items of drivers.dispatcher_id = auth.uid().
 */
export type ComplianceScope = "all" | "mine";

export type ComplianceExpirationRow = {
  key: string;
  subjectType: "driver" | "truck" | "trailer" | "load" | "company";
  subjectId: string | null;
  subjectLabel: string | null;
  item: string;
  expiresOn: string;
  daysRemaining: number;
  state: "expiring" | "expired";
  documentId: string | null;
  href: string | null;
};

/** Upper bound for one page render; the count is always exact. */
export const COMPLIANCE_EXPIRATIONS_LIMIT = 500;

function subjectHref(r: { subject_type: string; subject_id: string | null; document_id: string | null }): string | null {
  if (r.document_id) return `/documents?doc=${r.document_id}`;
  if (!r.subject_id) return null;
  switch (r.subject_type) {
    case "driver":
      return `/drivers/${r.subject_id}`;
    case "truck":
      return `/trucks/${r.subject_id}`;
    case "trailer":
      return `/trucks/trailers/${r.subject_id}`;
    case "load":
      return `/loads/${r.subject_id}`;
    default:
      return null;
  }
}

export async function listComplianceExpirations(
  scope: ComplianceScope,
): Promise<{ rows: ComplianceExpirationRow[]; total: number }> {
  const staff = await requireStaff();
  const supabase = await createClient();

  let driverIds: string[] | null = null;
  if (scope === "mine" && staff.role === "dispatcher") {
    const { data, error } = await supabase.from("drivers").select("id").eq("dispatcher_id", staff.userId);
    if (error) throw new Error(`compliance expirations (drivers): ${error.message}`);
    driverIds = (data ?? []).map((d) => d.id);
    if (driverIds.length === 0) return { rows: [], total: 0 };
  }

  let query = supabase
    .from("v_compliance_expirations")
    .select("subject_type, subject_id, subject_label, item, expires_on, days_remaining, state, document_id", {
      count: "exact",
    })
    .in("state", ["expiring", "expired"]);
  if (driverIds) query = query.eq("subject_type", "driver").in("subject_id", driverIds);
  const { data, error, count } = await query
    .order("expires_on", { ascending: true })
    .order("subject_label", { ascending: true })
    .order("item", { ascending: true })
    .limit(COMPLIANCE_EXPIRATIONS_LIMIT);
  if (error) throw new Error(`compliance expirations: ${error.message}`);

  const rows = (data ?? []).map((r, i) => ({
    key: `${r.subject_type}:${r.subject_id ?? "company"}:${r.document_id ?? r.item}:${i}`,
    subjectType: r.subject_type as ComplianceExpirationRow["subjectType"],
    subjectId: r.subject_id,
    subjectLabel: r.subject_label,
    item: r.item ?? "",
    expiresOn: r.expires_on ?? "",
    daysRemaining: Number(r.days_remaining ?? 0),
    state: r.state as ComplianceExpirationRow["state"],
    documentId: r.document_id,
    href: subjectHref({ subject_type: r.subject_type ?? "", subject_id: r.subject_id, document_id: r.document_id }),
  }));
  return { rows, total: count ?? rows.length };
}
