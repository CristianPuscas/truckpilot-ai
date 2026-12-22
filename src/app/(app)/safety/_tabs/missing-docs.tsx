import { FileCheck2 } from "lucide-react";
import Link from "next/link";

import { EmptyState } from "@/components/shared/empty-state";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { REQUIRED_DOC_LABELS, REQUIRED_DOCS_CONFIG } from "@/domain/compliance/required-docs";
import { listMissingDocuments } from "@/server/queries/safety";

import { Count, FilterPill, VerifyWithSafety } from "@/components/safety/ui";

type Subject = "all" | "driver" | "truck" | "load";
const SUBJECTS: [Subject, string][] = [
  ["all", "All"],
  ["driver", "Drivers"],
  ["truck", "Trucks"],
  ["load", "Loads"],
];
const REASON_LABELS = { missing: "Missing", expired: "Expired", outdated: "Outdated" } as const;
const REASON_TONES = {
  missing: "bg-red-50 text-red-700 ring-red-600/20",
  expired: "bg-orange-50 text-orange-700 ring-orange-600/20",
  outdated: "bg-amber-50 text-amber-700 ring-amber-600/25",
} as const;

export function parseSubject(raw: string | string[] | undefined): Subject {
  const s = Array.isArray(raw) ? raw[0] : raw;
  return s === "driver" || s === "truck" || s === "load" ? s : "all";
}

/** Required documents not on file (src/domain/compliance/required-docs.ts). */
export async function MissingDocsTab({ subject }: { subject: Subject }) {
  const items = await listMissingDocuments();
  const shown = subject === "all" ? items : items.filter((i) => i.subjectType === subject);
  const c = REQUIRED_DOCS_CONFIG;
  return (
    <section className="flex flex-col gap-3" data-testid="safety-missing-docs">
      <VerifyWithSafety>
        configurable rules — each active driver needs a current CDL and medical card document; each delivered load needs a
        BOL and POD within {c.loadGraceHours} h of delivery (loads delivered in the last {c.loadLookbackDays} days); each
        truck needs registration, insurance and an inspection report dated within {c.truckDocMaxAgeMonths} months
        {c.companyInsuranceCoversTrucks ? " (a current company-level insurance document covers every truck)" : ""}.
        Archived and rejected documents do not count.
      </VerifyWithSafety>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Subject">
        {SUBJECTS.map(([s, label]) => (
          <FilterPill key={s} href={`/safety?tab=missing-documents&subject=${s}`} active={subject === s} testId={`missing-subject-${s}`}>
            {label}
            <Count n={s === "all" ? items.length : items.filter((i) => i.subjectType === s).length} testId={`missing-count-${s}`} />
          </FilterPill>
        ))}
      </div>
      {shown.length === 0 ? (
        <EmptyState variant="card" icon={FileCheck2} title="No missing documents" description="Every required document is on file." />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table data-testid="missing-docs-table">
            <TableHeader>
              <TableRow>
                <TableHead>For</TableHead>
                <TableHead>Document</TableHead>
                <TableHead>Problem</TableHead>
                <TableHead>Detail</TableHead>
                <TableHead className="text-right">Fix</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((i) => (
                <TableRow key={i.key} data-testid="missing-doc-row" data-subject-id={i.subjectId} data-doc-type={i.documentType}>
                  <TableCell>
                    <span className="mr-1.5 text-xs text-muted-foreground capitalize">{i.subjectType}</span>
                    <Link className="font-medium hover:underline" href={i.href}>
                      {i.subjectLabel}
                    </Link>
                  </TableCell>
                  <TableCell>{REQUIRED_DOC_LABELS[i.documentType]}</TableCell>
                  <TableCell>
                    <span className={`inline-flex rounded-md px-1.5 py-0.5 text-xs font-medium ring-1 ring-inset ${REASON_TONES[i.reason]}`}>
                      {REASON_LABELS[i.reason]}
                    </span>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">{i.detail}</TableCell>
                  <TableCell className="text-right">
                    <Link className="text-sm text-primary hover:underline" href={i.href}>
                      Upload on {i.subjectType} page
                    </Link>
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
