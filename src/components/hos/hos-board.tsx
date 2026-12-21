"use client";

import { Clock } from "lucide-react";
import Link from "next/link";

import { DataTable, DataTableToolbar, type DataTableColumn, type SortState } from "@/components/shared/data-table";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { formatDuration, formatInTz } from "@/domain/format";
import type { HosWarnThresholds } from "@/domain/hos";

import { ClockBar } from "./clock-bar";
import { CLOCK_LABELS } from "./hos-format";
import { OriginBadge } from "./origin-badge";
import type { HosBoardRow } from "./types";

type HosBoardProps = {
  rows: HosBoardRow[];
  total: number;
  page: number;
  pageSize: number;
  sort: SortState;
  isFiltered: boolean;
  thresholds: HosWarnThresholds;
  clearFiltersHref: string;
};

const ALERT_OPTIONS = [
  { value: "violation", label: "Violation" },
  { value: "out_of_hours", label: "Out of hours" },
  { value: "warning", label: "Warning" },
  { value: "ok", label: "OK" },
  { value: "no_data", label: "No duty data" },
];
const CAN_DRIVE_OPTIONS = [
  { value: "yes", label: "Can drive now" },
  { value: "no", label: "Cannot drive now" },
];

function NoData() {
  return <span className="text-xs text-muted-foreground">—</span>;
}

export function HosBoard({ rows, total, page, pageSize, sort, isFiltered, thresholds, clearFiltersHref }: HosBoardProps) {
  const clock = (
    id: "drive" | "shift" | "break" | "cycle",
    header: string,
    pick: (r: HosBoardRow) => { remaining: number; limit: number },
    className?: string,
  ): DataTableColumn<HosBoardRow> => ({
    id,
    header,
    enableSorting: true,
    className: `w-28 min-w-24 ${className ?? ""}`,
    cell: (r) => {
      if (!r.hasData) return <NoData />;
      const { remaining, limit } = pick(r);
      return (
        <ClockBar
          remainingMin={remaining}
          limitMin={limit}
          thresholdMin={thresholds[id]}
          label={`${r.fullName}: ${CLOCK_LABELS[id]} remaining`}
        />
      );
    },
  });

  const columns: DataTableColumn<HosBoardRow>[] = [
    {
      id: "name",
      header: "Driver",
      enableSorting: true,
      className: "min-w-44",
      cell: (r) => (
        <div className="flex flex-col">
          <Link
            href={`/hos/${r.driverId}`}
            className="font-medium text-foreground hover:underline"
            data-testid="hos-board-driver"
            data-driver-code={r.driverCode}
            data-as-of={r.result.asOf}
          >
            {r.fullName}
          </Link>
          <span className="text-xs text-muted-foreground">
            <span className="font-mono">{r.driverCode}</span>
            {r.dispatcherName ? ` · ${r.dispatcherName}` : ""}
          </span>
        </div>
      ),
    },
    {
      id: "status",
      header: "Status",
      enableSorting: true,
      cell: (r) =>
        r.result.currentStatus ? (
          <div className="flex flex-col items-start gap-0.5">
            <StatusBadge domain="duty" value={r.result.currentStatus} />
            {r.result.currentStatusSince ? (
              <span className="hidden text-xs text-muted-foreground tabular-nums lg:inline">
                since {formatInTz(r.result.currentStatusSince, r.timezone, "short")}
              </span>
            ) : null}
          </div>
        ) : (
          <StatusBadge domain="activity" value="no_data" />
        ),
    },
    {
      id: "alert",
      header: "Alert",
      enableSorting: true,
      cell: (r) =>
        r.hasData ? (
          <div className="flex flex-col items-start gap-0.5">
            <StatusBadge domain="hosAlert" value={r.result.alertLevel} />
            {r.result.violationCount > 0 ? (
              <span className="text-xs text-red-700 tabular-nums">
                {r.result.violationCount} violation{r.result.violationCount === 1 ? "" : "s"} (8 days)
              </span>
            ) : null}
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">No duty data</span>
        ),
    },
    {
      id: "can_drive",
      header: "Can drive",
      className: "min-w-32",
      cell: (r) => {
        if (!r.hasData) return <span className="text-xs text-muted-foreground">Unknown</span>;
        if (r.result.canDrive) {
          return (
            <div className="flex flex-col">
              <span className="text-sm font-medium text-green-700">Yes</span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {formatDuration(r.result.clocks.availableDrivingNowMin)} available
              </span>
            </div>
          );
        }
        return (
          <div className="flex flex-col">
            <span className="text-sm font-medium text-red-700">No</span>
            <span className="text-xs text-muted-foreground tabular-nums">
              {r.result.timestamps.earliestDriveAt
                ? `from ${formatInTz(r.result.timestamps.earliestDriveAt, r.timezone, "short")}`
                : r.result.limitingFactor
                  ? `${r.result.limitingFactor} limit`
                  : null}
            </span>
          </div>
        );
      },
    },
    clock("drive", "Drive", (r) => ({ remaining: r.result.clocks.driveRemainingMin, limit: r.result.limits.driveMin })),
    clock("shift", "Shift", (r) => ({ remaining: r.result.clocks.shiftRemainingMin, limit: r.result.limits.windowMin })),
    clock(
      "break",
      "Break",
      (r) => ({ remaining: r.result.clocks.breakRemainingMin, limit: r.result.limits.breakAfterDrivingMin }),
      "hidden lg:table-cell",
    ),
    clock("cycle", "Cycle", (r) => ({ remaining: r.result.clocks.cycleRemainingMin, limit: r.result.limits.cycleMin })),
    {
      id: "last_event",
      header: "Last event",
      enableSorting: true,
      className: "hidden lg:table-cell",
      cell: (r) =>
        r.lastEvent ? (
          <div className="flex flex-col items-start gap-0.5">
            <span className="text-xs tabular-nums">{formatInTz(r.lastEvent.startedAt, r.timezone, "short")}</span>
            <span className="flex flex-wrap items-center gap-1">
              <StatusBadge domain="duty" value={r.lastEvent.status} short dot={false} />
              <OriginBadge origin={r.lastEvent.origin} />
            </span>
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">None</span>
        ),
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      <DataTableToolbar
        searchPlaceholder="Search name or driver code…"
        filters={[
          { param: "alert", title: "Alert level", options: ALERT_OPTIONS },
          { param: "can_drive", title: "Can drive", options: CAN_DRIVE_OPTIONS },
        ]}
      />
      <DataTable
        columns={columns}
        data={rows}
        getRowId={(r) => r.driverId}
        getRowHref={(r) => `/hos/${r.driverId}`}
        total={total}
        page={page}
        pageSize={pageSize}
        sort={sort}
        isFiltered={isFiltered}
        clearFiltersHref={clearFiltersHref}
        emptyState={
          <EmptyState
            icon={Clock}
            title="No drivers to show"
            description="There are no active drivers in this view. Drivers appear here as soon as they are added; their clocks come from their duty-status events."
          />
        }
      />
    </div>
  );
}
