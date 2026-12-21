import type { Metadata } from "next";

import { DriversScopeToggle } from "@/components/drivers/drivers-scope-toggle";
import { DriversTable } from "@/components/drivers/drivers-table";
import type { DriverTableRow } from "@/components/drivers/types";
import { rolesForRoute } from "@/components/layout/nav-config";
import { PageHeader } from "@/components/shared/page-header";
import { formatInTz } from "@/domain/format";
import { can } from "@/lib/auth/permissions";
import { requireRole } from "@/lib/auth/session";
import {
  getComplianceContext,
  listDispatchers,
  listDrivers,
  parseDriversParams,
  type DriverRow,
} from "@/server/queries/drivers";

export const metadata: Metadata = { title: "Drivers" };

function toTableRow(d: DriverRow, timeZone: string): DriverTableRow {
  return {
    id: d.id,
    fullName: d.fullName,
    driverCode: d.driverCode,
    phone: d.phone,
    email: d.email,
    cdlNumber: d.cdlNumber,
    cdlState: d.cdlState,
    cdlClass: d.cdlClass,
    cdlExpiresOn: d.cdlExpiresOn,
    medicalCardExpiresOn: d.medicalCardExpiresOn,
    homeState: d.homeState,
    timezone: d.timezone,
    employmentStatus: d.employmentStatus,
    hireDate: d.hireDate,
    terminationDate: d.terminationDate,
    dispatcherId: d.dispatcherId,
    notes: d.notes,
    dispatcherName: d.dispatcherName,
    truckId: d.truckId,
    truckUnit: d.truckUnit,
    trailerId: d.trailerId,
    trailerUnit: d.trailerUnit,
    coDriverName: d.coDriverName,
    assignmentRole: d.assignmentRole,
    activityState: d.activityState,
    availability: d.availability,
    statusSinceLabel: d.statusSince ? formatInTz(d.statusSince, timeZone, "short") : null,
    activeLoadNumber: d.activeLoadNumber,
  };
}

export default async function DriversPage({ searchParams }: PageProps<"/drivers">) {
  const staff = await requireRole(rolesForRoute("/drivers"));
  const raw = await searchParams;
  const params = parseDriversParams(raw, staff.role);

  const [{ rows, total }, dispatchers, compliance] = await Promise.all([
    listDrivers(params),
    listDispatchers(),
    getComplianceContext(),
  ]);

  const isFiltered =
    Boolean(params.q) ||
    params.status.length > 0 ||
    params.availability.length > 0 ||
    params.activity.length > 0 ||
    params.cdl.length > 0 ||
    params.dispatcher.length > 0;
  const isDispatcher = staff.role === "dispatcher";
  const canWrite = can(staff.role, "drivers.write");

  return (
    <>
      <PageHeader
        eyebrow="Operations"
        title="Drivers"
        description={
          <>
            {isDispatcher && params.scope === "mine"
              ? "Drivers you dispatch. Switch to “All drivers” to see the whole fleet."
              : "Every driver record: CDL, current equipment, availability and duty status."}{" "}
            Terminated drivers are hidden unless you filter by status. Dates in {compliance.timeZone}.
            {canWrite ? null : " Driver records are maintained by Admin and Safety."}
          </>
        }
        actions={isDispatcher ? <DriversScopeToggle scope={params.scope} /> : undefined}
      />
      <DriversTable
        rows={rows.map((d) => toTableRow(d, compliance.timeZone))}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        isFiltered={isFiltered}
        permissions={{
          canWrite,
          canDelete: can(staff.role, "drivers.delete"),
          canAssign: can(staff.role, "assignments.write"),
        }}
        dispatchers={dispatchers}
        defaultTimezone={compliance.timeZone}
        compliance={{
          today: compliance.today,
          cdlAlertDays: compliance.cdlAlertDays,
          docAlertDays: compliance.docAlertDays,
        }}
        clearFiltersHref={isDispatcher ? `?scope=${params.scope}` : "?"}
      />
    </>
  );
}
