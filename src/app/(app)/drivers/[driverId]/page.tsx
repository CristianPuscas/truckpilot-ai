import { ArrowLeft, Clock, FileText, Route } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AssignmentHistory } from "@/components/drivers/assignment-history";
import { DriverAuditHistory } from "@/components/drivers/driver-audit-history";
import { DriverDetailActions } from "@/components/drivers/driver-detail-actions";
import { DriverOverview, type AssignmentControls } from "@/components/drivers/driver-overview";
import { DriverTabs, type DriverTab } from "@/components/drivers/driver-tabs";
import type { DriverFormDriver } from "@/components/drivers/types";
import { rolesForRoute } from "@/components/layout/nav-config";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { can } from "@/lib/auth/permissions";
import { requireRole } from "@/lib/auth/session";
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

  const [compliance, assignments, dispatchers, options, audit] = await Promise.all([
    getComplianceContext(),
    listDriverAssignments(driver.id),
    listDispatchers(),
    canAssign ? getAssignmentOptions(driver.id) : Promise.resolve(NO_OPTIONS),
    canAudit ? getDriverAuditHistory(driver.id) : Promise.resolve([] as AuditEntry[]),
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
      content: (
        <EmptyState
          variant="card"
          icon={Route}
          title="Load history arrives with Dispatch (Phase 4)"
          description={
            driver.activeLoadNumber
              ? `Currently on load ${driver.activeLoadNumber}. The full list of this driver's loads will appear here once the Dispatch module ships.`
              : "The list of loads this driver hauled will appear here once the Dispatch module ships. Nothing here is simulated."
          }
        />
      ),
    },
    {
      value: "hos",
      label: "HOS",
      content: (
        <EmptyState
          variant="card"
          icon={Clock}
          title="Hours of Service arrive in Phase 3"
          description="Duty-status timeline, remaining drive/shift/cycle time and corrections for this driver will appear here once the HOS engine ships. No HOS numbers are approximated."
        />
      ),
    },
    {
      value: "documents",
      label: "Documents",
      content: (
        <EmptyState
          variant="card"
          icon={FileText}
          title="Documents arrive in Phase 4"
          description="CDL scans, medical cards and other driver documents will be uploaded and reviewed here."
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
      <DriverTabs tabs={tabs} initial={initialTab} />
    </>
  );
}
