import { ScrollText } from "lucide-react";

import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { formatInTz } from "@/domain/format";
import type { AuditEntry } from "./types";

const FIELD_LABELS: Record<string, string> = {
  full_name: "Name",
  driver_code: "Driver code",
  phone: "Phone",
  email: "Email",
  cdl_number: "CDL number",
  cdl_state: "CDL state",
  cdl_class: "CDL class",
  cdl_expires_on: "CDL expiration",
  medical_card_expires_on: "Medical card expiration",
  employment_status: "Employment status",
  hire_date: "Hire date",
  termination_date: "Termination date",
  timezone: "Time zone",
  home_state: "Home state",
  dispatcher_id: "Dispatcher",
  notes: "Notes",
  effective_to: "Ended at",
};

function show(value: unknown, timeZone: string): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    try {
      return formatInTz(value, timeZone, "datetime");
    } catch {
      return value;
    }
  }
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > 80 ? `${text.slice(0, 77)}…` : text;
}

function describe(e: AuditEntry, units: { truck: Map<string, string>; trailer: Map<string, string>; driver: Map<string, string> }): string {
  if (e.tableName === "driver_assignments") {
    const d = e.newData ?? e.oldData ?? {};
    const parts = [
      d.truck_id ? `truck ${units.truck.get(String(d.truck_id)) ?? "…"}` : null,
      d.trailer_id ? `trailer ${units.trailer.get(String(d.trailer_id)) ?? "…"}` : null,
      d.co_driver_id ? `co-driver ${units.driver.get(String(d.co_driver_id)) ?? "…"}` : null,
    ].filter(Boolean);
    const what = parts.length ? parts.join(", ") : "assignment";
    if (e.action === "insert") return `Assigned ${what}`;
    if (e.action === "update" && e.changes.some((c) => c.field === "effective_to")) return `Ended assignment (${what})`;
    if (e.action === "delete") return `Deleted assignment (${what})`;
    return `Updated assignment (${what})`;
  }
  switch (e.action) {
    case "insert":
      return "Driver record created";
    case "update":
      return "Driver record updated";
    case "delete":
      return "Driver record deleted";
    case "driver.deactivated": {
      const status = String(e.context.status ?? "inactive");
      const ended = Number(e.context.ended_assignments ?? 0);
      return `Deactivated (${status})${ended ? ` · ended ${ended} assignment${ended === 1 ? "" : "s"}` : ""}`;
    }
    default:
      return e.action;
  }
}

/** Audit trail for one driver (admin & Safety only — RLS on audit_logs agrees). */
export function DriverAuditHistory({
  entries,
  timeZone,
  names,
}: {
  entries: AuditEntry[];
  timeZone: string;
  names: { truck: Map<string, string>; trailer: Map<string, string>; driver: Map<string, string>; dispatcher: Map<string, string> };
}) {
  if (entries.length === 0) {
    return (
      <EmptyState variant="card" icon={ScrollText} title="No history recorded" description="Changes to this driver will appear here." />
    );
  }
  return (
    <div className="rounded-lg border bg-card shadow-xs">
      <ol className="divide-y">
        {entries.map((e) => (
          <li key={e.id} className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:gap-6">
            <div className="w-44 shrink-0 text-xs text-muted-foreground tabular-nums">
              {formatInTz(e.occurredAt, timeZone, "datetime")}
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium text-foreground">{describe(e, names)}</span>
                <span className="text-muted-foreground">by {e.actorName ?? "System"}</span>
                {e.actorRole ? <StatusBadge domain="role" value={e.actorRole} dot={false} /> : null}
              </div>
              {e.tableName === "drivers" && e.action === "update" && e.changes.length ? (
                <ul className="space-y-0.5 text-xs text-muted-foreground">
                  {e.changes.map((c) => (
                    <li key={c.field}>
                      <span className="font-medium text-foreground/80">{FIELD_LABELS[c.field] ?? c.field}</span>:{" "}
                      {c.field === "dispatcher_id"
                        ? `${names.dispatcher.get(String(c.from)) ?? show(c.from, timeZone)} → ${names.dispatcher.get(String(c.to)) ?? show(c.to, timeZone)}`
                        : `${show(c.from, timeZone)} → ${show(c.to, timeZone)}`}
                    </li>
                  ))}
                </ul>
              ) : null}
              {e.action === "driver.deactivated" && e.context.reason ? (
                <p className="text-xs text-muted-foreground">Reason: {String(e.context.reason)}</p>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
      <p className="border-t px-4 py-2 text-xs text-muted-foreground">
        Latest {entries.length} events · times in {timeZone}. Visible to Admin and Safety only.
      </p>
    </div>
  );
}
