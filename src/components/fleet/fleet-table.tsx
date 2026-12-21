"use client";

import { Container, Eye, Pencil, Plus, RefreshCcw, Truck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { DataTable, DataTableToolbar, type DataTableColumn, type SortState } from "@/components/shared/data-table";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import {
  COMPLIANCE_FILTER_LABELS,
  COMPLIANCE_FILTERS,
  EQUIPMENT_STATUS_LABELS,
  EQUIPMENT_STATUSES,
  type EquipmentKind,
} from "@/lib/validation/fleet";

import { ComplianceDateCell } from "./compliance-badge";
import { EquipmentFormDialog } from "./equipment-form-dialog";
import { EquipmentStatusWithReason } from "./equipment-status";
import { StatusChangeDialog } from "./status-change-dialog";
import type { FleetTableRow } from "./types";

type Props = {
  kind: EquipmentKind;
  rows: FleetTableRow[];
  total: number;
  page: number;
  pageSize: number;
  sort: SortState | null;
  isFiltered: boolean;
  canWrite: boolean;
  alertDays: number;
};

function detailHref(row: FleetTableRow): string {
  return row.kind === "truck" ? `/trucks/${row.id}` : `/trucks/trailers/${row.id}`;
}

function vehicleLine(row: FleetTableRow): string {
  return [row.modelYear, row.make, row.model].filter(Boolean).join(" ");
}

export function FleetTable({ kind, rows, total, page, pageSize, sort, isFiltered, canWrite, alertDays }: Props) {
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<FleetTableRow | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [statusFor, setStatusFor] = useState<FleetTableRow | null>(null);
  const noun = kind === "truck" ? "truck" : "trailer";
  const Icon = kind === "truck" ? Truck : Container;

  const columns: DataTableColumn<FleetTableRow>[] = [
    {
      id: "unit",
      header: "Unit",
      enableSorting: true,
      className: "pl-4",
      cell: (row) => (
        <div className="min-w-0">
          <Link href={detailHref(row)} className="font-mono text-sm font-semibold text-foreground hover:underline">
            {row.unitNumber}
          </Link>
          {row.licensePlate ? (
            <div className="text-xs text-muted-foreground xl:hidden">
              {row.licensePlate}
              {row.plateState ? ` · ${row.plateState}` : ""}
            </div>
          ) : null}
        </div>
      ),
    },
    {
      id: "year",
      header: kind === "truck" ? "Make / model" : "Type / model",
      enableSorting: true,
      cell: (row) => {
        const line = vehicleLine(row);
        return (
          <div className="max-w-[14rem] min-w-0">
            {kind === "trailer" ? (
              <div className="text-sm font-medium">
                {row.typeLabel}
                {row.lengthFt ? <span className="text-muted-foreground"> · {row.lengthFt} ft</span> : null}
              </div>
            ) : null}
            <div className={kind === "trailer" ? "truncate text-xs text-muted-foreground" : "truncate text-sm"} title={line}>
              {line || <span className="text-muted-foreground">—</span>}
            </div>
          </div>
        );
      },
    },
    {
      id: "vin",
      header: "VIN",
      className: "hidden xl:table-cell",
      cell: (row) =>
        row.vin ? (
          <span className="font-mono text-xs tracking-tight">{row.vin}</span>
        ) : (
          <span className="text-sm text-muted-foreground">—</span>
        ),
    },
    {
      id: "plate",
      header: "Plate",
      className: "hidden xl:table-cell",
      cell: (row) =>
        row.licensePlate ? (
          <span className="text-sm whitespace-nowrap">
            <span className="font-mono">{row.licensePlate}</span>
            {row.plateState ? <span className="text-muted-foreground"> · {row.plateState}</span> : null}
          </span>
        ) : (
          <span className="text-sm text-muted-foreground">—</span>
        ),
    },
    {
      id: "status",
      header: "Status",
      enableSorting: true,
      cell: (row) => <EquipmentStatusWithReason status={row.status} change={row.statusChange} />,
    },
    {
      id: "drivers",
      header: "Current driver",
      cell: (row) =>
        row.currentDrivers.length === 0 ? (
          <span className="text-sm text-muted-foreground">Unassigned</span>
        ) : (
          <ul className="space-y-0.5">
            {row.currentDrivers.map((d) => (
              <li key={d.driverId} className="max-w-[12rem] truncate text-sm">
                <Link href={`/drivers/${d.driverId}`} className="hover:underline">
                  {d.fullName}
                </Link>
                {d.role === "co_driver" ? <span className="text-xs text-muted-foreground"> (co)</span> : null}
              </li>
            ))}
          </ul>
        ),
    },
    {
      id: "inspection",
      header: "Inspection due",
      enableSorting: true,
      cell: (row) => <ComplianceDateCell value={row.inspection} />,
    },
    {
      id: "registration",
      header: "Registration",
      enableSorting: true,
      className: "pr-4",
      cell: (row) => <ComplianceDateCell value={row.registration} />,
    },
  ];

  const addButton = canWrite ? (
    <Button size="sm" onClick={() => setCreating(true)}>
      <Plus aria-hidden />
      Add {noun}
    </Button>
  ) : null;

  return (
    <div className="flex flex-col gap-3">
      <DataTableToolbar
        searchPlaceholder={kind === "truck" ? "Unit, VIN, plate, make, model…" : "Unit, VIN, plate, make, model…"}
        filters={[
          {
            param: "status",
            title: "Status",
            options: EQUIPMENT_STATUSES.map((s) => ({ value: s, label: EQUIPMENT_STATUS_LABELS[s] })),
          },
          {
            param: "compliance",
            title: "Inspection / registration",
            options: COMPLIANCE_FILTERS.map((c) => ({
              value: c,
              label: c === "due_soon" ? `${COMPLIANCE_FILTER_LABELS[c]} (≤ ${alertDays}d)` : COMPLIANCE_FILTER_LABELS[c],
            })),
          },
        ]}
        actions={addButton}
      />
      <DataTable
        columns={columns}
        data={rows}
        getRowId={(r) => r.id}
        total={total}
        page={page}
        pageSize={pageSize}
        sort={sort}
        isFiltered={isFiltered}
        clearFiltersHref={kind === "trailer" ? "?tab=trailers" : "?"}
        getRowHref={detailHref}
        rowActions={
          canWrite
            ? (row) => (
                <>
                  <DropdownMenuItem asChild>
                    <Link href={detailHref(row)}>
                      <Eye aria-hidden />
                      View details
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() => {
                      setEditing(row);
                      setEditOpen(true);
                    }}
                  >
                    <Pencil aria-hidden />
                    Edit
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setStatusFor(row)}>
                    <RefreshCcw aria-hidden />
                    Change status
                  </DropdownMenuItem>
                </>
              )
            : undefined
        }
        emptyState={
          <EmptyState
            icon={Icon}
            title={kind === "truck" ? "No trucks yet" : "No trailers yet"}
            description={
              canWrite
                ? `Add your first ${noun} to track its status, compliance dates and drivers.`
                : `Admins and dispatchers add ${noun}s here.`
            }
            action={addButton}
          />
        }
      />

      {canWrite ? (
        <>
          <EquipmentFormDialog kind={kind} open={creating} onOpenChange={setCreating} />
          <EquipmentFormDialog
            kind={kind}
            equipment={editing ?? undefined}
            open={editOpen && editing !== null}
            onOpenChange={setEditOpen}
          />
          <StatusChangeDialog
            kind={kind}
            equipment={
              statusFor
                ? {
                    id: statusFor.id,
                    unitNumber: statusFor.unitNumber,
                    status: statusFor.status,
                    hasActiveAssignment: statusFor.currentDrivers.length > 0,
                  }
                : null
            }
            onOpenChange={(open) => {
              if (!open) setStatusFor(null);
            }}
          />
        </>
      ) : null}
    </div>
  );
}
