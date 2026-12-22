"use client";

import { Eye, Plus, Route } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { DataTable, DataTableToolbar, type DataTableColumn, type SortState } from "@/components/shared/data-table";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";

import { LoadFormDialog } from "./load-form-dialog";
import { cityState, formatLoadMiles, formatRate, formatRpm, formatStopTime } from "./load-format";
import { LoadStatusChips, PickupDateFilter } from "./loads-filters";
import type { LoadPermissions, LoadRow } from "./types";

type Props = {
  rows: LoadRow[];
  total: number;
  page: number;
  pageSize: number;
  sort: SortState;
  isFiltered: boolean;
  counts: Parameters<typeof LoadStatusChips>[0]["counts"];
  countAll: number;
  permissions: LoadPermissions;
  driverOptions: Array<{ value: string; label: string }>;
  homeTimezone: string;
  planningSpeedMph: number;
  clearFiltersHref: string;
};

export function LoadsTable({
  rows,
  total,
  page,
  pageSize,
  sort,
  isFiltered,
  counts,
  countAll,
  permissions,
  driverOptions,
  homeTimezone,
  planningSpeedMph,
  clearFiltersHref,
}: Props) {
  const [createOpen, setCreateOpen] = useState(false);

  const columns: DataTableColumn<LoadRow>[] = [
    {
      id: "number",
      header: "Load #",
      enableSorting: true,
      className: "min-w-28",
      cell: (l) => (
        <div className="flex flex-col">
          <Link href={`/loads/${l.id}`} className="font-mono text-sm font-medium text-foreground hover:underline">
            {l.loadNumber}
          </Link>
          <span className="max-w-32 truncate text-xs text-muted-foreground" title={l.brokerName}>
            {l.brokerName}
          </span>
        </div>
      ),
    },
    {
      id: "status",
      header: "Status",
      enableSorting: true,
      cell: (l) => <StatusBadge domain="load" value={l.status} />,
    },
    {
      id: "route",
      header: "Route",
      className: "min-w-40",
      cell: (l) => (
        <div className="flex flex-col text-sm">
          <span>
            {cityState(l.pickupCity, l.pickupState)} <span className="text-muted-foreground">→</span>{" "}
            {cityState(l.deliveryCity, l.deliveryState)}
          </span>
          {l.brokerReference ? (
            <span className="font-mono text-xs text-muted-foreground">Ref {l.brokerReference}</span>
          ) : null}
        </div>
      ),
    },
    {
      id: "pickup",
      header: "Pickup → delivery window",
      enableSorting: true,
      className: "min-w-40",
      cell: (l) => (
        <span className="flex flex-col text-xs whitespace-nowrap">
          <span>
            <span className="text-muted-foreground">PU</span> {formatStopTime(l.pickupAt, l.pickupTimezone)}
          </span>
          <span>
            <span className="text-muted-foreground">DEL</span> {formatStopTime(l.deliveryAt, l.deliveryTimezone)}
          </span>
          {l.isOverdue ? <span className="font-medium text-destructive">Past delivery time</span> : null}
        </span>
      ),
    },
    {
      id: "driver",
      header: "Driver / equipment",
      enableSorting: true,
      className: "min-w-36",
      cell: (l) =>
        l.driverId ? (
          <div className="flex flex-col text-sm">
            <span>{l.driverName}</span>
            <span className="font-mono text-xs text-muted-foreground">
              {[l.truckUnit ?? "no truck", l.trailerUnit ?? "no trailer"].join(" / ")}
            </span>
          </div>
        ) : (
          <span className="text-sm text-muted-foreground">Unassigned</span>
        ),
    },
    {
      id: "rate",
      header: "Rate",
      enableSorting: true,
      align: "right",
      cell: (l) => (
        <span className="flex flex-col items-end">
          <span className="text-sm">{formatRate(l.rateCents)}</span>
          <span className="text-xs text-muted-foreground 2xl:hidden">{formatLoadMiles(l.miles) ?? "— mi"}</span>
        </span>
      ),
    },
    {
      id: "miles",
      header: "Miles",
      enableSorting: true,
      align: "right",
      className: "hidden 2xl:table-cell",
      cell: (l) => <span className="text-sm">{formatLoadMiles(l.miles) ?? "—"}</span>,
    },
    {
      id: "rpm",
      header: "$/mile",
      enableSorting: true,
      align: "right",
      cell: (l) => <span className="text-sm">{formatRpm(l.ratePerMile) ?? "—"}</span>,
    },
  ];

  const filters = [{ param: "driver", title: "Driver", options: driverOptions }];

  return (
    <div className="flex flex-col gap-3">
      <LoadStatusChips counts={counts} countAll={countAll} />
      <DataTableToolbar
        searchPlaceholder="Search load #, broker, city…"
        filters={filters}
        actions={
          <>
            <PickupDateFilter timeZone={homeTimezone} />
            {permissions.canWrite ? (
              <LoadFormDialog
                open={createOpen}
                onOpenChange={setCreateOpen}
                homeTimezone={homeTimezone}
                planningSpeedMph={planningSpeedMph}
                openAfterCreate
                trigger={
                  <Button size="sm">
                    <Plus aria-hidden />
                    New load
                  </Button>
                }
              />
            ) : null}
          </>
        }
      />
      <DataTable
        columns={columns}
        data={rows}
        getRowId={(l) => l.id}
        total={total}
        page={page}
        pageSize={pageSize}
        sort={sort}
        isFiltered={isFiltered}
        clearFiltersHref={clearFiltersHref}
        getRowHref={(l) => `/loads/${l.id}`}
        rowActions={(l) => (
          <DropdownMenuItem asChild>
            <Link href={`/loads/${l.id}`}>
              <Eye aria-hidden />
              Open load
            </Link>
          </DropdownMenuItem>
        )}
        emptyState={
          <EmptyState
            icon={Route}
            title="No loads yet"
            description={
              permissions.canWrite
                ? "Create your first load to start dispatching."
                : "Admins and dispatchers create loads. Once they do, they appear here."
            }
            action={
              permissions.canWrite ? (
                <Button size="sm" onClick={() => setCreateOpen(true)}>
                  <Plus aria-hidden />
                  New load
                </Button>
              ) : undefined
            }
          />
        }
      />
    </div>
  );
}
