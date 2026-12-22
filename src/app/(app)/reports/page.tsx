import { ArrowRight, BarChart3, Lock } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { REPORT_KIND_LABELS, REPORT_SLUGS, REPORTS, reportsForRole, type ReportKind } from "@/domain/reports/catalog";
import { requirePermission } from "@/lib/auth/session";
import { ROLE_LABELS } from "@/lib/auth/roles";

export const metadata: Metadata = { title: "Reports" };

const KIND_ORDER: ReportKind[] = ["operations", "financial", "compliance"];
const KIND_HINT: Record<ReportKind, string> = {
  operations: "Every staff role",
  financial: "Admins and dispatchers",
  compliance: "Admins and safety",
};

/** Index of the reports the signed-in role may open (§6.6). */
export default async function ReportsPage() {
  const staff = await requirePermission("reports.operations");
  const visible = reportsForRole(staff.role);
  const hidden = REPORT_SLUGS.length - visible.length;

  return (
    <>
      <PageHeader
        eyebrow="Insights"
        title="Reports"
        description="Each report has a date filter (local dates in the company timezone), a chart, tables and CSV export. Numbers come straight from the database and, for hours of service, from the HOS engine."
      />
      <div className="flex flex-col gap-6" data-testid="reports-index">
        {KIND_ORDER.map((kind) => {
          const items = visible.filter((r) => r.kind === kind);
          if (items.length === 0) return null;
          return (
            <section key={kind} aria-labelledby={`reports-${kind}`} className="flex flex-col gap-3">
              <div className="flex items-baseline gap-2">
                <h2 id={`reports-${kind}`} className="text-sm font-semibold">
                  {REPORT_KIND_LABELS[kind]}
                </h2>
                <span className="text-xs text-muted-foreground">{KIND_HINT[kind]}</span>
              </div>
              <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {items.map((r) => (
                  <li key={r.slug}>
                    <Link
                      href={`/reports/${r.slug}`}
                      data-testid={`report-card-${r.slug}`}
                      className="group flex h-full flex-col gap-2 rounded-xl border bg-card p-4 shadow-xs transition-colors hover:border-primary/40 hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-2 font-medium">
                          <BarChart3 className="size-4 text-muted-foreground" aria-hidden />
                          {REPORTS[r.slug].title}
                        </span>
                        <ArrowRight
                          className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                          aria-hidden
                        />
                      </div>
                      <p className="text-sm text-muted-foreground">{r.summary}</p>
                      <Badge variant="outline" className="mt-auto w-fit text-[11px]">
                        {REPORT_KIND_LABELS[r.kind]}
                      </Badge>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        {hidden > 0 ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground" data-testid="reports-hidden-note">
            <Lock className="size-3.5" aria-hidden />
            {hidden} {hidden === 1 ? "report is" : "reports are"} not available to the {ROLE_LABELS[staff.role]} role.
          </p>
        ) : null}
      </div>
    </>
  );
}
