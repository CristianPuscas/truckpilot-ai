import { Route } from "lucide-react";
import Link from "next/link";

import { cityState, formatLoadMiles, formatRate, formatStopTime } from "@/components/loads/load-format";
import type { DriverLoadRow } from "@/components/loads/types";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ACTIVE_LOAD_STATUSES } from "@/domain/loads/status";

function LoadsTable({ rows, testId }: { rows: DriverLoadRow[]; testId: string }) {
  return (
    <div className="overflow-hidden rounded-lg border bg-card shadow-xs">
      <Table data-testid={testId}>
        <TableHeader className="bg-muted/60">
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-9 text-xs">Load #</TableHead>
            <TableHead className="h-9 text-xs">Route</TableHead>
            <TableHead className="h-9 text-xs">Pickup</TableHead>
            <TableHead className="h-9 text-xs">Delivery</TableHead>
            <TableHead className="hidden h-9 text-xs md:table-cell">Truck / trailer</TableHead>
            <TableHead className="h-9 text-right text-xs">Rate</TableHead>
            <TableHead className="hidden h-9 text-right text-xs lg:table-cell">Miles</TableHead>
            <TableHead className="h-9 text-xs">Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.assignmentId} data-testid="driver-load-row">
              <TableCell className="py-2">
                <Link href={`/loads/${r.loadId}`} className="font-mono text-sm font-medium hover:underline">
                  {r.loadNumber}
                </Link>
                {r.role === "co_driver" ? <span className="block text-xs text-muted-foreground">as co-driver</span> : null}
              </TableCell>
              <TableCell className="py-2 text-sm">
                {cityState(r.pickupCity, r.pickupState)} → {cityState(r.deliveryCity, r.deliveryState)}
              </TableCell>
              <TableCell className="py-2 text-xs whitespace-nowrap">{formatStopTime(r.pickupAt, r.pickupTimezone)}</TableCell>
              <TableCell className="py-2 text-xs whitespace-nowrap">{formatStopTime(r.deliveryAt, r.deliveryTimezone)}</TableCell>
              <TableCell className="hidden py-2 font-mono text-xs md:table-cell">
                {[r.truckUnit, r.trailerUnit].filter(Boolean).join(" / ") || "—"}
              </TableCell>
              <TableCell className="py-2 text-right text-sm tabular-nums">{formatRate(r.rateCents)}</TableCell>
              <TableCell className="hidden py-2 text-right text-sm tabular-nums lg:table-cell">{formatLoadMiles(r.miles) ?? "—"}</TableCell>
              <TableCell className="py-2">
                <div className="flex flex-col items-start gap-0.5">
                  <StatusBadge domain="load" value={r.status} />
                  {!r.current && r.status !== "cancelled" ? (
                    <span className="text-[11px] text-muted-foreground">reassigned / unassigned</span>
                  ) : null}
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** Driver detail → Loads tab: the loads this driver is on now and has been on (incl. as co-driver). */
export function DriverLoadsTab({ rows }: { rows: DriverLoadRow[] }) {
  if (!rows.length) {
    return (
      <EmptyState
        variant="card"
        icon={Route}
        title="No loads yet"
        description="Loads assigned to this driver (as driver or co-driver) will appear here."
      />
    );
  }
  const current = rows.filter((r) => r.current && ACTIVE_LOAD_STATUSES.includes(r.status));
  const past = rows.filter((r) => !(r.current && ACTIVE_LOAD_STATUSES.includes(r.status)));
  return (
    <div className="space-y-6" data-testid="driver-loads">
      <section className="space-y-2">
        <h2 className="text-sm font-semibold">Current loads ({current.length})</h2>
        {current.length ? (
          <LoadsTable rows={current} testId="driver-current-loads" />
        ) : (
          <p className="text-sm text-muted-foreground">Not on an active load right now.</p>
        )}
      </section>
      <section className="space-y-2">
        <h2 className="text-sm font-semibold">Past and other loads ({past.length})</h2>
        {past.length ? (
          <LoadsTable rows={past} testId="driver-past-loads" />
        ) : (
          <p className="text-sm text-muted-foreground">No delivered, cancelled or reassigned loads yet.</p>
        )}
      </section>
    </div>
  );
}
