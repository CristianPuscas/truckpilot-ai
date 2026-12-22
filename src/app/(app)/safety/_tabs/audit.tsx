import { ScrollText } from "lucide-react";
import Link from "next/link";

import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatInTz } from "@/domain/format";
import type { Json } from "@/lib/supabase/database.types";
import type { AuditFilter } from "@/lib/validation/safety";
import { AUDIT_TABLES, listAuditLogs, type AuditRow } from "@/server/queries/safety";

import { Pager, selectClass } from "@/components/safety/ui";

function qs(f: AuditFilter, page: number): string {
  const p = new URLSearchParams({ tab: "audit" });
  if (f.actorId) p.set("actor", f.actorId);
  if (f.action) p.set("action", f.action);
  if (f.table) p.set("table", f.table);
  if (f.recordId) p.set("record", f.recordId);
  if (f.from) p.set("from", f.from);
  if (f.to) p.set("to", f.to);
  if (page > 1) p.set("page", String(page));
  return `/safety?${p.toString()}`;
}

function obj(j: Json | null): Record<string, Json | undefined> | null {
  return j && typeof j === "object" && !Array.isArray(j) ? (j as Record<string, Json | undefined>) : null;
}

const show = (v: Json | undefined) => (v === undefined ? "—" : JSON.stringify(v));

/** Field-level before → after diff; inserts/deletes list every field on one side. */
function Diff({ row }: { row: AuditRow }) {
  const before = obj(row.oldData);
  const after = obj(row.newData);
  if (!before && !after) return null;
  const keys =
    row.changedFields?.length && before && after
      ? row.changedFields
      : Array.from(new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])).filter(
          (k) => JSON.stringify(before?.[k]) !== JSON.stringify(after?.[k]),
        );
  return (
    <table className="w-full text-xs" data-testid="audit-diff">
      <thead>
        <tr className="text-left text-muted-foreground">
          <th className="py-1 pr-3 font-medium">Field</th>
          <th className="py-1 pr-3 font-medium">Before</th>
          <th className="py-1 font-medium">After</th>
        </tr>
      </thead>
      <tbody className="font-mono">
        {keys.map((k) => (
          <tr key={k} className="border-t align-top">
            <td className="py-1 pr-3 font-sans font-medium">{k}</td>
            <td className="max-w-[340px] py-1 pr-3 break-all text-red-700">{before ? show(before[k]) : "—"}</td>
            <td className="max-w-[340px] py-1 break-all text-green-700">{after ? show(after[k]) : "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** audit_logs viewer (admin + safety; audit.read): filters, field diff, raw JSON, pagination. */
export async function AuditTab({ filter }: { filter: AuditFilter }) {
  const data = await listAuditLogs(filter);
  const active = filter.actorId || filter.action || filter.table || filter.recordId || filter.from || filter.to;
  return (
    <section className="flex flex-col gap-3" data-testid="safety-audit">
      <form method="get" action="/safety" className="flex flex-wrap items-end gap-2" aria-label="Audit filters">
        <input type="hidden" name="tab" value="audit" />
        <label className="grid gap-1 text-xs text-muted-foreground">
          Actor
          <select name="actor" defaultValue={filter.actorId ?? ""} className={selectClass}>
            <option value="">Anyone</option>
            {data.actors.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">
          Action (prefix)
          <input name="action" defaultValue={filter.action ?? ""} placeholder="e.g. update, violation." className={`${selectClass} w-44`} />
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">
          Table
          <select name="table" defaultValue={filter.table ?? ""} className={selectClass}>
            <option value="">Any table</option>
            {AUDIT_TABLES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">
          Record id
          <input name="record" defaultValue={filter.recordId ?? ""} className={`${selectClass} w-44 font-mono`} />
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">
          From
          <input type="date" name="from" defaultValue={filter.from ?? ""} className={selectClass} />
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">
          To
          <input type="date" name="to" defaultValue={filter.to ?? ""} className={selectClass} />
        </label>
        <Button type="submit" size="sm" variant="outline" data-testid="audit-apply">
          Apply
        </Button>
        {active ? (
          <Button asChild size="sm" variant="ghost">
            <Link href="/safety?tab=audit">Clear</Link>
          </Button>
        ) : null}
      </form>
      <p className="text-xs text-muted-foreground">
        Append-only log of every change to core records plus semantic events. Dates in {data.timeZone}. Total{" "}
        <span className="font-semibold text-foreground tabular-nums" data-testid="audit-total">
          {data.total}
        </span>
        .
      </p>
      {data.rows.length === 0 ? (
        <EmptyState variant="card" icon={ScrollText} title="No audit entries" description="No entry matches these filters." />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table data-testid="audit-table">
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Actor</TableHead>
                <TableHead>Action</TableHead>
                <TableHead>Record</TableHead>
                <TableHead>Changes</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.rows.map((r) => (
                <TableRow key={r.id} data-testid="audit-row" className="align-top">
                  <TableCell className="text-xs whitespace-nowrap tabular-nums">{formatInTz(r.occurredAt, data.timeZone, "datetime24")}</TableCell>
                  <TableCell className="text-sm">
                    {r.actorName ?? <span className="text-muted-foreground">System</span>}
                    {r.actorRole ? <span className="block text-[11px] text-muted-foreground">{r.actorRole}</span> : null}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{r.action}</TableCell>
                  <TableCell className="text-xs">
                    {r.tableName ?? "—"}
                    {r.recordId ? (
                      <Link className="block font-mono text-[11px] text-muted-foreground hover:underline" href={qs({ ...filter, recordId: r.recordId, table: r.tableName, page: 1 }, 1)}>
                        {r.recordId.slice(0, 8)}…
                      </Link>
                    ) : null}
                  </TableCell>
                  <TableCell className="min-w-[320px] whitespace-normal">
                    <details>
                      <summary className="cursor-pointer text-xs text-primary">
                        {r.changedFields?.length
                          ? `${r.changedFields.length} field${r.changedFields.length === 1 ? "" : "s"}: ${r.changedFields.slice(0, 4).join(", ")}${r.changedFields.length > 4 ? "…" : ""}`
                          : r.action === "insert"
                            ? "Created record"
                            : r.action === "delete"
                              ? "Deleted record"
                              : "Details"}
                      </summary>
                      <div className="mt-2 flex flex-col gap-2">
                        <Diff row={r} />
                        {obj(r.context) && Object.keys(obj(r.context)!).length ? (
                          <pre className="max-h-40 overflow-auto rounded bg-muted p-2 text-[11px]">context {JSON.stringify(r.context, null, 2)}</pre>
                        ) : null}
                      </div>
                    </details>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <Pager page={data.page} pageSize={data.pageSize} total={data.total} href={(p) => qs(filter, p)} />
    </section>
  );
}
