import { ArrowRight } from "lucide-react";

import { StatusBadge } from "@/components/shared/status-badge";
import { formatInTz } from "@/domain/format";

import type { LoadAssignmentEntry, LoadHistoryEntry } from "./types";

/** Status history from load_status_history (newest first): from → to, actor, time, note. */
export function LoadHistoryTimeline({ entries, timeZone }: { entries: LoadHistoryEntry[]; timeZone: string }) {
  if (!entries.length) return <p className="text-sm text-muted-foreground">No status changes yet.</p>;
  return (
    <ol className="relative space-y-4 border-l pl-5" data-testid="load-history">
      {entries.map((h) => (
        <li key={h.id} className="relative" data-testid="load-history-row" data-to={h.toStatus}>
          <span className="absolute top-1.5 -left-[25px] size-2.5 rounded-full border-2 border-background bg-primary ring-1 ring-border" aria-hidden />
          <div className="flex flex-wrap items-center gap-1.5">
            {h.fromStatus ? (
              <>
                <StatusBadge domain="load" value={h.fromStatus} dot={false} className="opacity-70" />
                <ArrowRight className="size-3 text-muted-foreground" aria-hidden />
              </>
            ) : null}
            <StatusBadge domain="load" value={h.toStatus} />
            {!h.fromStatus ? <span className="text-xs text-muted-foreground">created</span> : null}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            <time dateTime={h.changedAt}>{formatInTz(h.changedAt, timeZone, "datetime")}</time>
            {" · "}
            <span data-testid="load-history-actor">{h.changedByName ?? "System / import"}</span>
          </div>
          {h.note ? <p className="mt-1 text-sm">{h.note}</p> : null}
        </li>
      ))}
    </ol>
  );
}

/** Every driver assignment the load has had (current first). */
export function LoadAssignmentHistory({ entries, timeZone }: { entries: LoadAssignmentEntry[]; timeZone: string }) {
  if (!entries.length) return <p className="text-sm text-muted-foreground">Never assigned.</p>;
  return (
    <ul className="divide-y text-sm" data-testid="load-assignment-history">
      {entries.map((a) => (
        <li key={a.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2">
          <span>
            <span className="font-medium">{a.driverName}</span>
            {a.coDriverName ? <span className="text-muted-foreground"> + {a.coDriverName}</span> : null}
            <span className="ml-1 font-mono text-xs text-muted-foreground">
              {[a.truckUnit, a.trailerUnit].filter(Boolean).join(" / ") || "no equipment"}
            </span>
          </span>
          <span className="text-xs text-muted-foreground">
            {formatInTz(a.assignedAt, timeZone, "short")}
            {a.assignedByName ? ` by ${a.assignedByName}` : ""}
            {a.unassignedAt
              ? ` → ended ${formatInTz(a.unassignedAt, timeZone, "short")}${a.unassignedByName ? ` by ${a.unassignedByName}` : ""}`
              : " · current"}
          </span>
          {a.note ? <span className="w-full text-xs text-muted-foreground">{a.note}</span> : null}
        </li>
      ))}
    </ul>
  );
}
