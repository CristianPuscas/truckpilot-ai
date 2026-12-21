import { AlertOctagon, BatteryLow, CircleCheck, CircleSlash, Gauge, TriangleAlert } from "lucide-react";
import type { Metadata } from "next";

import { DriversScopeToggle } from "@/components/drivers/drivers-scope-toggle";
import { HosBoard } from "@/components/hos/hos-board";
import { HosDisclaimer } from "@/components/hos/hos-disclaimer";
import { cycleLabel } from "@/components/hos/hos-format";
import { rolesForRoute } from "@/components/layout/nav-config";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { formatInTz } from "@/domain/format";
import { requireRole } from "@/lib/auth/session";
import { getHosBoard, parseHosBoardParams } from "@/server/queries/hos";

export const metadata: Metadata = { title: "Hours of Service" };

export default async function HosBoardPage({ searchParams }: PageProps<"/hos">) {
  const staff = await requireRole(rolesForRoute("/hos"));
  const params = parseHosBoardParams(await searchParams, staff.role);
  const board = await getHosBoard(params);

  const isDispatcher = staff.role === "dispatcher";
  const scopeQs = isDispatcher ? `scope=${params.scope}&` : "";
  const filterHref = (qs: string) => `/hos?${scopeQs}${qs}`;
  const isFiltered = Boolean(params.q) || params.alert.length > 0 || params.canDrive.length > 0;
  const s = board.summary;

  return (
    <>
      <PageHeader
        eyebrow="Compliance"
        title="Hours of Service"
        description={
          <>
            {isDispatcher && params.scope === "mine"
              ? "Live HOS clocks for the drivers you dispatch."
              : "Live HOS clocks for every active driver."}{" "}
            Remaining drive, shift, break and cycle time are computed from effective duty-status events (
            {cycleLabel(board.config.cycle)} cycle). Times are shown in each driver&apos;s timezone; calculated at{" "}
            {formatInTz(board.asOf, board.homeTerminalTimezone, "time")} ({board.homeTerminalTimezone}).
          </>
        }
        actions={isDispatcher ? <DriversScopeToggle scope={params.scope} /> : undefined}
      />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6" data-testid="hos-summary">
        <StatCard label="Violations" value={s.violation} icon={AlertOctagon} tone="red" hint="last 8 days or this shift" href={filterHref("alert=violation")} />
        <StatCard label="Out of hours" value={s.out_of_hours} icon={CircleSlash} tone="orange" hint="cannot drive now" href={filterHref("alert=out_of_hours")} />
        <StatCard label="Warnings" value={s.warning} icon={TriangleAlert} tone="amber" hint="a clock at its threshold" href={filterHref("alert=warning")} />
        <StatCard label="OK" value={s.ok} icon={CircleCheck} tone="green" hint="no alert" href={filterHref("alert=ok")} />
        <StatCard label="Can drive now" value={s.can_drive} icon={Gauge} tone="blue" hint={`of ${s.drivers} drivers`} href={filterHref("can_drive=yes")} />
        <StatCard label="No duty data" value={s.no_data} icon={BatteryLow} tone="slate" hint="no events on record" href={filterHref("alert=no_data")} />
      </div>
      <HosBoard
        rows={board.rows}
        total={board.total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        isFiltered={isFiltered}
        thresholds={board.config.warnThresholdsMin}
        clearFiltersHref={isDispatcher ? `?scope=${params.scope}` : "?"}
      />
      <HosDisclaimer className="mt-4" />
    </>
  );
}
