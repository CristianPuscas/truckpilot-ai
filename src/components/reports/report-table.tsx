import { Download } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { tableTotals, type ReportTable } from "@/domain/reports/table";
import { cn } from "@/lib/utils";

import { formatCell, isNumericFormat } from "./format";

/**
 * One report table with its CSV button. The CSV comes from the export route,
 * which renders this same table model, so the file holds exactly these rows.
 * Footer totals carry their raw value in `data-value` (used by the e2e spec).
 */
export function ReportTableCard({
  table,
  timeZone,
  exportHref,
}: {
  table: ReportTable;
  timeZone: string;
  exportHref: string;
}) {
  const totals = tableTotals(table);
  const hasTotals = Object.keys(totals).length > 0 && table.rows.length > 0;
  return (
    <section
      className="flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-xs"
      aria-labelledby={`report-table-${table.id}`}
      data-testid={`report-table-${table.id}`}
      data-rows={table.rows.length}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 id={`report-table-${table.id}`} className="text-sm font-semibold">
            {table.title}{" "}
            <span className="font-normal text-muted-foreground tabular-nums">
              ({table.rows.length} {table.rows.length === 1 ? "row" : "rows"})
            </span>
          </h2>
          {table.description ? <p className="mt-0.5 text-xs text-muted-foreground">{table.description}</p> : null}
        </div>
        <Button asChild variant="outline" size="sm">
          <a href={exportHref} download data-testid={`report-csv-${table.id}`}>
            <Download aria-hidden />
            CSV
            <span className="sr-only"> export of {table.title}</span>
          </a>
        </Button>
      </div>
      {table.rows.length === 0 ? (
        <p className="rounded-md border border-dashed py-8 text-center text-sm text-muted-foreground">{table.emptyText}</p>
      ) : (
        <div className="max-h-[560px] overflow-auto rounded-md border scrollbar-thin">
          <Table>
            <TableHeader className="sticky top-0 z-10 bg-muted">
              <TableRow>
                {table.columns.map((c) => (
                  <TableHead
                    key={c.key}
                    scope="col"
                    className={cn("h-9 text-xs whitespace-nowrap", isNumericFormat(c.format) && "text-right")}
                  >
                    {c.label}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {table.rows.map((row, i) => (
                <TableRow key={i}>
                  {table.columns.map((c, j) => {
                    const text = formatCell(row[c.key] ?? null, c.format, timeZone);
                    return (
                      <TableCell
                        key={c.key}
                        className={cn(
                          "py-1.5 text-xs whitespace-nowrap",
                          isNumericFormat(c.format) && "text-right tabular-nums",
                          j === 0 && "font-medium",
                          c.format === "bool" && row[c.key] === true && c.key === "near_limit" && "font-semibold text-amber-700",
                        )}
                      >
                        {text}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
            {hasTotals ? (
              <TableFooter className="sticky bottom-0 bg-muted">
                <TableRow>
                  {table.columns.map((c, j) => (
                    <TableCell
                      key={c.key}
                      className={cn("py-2 text-xs font-semibold whitespace-nowrap", isNumericFormat(c.format) && "text-right tabular-nums")}
                      data-testid={c.key in totals ? `report-total-${table.id}-${c.key}` : undefined}
                      data-value={c.key in totals ? totals[c.key] : undefined}
                    >
                      {c.key in totals ? formatCell(totals[c.key]!, c.format, timeZone) : j === 0 ? "Total" : ""}
                    </TableCell>
                  ))}
                </TableRow>
              </TableFooter>
            ) : null}
          </Table>
        </div>
      )}
    </section>
  );
}
