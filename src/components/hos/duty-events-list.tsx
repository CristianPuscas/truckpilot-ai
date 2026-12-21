import type { ReactNode } from "react";

import { StatusBadge } from "@/components/shared/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatInTz } from "@/domain/format";

import { SPECIAL_LABELS } from "./hos-format";
import { OriginBadge } from "./origin-badge";
import type { HosEvent } from "./types";

type DutyEventsListProps = {
  events: HosEvent[];
  timeZone: string;
  /** Start of the engine window (ISO); events before it only set the initial status. */
  windowStart: string;
  /** Per-row action slot (e.g. "Request correction"); render only real, permitted actions. */
  renderActions?: (event: HosEvent) => ReactNode;
  emptyState?: ReactNode;
};

/** Effective duty events (newest first) with their origin. Original rows are never edited. */
export function DutyEventsList({ events, timeZone, windowStart, renderActions, emptyState }: DutyEventsListProps) {
  const rows = events.slice().sort((a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : a.id < b.id ? 1 : -1));
  if (rows.length === 0) return <>{emptyState}</>;
  return (
    <div className="max-h-[480px] overflow-auto scrollbar-thin">
      <Table>
        <TableHeader className="sticky top-0 z-10 bg-muted/80 backdrop-blur">
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-9 text-xs">Started ({timeZone})</TableHead>
            <TableHead className="h-9 text-xs">Status</TableHead>
            <TableHead className="h-9 text-xs">Origin</TableHead>
            <TableHead className="hidden h-9 text-xs md:table-cell">Location</TableHead>
            <TableHead className="hidden h-9 text-xs lg:table-cell">Notes / reference</TableHead>
            {renderActions ? <TableHead className="h-9 w-10 text-xs" aria-label="Actions" /> : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((e) => (
            <TableRow key={e.id} data-testid="duty-event-row" data-origin={e.origin}>
              <TableCell className="py-2 font-mono text-xs whitespace-nowrap tabular-nums">
                {formatInTz(e.startedAt, timeZone, "datetime24")}
                {e.startedAt < windowStart ? (
                  <span className="block font-sans text-[11px] text-muted-foreground">before the 9-day window</span>
                ) : null}
              </TableCell>
              <TableCell className="py-2">
                <span className="flex flex-wrap items-center gap-1">
                  <StatusBadge domain="duty" value={e.status} />
                  {e.specialCategory !== "none" ? (
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[11px]">{SPECIAL_LABELS[e.specialCategory]}</span>
                  ) : null}
                  {e.adverseDriving ? (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-800">Adverse</span>
                  ) : null}
                </span>
              </TableCell>
              <TableCell className="py-2">
                <OriginBadge origin={e.origin} />
              </TableCell>
              <TableCell className="hidden max-w-56 truncate py-2 text-sm md:table-cell">{e.locationText ?? "—"}</TableCell>
              <TableCell className="hidden max-w-72 py-2 text-xs text-muted-foreground lg:table-cell">
                <span className="line-clamp-2">{e.notes ?? ""}</span>
                {e.sourceRef ? <span className="block font-mono">{e.sourceRef}</span> : null}
                {!e.notes && !e.sourceRef ? "—" : null}
              </TableCell>
              {renderActions ? <TableCell className="py-1.5 text-right">{renderActions(e)}</TableCell> : null}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
