import {
  AlertTriangle,
  BadgeAlert,
  CalendarCheck,
  FileClock,
  FileWarning,
  HeartPulse,
  IdCard,
  ShieldAlert,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { AuditTab } from "./_tabs/audit";
import { CorrectionsTab, parseCorrectionsStatus } from "./_tabs/corrections";
import { ExpirationsTab } from "./_tabs/expirations";
import { HistoryTab } from "./_tabs/history";
import { InvestigationsTab } from "./_tabs/investigations";
import { LogReviewTab } from "./_tabs/log-review";
import { MissingDocsTab, parseSubject } from "./_tabs/missing-docs";
import { ViolationsTab } from "./_tabs/violations";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { can } from "@/lib/auth/permissions";
import { requirePermission } from "@/lib/auth/session";
import { cn } from "@/lib/utils";
import { uuidSchema } from "@/lib/validation/common";
import {
  parseAuditFilter,
  parseExpirationKind,
  parseHistoryParams,
  parseLogReviewParams,
  parseReviewParams,
  parseSafetyTab,
  parseViolationsFilter,
  type SafetyTab,
} from "@/lib/validation/safety";
import { getSafetyOverview, getSafetyTimeZone } from "@/server/queries/safety";

export const metadata: Metadata = { title: "Safety & Compliance" };

const TABS: { id: SafetyTab; label: string; href: string }[] = [
  { id: "violations", label: "Violations", href: "/safety?tab=violations" },
  { id: "log-review", label: "Log review", href: "/safety?tab=log-review" },
  { id: "investigations", label: "Investigations", href: "/safety?tab=investigations" },
  { id: "corrections", label: "Corrections", href: "/safety?tab=corrections" },
  { id: "expirations", label: "Expirations", href: "/safety?tab=expirations" },
  { id: "missing-documents", label: "Missing documents", href: "/safety?tab=missing-documents" },
  { id: "history", label: "Driver history", href: "/safety?tab=history" },
  { id: "audit", label: "Audit trail", href: "/safety?tab=audit" },
];

/**
 * Safety & Compliance (ARCHITECTURE_PLAN §7 PHASE 5). Admin + safety only: a
 * dispatcher gets the 403 page here and FORBIDDEN from every safety action.
 * Every header card count comes from the same query as the list it opens.
 */
export default async function SafetyPage({ searchParams }: PageProps<"/safety">) {
  const staff = await requirePermission("safety.access");
  const raw = await searchParams;
  const tab = parseSafetyTab(raw);
  const [overview, timeZone] = await Promise.all([getSafetyOverview(), getSafetyTimeZone()]);
  const tabs = can(staff.role, "audit.read") ? TABS : TABS.filter((t) => t.id !== "audit");
  const focusViolation = typeof raw.violation === "string" && uuidSchema.safeParse(raw.violation).success ? raw.violation : null;

  return (
    <>
      <PageHeader
        eyebrow="Compliance"
        title="Safety & Compliance"
        description={`Violations, log reviews, investigations, corrections and document compliance. Dates in ${timeZone}.`}
      />
      <div className="grid grid-cols-2 gap-3 pb-4 md:grid-cols-4" data-testid="safety-cards">
        <StatCard
          label="HOS warnings"
          value={overview.hosWarnings}
          icon={AlertTriangle}
          tone="amber"
          hint="Drivers near or over a limit"
          href="/hos?alert=warning"
          info={overview.hosWarnings === null ? "The HOS engine has no current snapshots yet." : undefined}
        />
        <StatCard label="Open violations" value={overview.openViolations} icon={ShieldAlert} tone="red" hint="Open + under review" href="/safety?tab=violations&status=active" />
        <StatCard label="Pending corrections" value={overview.pendingCorrections} icon={FileClock} tone="orange" hint="Waiting for review" href="/safety?tab=corrections&status=pending" />
        <StatCard label="Log reviews due" value={overview.logReviewsDue} icon={CalendarCheck} tone="violet" hint="Active in the last 7 days" href="/safety?tab=log-review" />
        <StatCard label="Missing documents" value={overview.missingDocuments} icon={FileWarning} tone="indigo" hint="Required docs not on file" href="/safety?tab=missing-documents" />
        <StatCard label="CDLs expiring" value={overview.cdlExpiring} icon={IdCard} tone="sky" hint="Expiring or expired" href="/safety?tab=expirations&kind=cdl" />
        <StatCard label="Insurance expiring" value={overview.insuranceExpiring} icon={BadgeAlert} tone="blue" hint="Expiring or expired" href="/safety?tab=expirations&kind=insurance" />
        <StatCard label="Medical cards expiring" value={overview.medicalExpiring} icon={HeartPulse} tone="green" hint="Expiring or expired" href="/safety?tab=expirations&kind=medical_card" />
      </div>

      <nav role="tablist" aria-label="Safety views" className="mb-4 flex gap-1 overflow-x-auto border-b">
        {tabs.map((t) => (
          <Link
            key={t.id}
            href={t.href}
            role="tab"
            aria-selected={tab === t.id}
            data-testid={`safety-tab-${t.id}`}
            className={cn(
              "-mb-px inline-flex shrink-0 items-center border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap",
              tab === t.id ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {tab === "violations" ? (
        <ViolationsTab filter={parseViolationsFilter(raw)} currentUserId={staff.userId} focusId={focusViolation} />
      ) : tab === "log-review" ? (
        <LogReviewTab {...parseLogReviewParams(raw)} timeZone={timeZone} />
      ) : tab === "investigations" ? (
        <InvestigationsTab {...parseReviewParams(raw)} timeZone={timeZone} />
      ) : tab === "corrections" ? (
        <CorrectionsTab status={parseCorrectionsStatus(raw.status)} />
      ) : tab === "expirations" ? (
        <ExpirationsTab kind={parseExpirationKind(raw)} />
      ) : tab === "missing-documents" ? (
        <MissingDocsTab subject={parseSubject(raw.subject)} />
      ) : tab === "history" ? (
        <HistoryTab driverId={parseHistoryParams(raw).driverId} timeZone={timeZone} />
      ) : can(staff.role, "audit.read") ? (
        <AuditTab filter={parseAuditFilter(raw)} />
      ) : null}
    </>
  );
}
