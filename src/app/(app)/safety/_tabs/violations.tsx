import { ShieldCheck } from "lucide-react";
import Link from "next/link";

import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatInTz } from "@/domain/format";
import { cn } from "@/lib/utils";
import {
  VIOLATION_SEVERITIES,
  VIOLATION_SOURCE_LABELS,
  VIOLATION_SOURCES,
  VIOLATION_STATUS_LABELS,
  type ViolationsFilter,
} from "@/lib/validation/safety";
import {
  countViolationsByStatus,
  getInvestigationLinkOptions,
  getSafetyViolation,
  listSafetyStaff,
  listSafetyViolations,
} from "@/server/queries/safety";

import { InvestigateViolationButton } from "@/components/safety/investigation-forms";
import { Count, FilterPill, Pager, selectClass, SourceBadge } from "@/components/safety/ui";
import { AssignViolationDialog, ViolationStatusDialog } from "@/components/safety/violation-actions";

const STATUS_PILLS = ["active", "open", "under_review", "confirmed", "dismissed", "resolved", "all"] as const;
const PILL_LABEL: Record<(typeof STATUS_PILLS)[number], string> = {
  active: "Open + under review",
  ...VIOLATION_STATUS_LABELS,
  all: "All",
};

function qs(f: ViolationsFilter, over: Partial<ViolationsFilter>): string {
  const n = { ...f, ...over };
  const p = new URLSearchParams({ tab: "violations", status: n.status });
  if (n.source !== "all") p.set("source", n.source);
  if (n.severity !== "all") p.set("severity", n.severity);
  if (n.assignee) p.set("assignee", n.assignee);
  if (n.driverId) p.set("driver", n.driverId);
  if (n.page > 1) p.set("page", String(n.page));
  return `/safety?${p.toString()}`;
}

export async function ViolationsTab({
  filter,
  currentUserId,
  focusId,
}: {
  filter: ViolationsFilter;
  currentUserId: string;
  focusId: string | null;
}) {
  const [list, counts, staff, options, focus] = await Promise.all([
    listSafetyViolations(filter, currentUserId),
    countViolationsByStatus(),
    listSafetyStaff(),
    getInvestigationLinkOptions(),
    focusId ? getSafetyViolation(focusId) : Promise.resolve(null),
  ]);
  const rows = focus && !list.rows.some((r) => r.id === focus.id) ? [focus, ...list.rows] : list.rows;

  return (
    <section className="flex flex-col gap-3" data-testid="safety-violations">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Status">
        {STATUS_PILLS.map((s) => (
          <FilterPill key={s} href={qs(filter, { status: s, page: 1 })} active={filter.status === s} testId={`violations-status-${s}`}>
            {PILL_LABEL[s]}
            <Count n={counts[s]} testId={`violations-count-${s}`} />
          </FilterPill>
        ))}
      </div>
      <form method="get" action="/safety" className="flex flex-wrap items-end gap-2" aria-label="Violation filters">
        <input type="hidden" name="tab" value="violations" />
        <input type="hidden" name="status" value={filter.status} />
        {filter.driverId ? <input type="hidden" name="driver" value={filter.driverId} /> : null}
        <label className="grid gap-1 text-xs text-muted-foreground">
          Source
          <select name="source" defaultValue={filter.source} className={selectClass}>
            <option value="all">All sources</option>
            {VIOLATION_SOURCES.map((s) => (
              <option key={s} value={s}>
                {VIOLATION_SOURCE_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">
          Severity
          <select name="severity" defaultValue={filter.severity} className={selectClass}>
            <option value="all">All severities</option>
            {VIOLATION_SEVERITIES.map((s) => (
              <option key={s} value={s}>
                {s[0]!.toUpperCase() + s.slice(1)}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">
          Assigned to
          <select name="assignee" defaultValue={filter.assignee ?? ""} className={selectClass}>
            <option value="">Anyone</option>
            <option value="me">Me</option>
            <option value="unassigned">Unassigned</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" variant="outline" size="sm">
          Apply
        </Button>
        {filter.source !== "all" || filter.severity !== "all" || filter.assignee || filter.driverId ? (
          <Button asChild variant="ghost" size="sm">
            <Link href={qs({ ...filter, source: "all", severity: "all", assignee: null, driverId: null, page: 1 }, {})}>Clear</Link>
          </Button>
        ) : null}
      </form>
      <p className="text-xs text-muted-foreground">
        <span className="font-medium text-indigo-700">Engine</span> violations are detected by the HOS engine from the
        effective log; manual, roadside and audit violations are recorded by staff. Engine violations the engine no longer
        finds after a recalculation are auto-resolved and shown faded.
      </p>

      {rows.length === 0 ? (
        <EmptyState variant="card" icon={ShieldCheck} title="No violations" description="No violation matches this filter." />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table data-testid="violations-table">
            <TableHeader>
              <TableRow>
                <TableHead>Occurred</TableHead>
                <TableHead>Driver</TableHead>
                <TableHead>Violation</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Severity</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Assigned</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((v) => {
                const label = `${v.ruleLabel} — ${v.driverName}`;
                return (
                  <TableRow
                    key={v.id}
                    data-testid="violation-row"
                    data-violation-id={v.id}
                    data-auto-resolved={v.autoResolved ? "true" : undefined}
                    className={cn(v.autoResolved && "bg-muted/40 text-muted-foreground", focusId === v.id && "ring-2 ring-primary/40 ring-inset")}
                  >
                    <TableCell className="align-top text-xs whitespace-nowrap tabular-nums">
                      {formatInTz(v.occurredAt, v.driverTimezone, "datetime24")}
                      {v.overByMin ? <span className="block text-[11px] text-muted-foreground">over by {v.overByMin} min</span> : null}
                    </TableCell>
                    <TableCell className="align-top">
                      <Link className="font-medium hover:underline" href={`/safety?tab=history&driver=${v.driverId}`}>
                        {v.driverName}
                      </Link>
                      <span className="block font-mono text-[11px] text-muted-foreground">{v.driverCode}</span>
                    </TableCell>
                    <TableCell className="max-w-[360px] align-top">
                      <span className="font-medium">{v.ruleLabel}</span>
                      {v.ongoing ? <span className="ml-1.5 rounded bg-red-50 px-1 text-[11px] text-red-700">ongoing</span> : null}
                      {v.provisional ? <span className="ml-1.5 rounded bg-amber-50 px-1 text-[11px] text-amber-800">provisional</span> : null}
                      <span className="block text-xs whitespace-normal text-muted-foreground">{v.description}</span>
                      {v.resolutionNote ? (
                        <span className="mt-1 block text-xs whitespace-normal" data-testid="violation-resolution">
                          <span className="font-medium">
                            {v.status === "resolved" || v.status === "dismissed" || v.status === "confirmed" ? "Resolution:" : "Note:"}
                          </span>{" "}
                          {v.resolutionNote}
                          {v.resolvedBy ? <span className="text-muted-foreground"> — {v.resolvedBy}</span> : null}
                        </span>
                      ) : null}
                      {v.investigationIds.length ? (
                        <Link
                          className="mt-1 block text-xs text-primary hover:underline"
                          href={`/safety?tab=investigations&status=all&review=${v.investigationIds[0]}`}
                        >
                          {v.investigationIds.length === 1 ? "Investigation" : `${v.investigationIds.length} investigations`}
                        </Link>
                      ) : null}
                    </TableCell>
                    <TableCell className="align-top">
                      <span className="flex flex-col items-start gap-1">
                        <SourceBadge source={v.source} />
                        {v.autoResolved ? (
                          <span className="rounded border border-dashed px-1 text-[11px]" data-testid="auto-resolved-badge">
                            auto-resolved
                          </span>
                        ) : null}
                      </span>
                    </TableCell>
                    <TableCell className="align-top">
                      <StatusBadge domain="severity" value={v.severity} />
                    </TableCell>
                    <TableCell className="align-top">
                      <StatusBadge domain="violationStatus" value={v.status} />
                    </TableCell>
                    <TableCell className="align-top text-sm">{v.assignedTo?.name ?? <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell className="align-top">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        <AssignViolationDialog
                          violation={{ id: v.id, label, status: v.status, autoResolved: v.autoResolved, assignedToId: v.assignedTo?.id ?? null }}
                          staff={staff}
                        />
                        <ViolationStatusDialog
                          violation={{ id: v.id, label, status: v.status, autoResolved: v.autoResolved, assignedToId: v.assignedTo?.id ?? null }}
                        />
                        {!v.autoResolved && v.status !== "resolved" && v.status !== "dismissed" ? (
                          <InvestigateViolationButton
                            options={options}
                            staff={staff}
                            violation={{ id: v.id, driverId: v.driverId, label }}
                          />
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      <Pager page={list.page} pageSize={list.pageSize} total={list.total} href={(p) => qs(filter, { page: p })} />
    </section>
  );
}
