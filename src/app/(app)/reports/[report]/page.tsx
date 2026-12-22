import { ArrowLeft, Info } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ReportChart } from "@/components/reports/report-chart";
import { ReportFilters } from "@/components/reports/report-filters";
import { ReportTableCard } from "@/components/reports/report-table";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { formatCalendarDate } from "@/domain/format";
import { isReportSlug, REPORT_KIND_LABELS, REPORTS } from "@/domain/reports/catalog";
import { requirePermission } from "@/lib/auth/session";
import { cn } from "@/lib/utils";
import { resolveReportRange } from "@/lib/validation/reports";
import { loadReport, reportToday } from "@/server/queries/reports";

export const metadata: Metadata = { title: "Report" };

/**
 * One report (§7 PHASE 5): from/to filter, KPIs, chart, tables with CSV export.
 * Access: the report's permission (§6.6) — a dispatcher gets the 403 page on
 * compliance reports, safety on financial ones (the Proxy answers 403 first).
 */
type ReportPageProps = {
  params: Promise<{ report: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function ReportPage({ params, searchParams }: ReportPageProps) {
  const { report } = await params;
  if (!isReportSlug(report)) notFound();
  const definition = REPORTS[report];
  await requirePermission(definition.permission);

  const sp = await searchParams;
  const { today, timeZone } = await reportToday();
  const { range, error } = resolveReportRange(sp, today, definition.maxDays);
  const data = await loadReport(report, range);
  const basePath = `/reports/${report}`;
  const exportHref = (table: string) =>
    `${basePath}/export?${new URLSearchParams({ from: range.from, to: range.to, table }).toString()}`;

  return (
    <>
      <PageHeader
        eyebrow={`Reports · ${REPORT_KIND_LABELS[definition.kind]}`}
        title={definition.title}
        description={definition.summary}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/reports">
              <ArrowLeft aria-hidden />
              All reports
            </Link>
          </Button>
        }
      />
      <div
        className="flex flex-col gap-4"
        data-testid="report-page"
        data-report={report}
        data-from={range.from}
        data-to={range.to}
      >
        <ReportFilters
          basePath={basePath}
          range={range}
          today={today}
          maxDays={definition.maxDays}
          timeZone={timeZone}
          error={error}
        />

        <p className="text-sm text-muted-foreground" data-testid="report-range">
          {formatCalendarDate(range.from)} – {formatCalendarDate(range.to)}
        </p>

        <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {data.kpis.map((k) => (
            <div
              key={k.label}
              className={cn(
                "flex flex-col gap-1 rounded-xl border bg-card p-4 shadow-xs",
                k.tone === "warning" && "border-amber-300 bg-amber-50/60",
              )}
              data-testid="report-kpi"
              data-value={k.raw ?? undefined}
            >
              <dt className="text-xs font-medium text-muted-foreground">{k.label}</dt>
              <dd className="text-xl font-semibold tracking-tight tabular-nums">{k.value}</dd>
              {k.hint ? <dd className="text-xs text-muted-foreground">{k.hint}</dd> : null}
            </div>
          ))}
        </dl>

        {data.chart ? (
          <section className="rounded-xl border bg-card p-4 shadow-xs" aria-labelledby="report-chart-title">
            <h2 id="report-chart-title" className="mb-2 text-sm font-semibold">
              {data.chart.title}
            </h2>
            <ReportChart spec={data.chart} />
          </section>
        ) : null}

        {data.tables.map((t) => (
          <ReportTableCard key={t.id} table={t} timeZone={data.timeZone} exportHref={exportHref(t.id)} />
        ))}

        <aside className="flex gap-2 rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground" aria-label="How this report is calculated">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <ul className="flex flex-col gap-1">
            {data.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </aside>
      </div>
    </>
  );
}
