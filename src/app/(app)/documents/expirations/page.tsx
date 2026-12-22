import type { Metadata } from "next";
import Link from "next/link";

import { CalendarClock } from "lucide-react";

import { DriversScopeToggle } from "@/components/drivers/drivers-scope-toggle";
import { rolesForRoute } from "@/components/layout/nav-config";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireRole } from "@/lib/auth/session";
import { COMPLIANCE_EXPIRATIONS_LIMIT, listComplianceExpirations } from "@/server/queries/compliance";
import { getDocumentsContext } from "@/server/queries/documents";

export const metadata: Metadata = { title: "Compliance expirations" };

const SUBJECT_LABELS = { driver: "Driver", truck: "Truck", trailer: "Trailer", load: "Load", company: "Company" } as const;

function daysText(days: number): string {
  if (days < -1) return `Expired ${-days} days ago`;
  if (days === -1) return "Expired yesterday";
  if (days === 0) return "Expires today";
  if (days === 1) return "Expires tomorrow";
  return `In ${days} days`;
}

/** `2026-12-22` → `Dec 22, 2026` (calendar day, no timezone shift). */
function formatDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * Every expiring or expired compliance item (v_compliance_expirations): CDLs, medical
 * cards, truck/trailer registrations and inspections, and dated documents. The
 * dashboard's "Expiring or expired items" count links here with its scope, so the
 * total on this page is the number on the card.
 */
export default async function ComplianceExpirationsPage({ searchParams }: PageProps<"/documents/expirations">) {
  const staff = await requireRole(rolesForRoute("/documents"));
  const raw = await searchParams;
  const isDispatcher = staff.role === "dispatcher";
  const scope = isDispatcher && raw.scope === "mine" ? "mine" : "all";

  const [{ rows, total }, context] = await Promise.all([listComplianceExpirations(scope), getDocumentsContext()]);

  return (
    <>
      <PageHeader
        eyebrow="Compliance"
        title="Compliance expirations"
        description={
          <>
            CDLs, medical cards, registrations, annual inspections and dated documents that expire within{" "}
            {context.docAlertDays} days ({context.cdlAlertDays} for CDLs) or have expired. Dates in {context.timeZone}.
            {scope === "mine" ? " Showing items of the drivers you dispatch." : null}
          </>
        }
        actions={
          <div className="flex items-center gap-2">
            {isDispatcher ? <DriversScopeToggle scope={scope} /> : null}
            <Button variant="outline" size="sm" asChild>
              <Link href="/documents">All documents</Link>
            </Button>
          </div>
        }
      />
      <p className="pb-3 text-sm text-muted-foreground" data-testid="expirations-total">
        <span className="font-semibold text-foreground tabular-nums">{total}</span>{" "}
        {total === 1 ? "item" : "items"} expiring or expired
        {total > rows.length ? ` (showing the first ${COMPLIANCE_EXPIRATIONS_LIMIT})` : ""}
      </p>
      {rows.length === 0 ? (
        <EmptyState
          variant="card"
          icon={CalendarClock}
          title="Nothing is expiring"
          description="No CDL, medical card, registration, inspection or document expires within the alert window."
        />
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <Table data-testid="expirations-table">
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
              {rows.map((r) => (
                <TableRow key={r.key} data-testid="expiration-row">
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
    </>
  );
}
