import type { Metadata } from "next";

import { FleetTable } from "@/components/fleet/fleet-table";
import { FleetTabs } from "@/components/fleet/fleet-tabs";
import { toFleetTableRow } from "@/components/fleet/view-model";
import { rolesForRoute } from "@/components/layout/nav-config";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { can } from "@/lib/auth/permissions";
import { requireRole } from "@/lib/auth/session";
import type { FleetTab } from "@/lib/validation/fleet";
import { getFleetContext, getFleetCounts, listTrailers, listTrucks, parseFleetParams } from "@/server/queries/fleet";

export const metadata: Metadata = { title: "Fleet" };

export default async function FleetPage({ searchParams }: PageProps<"/trucks">) {
  const staff = await requireRole(rolesForRoute("/trucks"));
  const sp = await searchParams;
  const tab: FleetTab = sp.tab === "trailers" ? "trailers" : "trucks";
  const params = parseFleetParams(sp);
  const canWrite = can(staff.role, "fleet.write");

  const [ctx, counts, list] = await Promise.all([
    getFleetContext(),
    getFleetCounts(),
    tab === "trucks" ? listTrucks(params) : listTrailers(params),
  ]);
  const rows = list.rows.map((r) => toFleetTableRow(r, ctx));
  const isFiltered = Boolean(params.q) || params.filters.status.length > 0 || params.filters.compliance.length > 0;

  return (
    <>
      <PageHeader
        title="Fleet"
        description={`Trucks and trailers with their status, current drivers and compliance dates. Due dates use ${ctx.timeZone}; “due soon” means within ${ctx.alertDays} days.`}
        actions={
          canWrite ? null : (
            <Badge variant="secondary" className="font-normal">
              Read-only
            </Badge>
          )
        }
      />
      <div className="flex flex-col gap-4">
        <FleetTabs active={tab} counts={counts} />
        <FleetTable
          key={tab}
          kind={tab === "trucks" ? "truck" : "trailer"}
          rows={rows}
          total={list.total}
          page={params.page}
          pageSize={params.pageSize}
          sort={params.sort}
          isFiltered={isFiltered}
          canWrite={canWrite}
          alertDays={ctx.alertDays}
        />
      </div>
    </>
  );
}
