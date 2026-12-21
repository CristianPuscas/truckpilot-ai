"use client";

import { Eye, Pencil, Trash2, UserMinus, UserPlus, Users } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { DataTable, DataTableToolbar, type DataTableColumn, type SortState } from "@/components/shared/data-table";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { EMPLOYMENT_STATUS_LABELS, EMPLOYMENT_STATUSES } from "@/lib/validation/drivers";

import { DeactivateDriverDialog } from "./deactivate-driver-dialog";
import { DeleteDriverDialog } from "./delete-driver-dialog";
import { DriverFormDialog } from "./driver-form-dialog";
import { ExpiryDate } from "./expiry-badge";
import type { ComplianceThresholds, DispatcherChoice, DriverPermissions, DriverTableRow } from "./types";

type DriversTableProps = {
  rows: DriverTableRow[];
  total: number;
  page: number;
  pageSize: number;
  sort: SortState;
  isFiltered: boolean;
  permissions: DriverPermissions;
  dispatchers: DispatcherChoice[];
  defaultTimezone: string;
  compliance: ComplianceThresholds;
  /** Where "Clear filters" goes (keeps the dispatcher's scope). */
  clearFiltersHref: string;
};

const AVAILABILITY_OPTIONS = [
  { value: "available", label: "Available" },
  { value: "on_load", label: "On load" },
  { value: "unavailable", label: "Unavailable (driving)" },
  { value: "inactive", label: "Inactive / on leave" },
];
const ACTIVITY_OPTIONS = [
  { value: "driving", label: "Driving" },
  { value: "on_duty", label: "On duty" },
  { value: "sleeper", label: "Sleeper" },
  { value: "on_break", label: "On break" },
  { value: "off_duty", label: "Off duty" },
  { value: "no_data", label: "No data" },
];
const CDL_OPTIONS = [
  { value: "expiring", label: "Expiring soon" },
  { value: "expired", label: "Expired" },
];

export function DriversTable({
  rows,
  total,
  page,
  pageSize,
  sort,
  isFiltered,
  permissions,
  dispatchers,
  defaultTimezone,
  compliance,
  clearFiltersHref,
}: DriversTableProps) {
  const [createOpen, setCreateOpen] = useState(false);
  // The selected row outlives `open` so dialogs keep their content while closing.
  const [editing, setEditing] = useState<DriverTableRow | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [deactivating, setDeactivating] = useState<DriverTableRow | null>(null);
  const [deactivateOpen, setDeactivateOpen] = useState(false);
  const [deleting, setDeleting] = useState<DriverTableRow | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const columns: DataTableColumn<DriverTableRow>[] = [
    {
      id: "name",
      header: "Driver",
      enableSorting: true,
      className: "min-w-44",
      cell: (d) => (
        <div className="flex flex-col">
          <Link href={`/drivers/${d.id}`} className="font-medium text-foreground hover:underline">
            {d.fullName}
          </Link>
          <span className="text-xs text-muted-foreground">{d.phone ?? d.email ?? "No contact on file"}</span>
        </div>
      ),
    },
    {
      id: "code",
      header: "Code",
      enableSorting: true,
      cell: (d) => <span className="font-mono text-xs">{d.driverCode}</span>,
    },
    {
      id: "cdl",
      header: "CDL",
      className: "hidden lg:table-cell",
      cell: (d) => (
        <div className="flex flex-col">
          <span className="font-mono text-xs">{d.cdlNumber}</span>
          <span className="text-xs text-muted-foreground">
            {d.cdlState}
            {d.cdlClass ? ` · Class ${d.cdlClass}` : ""}
          </span>
        </div>
      ),
    },
    {
      id: "cdl_expiry",
      header: "CDL expiry",
      enableSorting: true,
      cell: (d) => (
        <ExpiryDate date={d.cdlExpiresOn} today={compliance.today} thresholdDays={compliance.cdlAlertDays} />
      ),
    },
    {
      id: "equipment",
      header: "Truck / trailer",
      enableSorting: true,
      cell: (d) =>
        d.truckUnit || d.trailerUnit ? (
          <div className="flex flex-col text-sm">
            <span className="font-mono text-xs">{d.truckUnit ?? "No truck"}</span>
            <span className="font-mono text-xs text-muted-foreground">{d.trailerUnit ?? "No trailer"}</span>
          </div>
        ) : (
          <span className="text-sm text-muted-foreground">Unassigned</span>
        ),
    },
    {
      id: "co_driver",
      header: "Co-driver",
      className: "hidden xl:table-cell",
      cell: (d) =>
        d.coDriverName ? (
          <span className="text-sm">
            {d.coDriverName}
            {d.assignmentRole === "co_driver" ? (
              <span className="block text-xs text-muted-foreground">rides as co-driver</span>
            ) : null}
          </span>
        ) : (
          <span className="text-sm text-muted-foreground">—</span>
        ),
    },
    {
      id: "status",
      header: "Status",
      enableSorting: true,
      cell: (d) => <StatusBadge domain="employment" value={d.employmentStatus} />,
    },
    {
      id: "availability",
      header: "Duty / availability",
      enableSorting: true,
      cell: (d) => (
        <div className="flex flex-col items-start gap-1">
          <StatusBadge domain="activity" value={d.activityState} />
          <span className="text-xs text-muted-foreground">
            {d.availability === "on_load" && d.activeLoadNumber
              ? `On load ${d.activeLoadNumber}`
              : AVAILABILITY_OPTIONS.find((o) => o.value === d.availability)?.label ?? d.availability}
            {d.statusSinceLabel ? ` · since ${d.statusSinceLabel}` : ""}
          </span>
        </div>
      ),
    },
    {
      id: "dispatcher",
      header: "Dispatcher",
      enableSorting: true,
      className: "hidden 2xl:table-cell",
      cell: (d) => <span className="text-sm">{d.dispatcherName ?? <span className="text-muted-foreground">—</span>}</span>,
    },
  ];

  const filters = [
    {
      param: "status",
      title: "Status",
      options: EMPLOYMENT_STATUSES.map((s) => ({ value: s, label: EMPLOYMENT_STATUS_LABELS[s] })),
    },
    { param: "availability", title: "Availability", options: AVAILABILITY_OPTIONS },
    { param: "activity", title: "Duty status", options: ACTIVITY_OPTIONS },
    { param: "cdl", title: "CDL expiry", options: CDL_OPTIONS },
    {
      param: "dispatcher",
      title: "Dispatcher",
      options: [
        { value: "none", label: "No dispatcher" },
        ...dispatchers.map((d) => ({ value: d.id, label: d.isActive ? d.fullName : `${d.fullName} (inactive)` })),
      ],
    },
  ];

  const hasAnyAction = permissions.canWrite || permissions.canDelete;

  return (
    <div className="flex flex-col gap-3">
      <DataTableToolbar
        searchPlaceholder="Search name, code or CDL…"
        filters={filters}
        actions={
          permissions.canWrite ? (
            <DriverFormDialog
              open={createOpen}
              onOpenChange={setCreateOpen}
              dispatchers={dispatchers}
              defaultTimezone={defaultTimezone}
              openAfterCreate
              trigger={
                <Button size="sm">
                  <UserPlus aria-hidden />
                  Add driver
                </Button>
              }
            />
          ) : null
        }
      />
      <DataTable
        columns={columns}
        data={rows}
        getRowId={(d) => d.id}
        total={total}
        page={page}
        pageSize={pageSize}
        sort={sort}
        isFiltered={isFiltered}
        clearFiltersHref={clearFiltersHref}
        getRowHref={(d) => `/drivers/${d.id}`}
        rowActions={(d) => (
          <>
            <DropdownMenuItem asChild>
              <Link href={`/drivers/${d.id}`}>
                <Eye aria-hidden />
                View
              </Link>
            </DropdownMenuItem>
            {hasAnyAction ? <DropdownMenuSeparator /> : null}
            {permissions.canWrite ? (
              <DropdownMenuItem onSelect={() => {
                  setEditing(d);
                  setEditOpen(true);
                }}>
                <Pencil aria-hidden />
                Edit
              </DropdownMenuItem>
            ) : null}
            {permissions.canWrite && (d.employmentStatus === "active" || d.employmentStatus === "on_leave") ? (
              <DropdownMenuItem onSelect={() => {
                  setDeactivating(d);
                  setDeactivateOpen(true);
                }}>
                <UserMinus aria-hidden />
                Deactivate
              </DropdownMenuItem>
            ) : null}
            {permissions.canDelete ? (
              <DropdownMenuItem variant="destructive" onSelect={() => {
                  setDeleting(d);
                  setDeleteOpen(true);
                }}>
                <Trash2 aria-hidden />
                Delete
              </DropdownMenuItem>
            ) : null}
          </>
        )}
        emptyState={
          <EmptyState
            icon={Users}
            title="No drivers yet"
            description={
              permissions.canWrite
                ? "Add your first driver to start tracking CDLs, assignments and availability."
                : "Admins and Safety add drivers. Once they do, they appear here."
            }
            action={
              permissions.canWrite ? (
                <Button size="sm" onClick={() => setCreateOpen(true)}>
                  <UserPlus aria-hidden />
                  Add driver
                </Button>
              ) : undefined
            }
          />
        }
      />

      {permissions.canWrite ? (
        <>
          <DriverFormDialog
            driver={editing}
            open={editOpen}
            onOpenChange={setEditOpen}
            dispatchers={dispatchers}
            defaultTimezone={defaultTimezone}
          />
          <DeactivateDriverDialog
            driver={
              deactivating
                ? {
                    id: deactivating.id,
                    fullName: deactivating.fullName,
                    hasAssignment: Boolean(deactivating.truckUnit || deactivating.trailerUnit || deactivating.coDriverName),
                  }
                : null
            }
            today={compliance.today}
            open={deactivateOpen}
            onOpenChange={setDeactivateOpen}
          />
        </>
      ) : null}
      {permissions.canDelete ? (
        <DeleteDriverDialog
          driver={deleting}
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
        />
      ) : null}
    </div>
  );
}
