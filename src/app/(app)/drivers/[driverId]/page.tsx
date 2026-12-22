import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { DriverAiSummary } from "@/components/assistant/driver-ai-summary";
import { DocumentsTable } from "@/components/documents/documents-table";
import { AssignmentHistory } from "@/components/drivers/assignment-history";
import { DriverAuditHistory } from "@/components/drivers/driver-audit-history";
import { DriverDetailActions } from "@/components/drivers/driver-detail-actions";
import { DriverHosTab } from "@/components/drivers/driver-hos-tab";
import { DriverLoadsTab } from "@/components/drivers/driver-loads-tab";
import { DriverOverview, type AssignmentControls } from "@/components/drivers/driver-overview";
import { DriverTabs, type DriverTab } from "@/components/drivers/driver-tabs";
import type { DriverFormDriver } from "@/components/drivers/types";
import { rolesForRoute } from "@/components/layout/nav-config";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { can } from "@/lib/auth/permissions";
import { requireRole } from "@/lib/auth/session";
import { getDriverHos } from "@/server/queries/hos";
import { listDriverLoads } from "@/server/queries/loads";
import { getAiStatus } from "@/server/services/ai/client";
import {
  getAssignmentOptions,
  getComplianceContext,
  getDriver,
  getDriverAuditHistory,
  listDispatchers,
  listDriverAssignments,
  type AssignmentOptions,
  type AuditEntry,
} from "@/server/queries/drivers";

export const metadata: Metadata = { title: "Driver" };

const NO_OPTIONS: AssignmentOptions = { trucks: [], trailers: [], coDrivers: [] };

export default async function DriverPage({ params, searchParams }: PageProps<"/drivers/[driverId]">) {
  const staff = await requireRole(rolesForRoute("/drivers"));
  const [{ driverId }, sp] = await Promise.all([params, searchParams]);
  const driver = await getDriver(driverId);
  if (!driver) notFound();

  const canWrite = can(staff.role, "drivers.write");
  const canDelete = can(staff.role, "drivers.delete");
  const canAssign = can(staff.role, "assignments.write");
  const canAudit = can(staff.role, "audit.read");
  const canUseAi = can(staff.role, "ai.use");

  const [compliance, assignments, dispatchers, options, audit, hos, driverLoads, aiStatus] = await Promise.all([
    getComplianceContext(),
    listDriverAssignments(driver.id),
    listDispatchers(),
    canAssign ? getAssignmentOptions(driver.id) : Promise.resolve(NO_OPTIONS),
    canAudit ? getDriverAuditHistory(driver.id) : Promise.resolve([] as AuditEntry[]),
    getDriverHos(driver.id),
    listDriverLoads(driver.id),
    canUseAi ? getAiStatus().catch(() => ({ configured: false, enabled: false })) : Promise.resolve(null),
  ]);
  const now = new Date().toISOString();
  const tz = compliance.timeZone;

  const formDriver: DriverFormDriver = {
    id: driver.id,
    fullName: driver.fullName,
    driverCode: driver.driverCode,
    phone: driver.phone,
    email: driver.email,
    cdlNumber: driver.cdlNumber,
    cdlState: driver.cdlState,
    cdlClass: driver.cdlClass,
    cdlExpiresOn: driver.cdlExpiresOn,
    medicalCardExpiresOn: driver.medicalCardExpiresOn,
    homeState: driver.homeState,
    timezone: driver.timezone,
    employmentStatus: driver.employmentStatus,
    hireDate: driver.hireDate,
    terminationDate: driver.terminationDate,
    dispatcherId: driver.dispatcherId,
    notes: driver.notes,
  };
  const controls: AssignmentControls = { canAssign, ...options };

  // Name lookups for the audit trail (units and people referenced by id).
  const names = {
    truck: new Map(assignments.filter((a) => a.truckId).map((a) => [a.truckId!, a.truckUnit ?? "…"])),
    trailer: new Map(assignments.filter((a) => a.trailerId).map((a) => [a.trailerId!, a.trailerUnit ?? "…"])),
    driver: new Map<string, string>([
      [driver.id, driver.fullName],
      ...assignments.filter((a) => a.partnerId).map((a) => [a.partnerId!, a.partnerName ?? "…"] as [string, string]),
    ]),
    dispatcher: new Map(dispatchers.map((d) => [d.id, d.fullName])),
  };

  const tabs: DriverTab[] = [
    {
      value: "overview",
      label: "Overview",
      content: (
        <DriverOverview
          driver={driver}
          compliance={{ today: compliance.today, cdlAlertDays: compliance.cdlAlertDays, docAlertDays: compliance.docAlertDays }}
          controls={controls}
          timeZone={tz}
          now={now}
        />
      ),
    },
    {
      value: "assignments",
      label: "Assignments",
      badge: (
        <span className="ml-1 rounded bg-muted px-1.5 text-xs text-muted-foreground tabular-nums">{assignments.length}</span>
      ),
      content: <AssignmentHistory rows={assignments} timeZone={tz} now={now} canAssign={canAssign} />,
    },
    {
      value: "loads",
      label: "Loads",
      badge: (
        <span className="ml-1 rounded bg-muted px-1.5 text-xs text-muted-foreground tabular-nums">{driverLoads.length}</span>
      ),
      content: <DriverLoadsTab rows={driverLoads} />,
    },
    {
      value: "hos",
      label: "HOS",
      content: hos ? <DriverHosTab data={hos} /> : null,
    },
    {
      value: "documents",
      label: "Documents",
      content: (
        <DocumentsTable
          driverId={driver.id}
          canUpload={can(staff.role, "documents.upload")}
          canReview={can(staff.role, "documents.review")}
          canDelete={can(staff.role, "documents.delete")}
          defaultUploadType="cdl"
        />
      ),
    },
  ];
  if (canAudit) {
    tabs.push({
      value: "history",
      label: "History",
      content: <DriverAuditHistory entries={audit} timeZone={tz} names={names} />,
    });
  }

  const initialTab = typeof sp.tab === "string" ? sp.tab : "overview";

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href="/drivers" className="inline-flex items-center gap-1 hover:text-foreground">
            <ArrowLeft className="size-3" aria-hidden />
            Drivers
          </Link>
        }
        title={driver.fullName}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs">{driver.driverCode}</span>
            <StatusBadge domain="employment" value={driver.employmentStatus} />
            <StatusBadge domain="availability" value={driver.availability} />
            <StatusBadge domain="activity" value={driver.activityState} />
            {driver.dispatcherName ? <span className="text-xs">Dispatcher: {driver.dispatcherName}</span> : null}
          </span>
        }
        actions={
          canWrite || canDelete ? (
            <DriverDetailActions
              driver={formDriver}
              dispatchers={dispatchers}
              canWrite={canWrite}
              canDelete={canDelete}
              today={compliance.today}
              hasAssignment={Boolean(driver.assignmentId)}
            />
          ) : (
            <Button asChild variant="outline" size="sm">
              <Link href="/drivers">
                <ArrowLeft aria-hidden />
                Back to Drivers
              </Link>
            </Button>
          )
        }
      />
      {aiStatus ? (
        <DriverAiSummary driverId={driver.id} driverLabel={`${driver.fullName} (${driver.driverCode})`} availability={aiStatus} />
      ) : null}
      <DriverTabs tabs={tabs} initial={initialTab} />
    </>
  );
}
