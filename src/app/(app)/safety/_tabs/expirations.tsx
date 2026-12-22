import { CalendarClock } from "lucide-react";
import Link from "next/link";

import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ExpirationKind } from "@/lib/validation/safety";
import { COMPLIANCE_EXPIRATIONS_LIMIT } from "@/server/queries/compliance";
import { listSafetyExpirations } from "@/server/queries/safety";

import { Count, FilterPill, formatDay } from "@/components/safety/ui";

const KINDS: [ExpirationKind, string][] = [
  ["all", "All items"],
  ["cdl", "CDLs"],
  ["medical_card", "Medical cards"],
  ["insurance", "Insurance"],
];
const SUBJECT_LABELS: Record<string, string> = { driver: "Driver", truck: "Truck", trailer: "Trailer", load: "Load", company: "Company" };

function daysText(days: number): string {
  if (days < -1) return `Expired ${-days} days ago`;
  if (days === -1) return "Expired yesterday";
  if (days === 0) return "Expires today";
  if (days === 1) return "Expires tomorrow";
  return `In ${days} days`;
}

/** The /documents/expirations list (same query: v_compliance_expirations), filterable by kind. */
export async function ExpirationsTab({ kind }: { kind: ExpirationKind }) {
  const { rows, total } = await listSafetyExpirations();
  const count = (k: ExpirationKind) => (k === "all" ? total : rows.filter((r) => r.kind === k).length);
  const shown = kind === "all" ? rows : rows.filter((r) => r.kind === kind);
  return (
    <section className="flex flex-col gap-3" data-testid="safety-expirations">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Kind">
          {KINDS.map(([k, label]) => (
            <FilterPill key={k} href={`/safety?tab=expirations&kind=${k}`} active={kind === k} testId={`expirations-kind-${k}`}>
              {label}
              <Count n={count(k)} testId={`expirations-count-${k}`} />
            </FilterPill>
          ))}
        </div>
        <Link className="text-sm text-primary hover:underline" href="/documents/expirations">
          Open in Documents
        </Link>
      </div>
      {total > rows.length ? (
        <p className="text-xs text-muted-foreground">Showing the first {COMPLIANCE_EXPIRATIONS_LIMIT} of {total} items.</p>
      ) : null}
      {shown.length === 0 ? (
        <EmptyState variant="card" icon={CalendarClock} title="Nothing is expiring" description="No item of this kind expires within the alert window." />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table data-testid="safety-expirations-table">
            <TableHeader>
              <TableRow>
                <TableHead>Item</TableHead>
                <TableHead>For</TableHead>
                <TableHead>Expires</TableHead>
                <TableHead>When</TableHead>
                <TableHead>State</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((r) => (
                <TableRow key={r.key} data-testid="safety-expiration-row" data-kind={r.kind}>
                  <TableCell className="font-medium">
                    {r.documentId && r.href ? (
                      <Link className="hover:underline" href={r.href}>
                        {r.item}
                      </Link>
                    ) : (
                      r.item
                    )}
                    {r.documentId ? <span className="ml-1.5 text-xs text-muted-foreground">document</span> : null}
                  </TableCell>
                  <TableCell>
                    <span className="mr-1.5 text-xs text-muted-foreground">{SUBJECT_LABELS[r.subjectType] ?? r.subjectType}</span>
                    {r.href && !r.documentId ? (
                      <Link className="hover:underline" href={r.href}>
                        {r.subjectLabel}
                      </Link>
                    ) : (
                      r.subjectLabel
                    )}
                  </TableCell>
                  <TableCell className="tabular-nums">{formatDay(r.expiresOn)}</TableCell>
                  <TableCell className="text-muted-foreground">{daysText(r.daysRemaining)}</TableCell>
                  <TableCell>
                    <StatusBadge domain="expiry" value={r.state} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}
