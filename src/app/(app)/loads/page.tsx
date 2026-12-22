import type { Metadata } from "next";

import { DriversScopeToggle } from "@/components/drivers/drivers-scope-toggle";
import { rolesForRoute } from "@/components/layout/nav-config";
import { LoadsTable } from "@/components/loads/loads-table";
import { PageHeader } from "@/components/shared/page-header";
import { can } from "@/lib/auth/permissions";
import { requireRole } from "@/lib/auth/session";
import { listLoadDriverFilterOptions, listLoads, parseLoadsParams } from "@/server/queries/loads";
import { getCompanySettings } from "@/server/queries/settings";

/** `2026-11-23` → `Nov 23, 2026` (a calendar day; no timezone shift). */
function formatLocalDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export const metadata: Metadata = { title: "Dispatch / Loads" };

export default async function LoadsPage({ searchParams }: PageProps<"/loads">) {
  const staff = await requireRole(rolesForRoute("/loads"));
  const params = parseLoadsParams(await searchParams, staff.role);

  const [result, drivers, settings] = await Promise.all([
    listLoads(params),
    listLoadDriverFilterOptions(),
    getCompanySettings(),
  ]);

  const isDispatcher = staff.role === "dispatcher";
  const canWrite = can(staff.role, "loads.write");
  const isFiltered =
    Boolean(params.q) || params.status.length > 0 || params.driver.length > 0 || Boolean(params.from) ||
    Boolean(params.to) ||
    Boolean(params.deliveredFrom);
  const driverOptions = [...drivers]
    .sort((a, b) => Number(b.isMine) - Number(a.isMine) || a.fullName.localeCompare(b.fullName))
    .map((d) => ({ value: d.id, label: `${d.fullName} (${d.driverCode})${isDispatcher && d.isMine ? " · mine" : ""}` }));

  return (
    <>
      <PageHeader
        eyebrow="Operations"
        title="Dispatch / Loads"
        description={
          <>
            {isDispatcher && params.scope === "mine"
              ? "Loads of the drivers you dispatch, plus unassigned loads. Switch to “All drivers” for the whole board."
              : "Every load: route, appointment windows, driver and equipment, rate and status."}{" "}
            Appointments are shown in each stop&apos;s local time; the pickup date filter uses {result.timeZone}.
            {params.deliveredFrom ? (
              <span data-testid="loads-delivered-from">
                {" "}
                Showing loads delivered on or after {formatLocalDay(params.deliveredFrom)} ({result.timeZone}).
              </span>
            ) : null}
            {canWrite ? null : " Loads are managed by Admin and Dispatch."}
          </>
        }
        actions={isDispatcher ? <DriversScopeToggle scope={params.scope} /> : undefined}
      />
      <LoadsTable
        rows={result.rows}
        total={result.total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        isFiltered={isFiltered}
        counts={result.counts}
        countAll={result.countAll}
        permissions={{ canWrite, canReopen: can(staff.role, "loads.reopen") }}
        driverOptions={driverOptions}
        homeTimezone={result.timeZone}
        planningSpeedMph={settings?.planningAvgSpeedMph ?? 50}
        clearFiltersHref={isDispatcher ? `?scope=${params.scope}` : "?"}
      />
    </>
  );
}
