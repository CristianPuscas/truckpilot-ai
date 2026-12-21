import { History } from "lucide-react";
import Link from "next/link";

import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatInTz } from "@/domain/format";
import type { AssignmentHistoryRow } from "./types";

import { EndAssignmentButton } from "./end-assignment-button";

function duration(fromIso: string, toIso: string): string {
  const minutes = Math.max(0, Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 60_000));
  const days = Math.floor(minutes / 1440);
  if (days >= 1) return `${days}d ${Math.floor((minutes % 1440) / 60)}h`;
  const hours = Math.floor(minutes / 60);
  return hours >= 1 ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

/** Every assignment this driver took part in (as primary or co-driver), newest first. */
export function AssignmentHistory({
  rows,
  timeZone,
  now,
  canAssign,
}: {
  rows: AssignmentHistoryRow[];
  timeZone: string;
  now: string;
  canAssign: boolean;
}) {
  if (rows.length === 0) {
    return (
      <EmptyState
        variant="card"
        icon={History}
        title="No assignments yet"
        description={
          canAssign
            ? "Use “Assign equipment” on the Overview tab to give this driver a truck, trailer or co-driver."
            : "Assignments made by admins and dispatchers will be listed here."
        }
      />
    );
  }
  return (
    <div className="overflow-hidden rounded-lg border bg-card shadow-xs">
      <div className="overflow-x-auto">
        <Table>
          <TableHeader className="bg-muted/60">
            <TableRow className="hover:bg-transparent">
              <TableHead className="h-9 text-xs">Period</TableHead>
              <TableHead className="h-9 text-xs">Role</TableHead>
              <TableHead className="h-9 text-xs">Truck</TableHead>
              <TableHead className="h-9 text-xs">Trailer</TableHead>
              <TableHead className="h-9 text-xs">Team partner</TableHead>
              <TableHead className="h-9 text-xs">Duration</TableHead>
              <TableHead className="h-9 text-xs">Notes</TableHead>
              <TableHead className="h-9 w-10 text-xs">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((a) => {
              const active = a.effectiveTo === null;
              return (
                <TableRow key={a.id} data-active={active || undefined}>
                  <TableCell className="py-2.5 text-sm whitespace-nowrap">
                    <div className="flex flex-col">
                      <span>{formatInTz(a.effectiveFrom, timeZone, "datetime")}</span>
                      <span className="text-xs text-muted-foreground">
                        {active ? (
                          <StatusBadge domain="expiry" value="valid" label="Current" />
                        ) : (
                          `to ${formatInTz(a.effectiveTo!, timeZone, "datetime")}`
                        )}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="py-2.5 text-sm">{a.role === "primary" ? "Primary" : "Co-driver"}</TableCell>
                  <TableCell className="py-2.5 font-mono text-xs">
                    {a.truckId && a.truckUnit ? (
                      <Link href={`/trucks/${a.truckId}`} className="hover:underline">
                        {a.truckUnit}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="py-2.5 font-mono text-xs">
                    {a.trailerId && a.trailerUnit ? (
                      <Link href={`/trucks/trailers/${a.trailerId}`} className="hover:underline">
                        {a.trailerUnit}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="py-2.5 text-sm">
                    {a.partnerId && a.partnerName ? (
                      <Link href={`/drivers/${a.partnerId}`} className="hover:underline">
                        {a.partnerName}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="py-2.5 text-sm tabular-nums">
                    {duration(a.effectiveFrom, a.effectiveTo ?? now)}
                  </TableCell>
                  <TableCell className="max-w-56 py-2.5 text-xs text-muted-foreground">
                    {a.notes ?? ""}
                    {a.createdByName ? <span className="block">by {a.createdByName}</span> : null}
                  </TableCell>
                  <TableCell className="py-1.5 text-right">
                    {active && canAssign ? (
                      <EndAssignmentButton
                        assignmentId={a.id}
                        summary={[a.truckUnit && `Truck ${a.truckUnit}`, a.trailerUnit && `Trailer ${a.trailerUnit}`, a.partnerName && `with ${a.partnerName}`]
                          .filter(Boolean)
                          .join(" · ")}
                      />
                    ) : null}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <p className="border-t px-4 py-2 text-xs text-muted-foreground">Times in {timeZone}.</p>
    </div>
  );
}
