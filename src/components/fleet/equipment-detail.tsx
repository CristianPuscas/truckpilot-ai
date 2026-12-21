import { ArrowLeft, CalendarClock, History, Link2, ShieldCheck, UserRound } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatInTz } from "@/domain/format/datetime";
import { formatNumber } from "@/domain/format/number";
import {
  EQUIPMENT_STATUS_LABELS,
  TRAILER_TYPE_LABELS,
  type AuditEntry,
  type EquipmentDetail,
  type EquipmentRow,
  type EquipmentStatus,
  type FleetContext,
} from "@/lib/validation/fleet";

import { ComplianceDateCell } from "./compliance-badge";
import { EquipmentDetailActions } from "./equipment-detail-actions";
import { EquipmentStatusWithReason } from "./equipment-status";
import { toComplianceDate, toStatusChange } from "./view-model";

type Props = {
  detail: EquipmentDetail<EquipmentRow>;
  ctx: FleetContext;
  canWrite: boolean;
  canDelete: boolean;
};

const FIELD_LABELS: Record<string, string> = {
  unit_number: "Unit number",
  vin: "VIN",
  make: "Make",
  model: "Model",
  model_year: "Model year",
  license_plate: "Plate",
  plate_state: "Plate state",
  status: "Status",
  odometer_miles: "Odometer",
  eld_device_serial: "ELD serial",
  annual_inspection_due_on: "Inspection due",
  registration_expires_on: "Registration",
  notes: "Notes",
  trailer_type: "Trailer type",
  length_ft: "Length",
};

function Item({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm text-foreground">{children ?? <span className="text-muted-foreground">—</span>}</dd>
    </div>
  );
}

function dash(v: string | number | null | undefined): ReactNode {
  return v === null || v === undefined || v === "" ? <span className="text-muted-foreground">—</span> : v;
}

function statusLabel(v: unknown): string {
  return typeof v === "string" && v in EQUIPMENT_STATUS_LABELS ? EQUIPMENT_STATUS_LABELS[v as EquipmentStatus] : String(v ?? "—");
}

function fmtValue(field: string, v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (field === "status") return statusLabel(v);
  if (field === "trailer_type" && typeof v === "string") return TRAILER_TYPE_LABELS[v as keyof typeof TRAILER_TYPE_LABELS] ?? v;
  const text = String(v);
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
}

function AuditLine({ entry }: { entry: AuditEntry }) {
  if (entry.action.endsWith(".status_changed")) {
    const reason = typeof entry.context.reason === "string" ? entry.context.reason : null;
    return (
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-1.5 text-sm">
          <span className="font-medium">Status changed</span>
          <StatusBadge domain="equipment" value={String(entry.context.from ?? "")} />
          <span aria-hidden>→</span>
          <span className="sr-only">to</span>
          <StatusBadge domain="equipment" value={String(entry.context.to ?? "")} />
        </div>
        {reason ? <p className="text-sm text-muted-foreground">“{reason}”</p> : null}
      </div>
    );
  }
  if (entry.action === "insert") return <span className="text-sm font-medium">Created</span>;
  if (entry.action === "delete" || entry.action.endsWith(".deleted")) return <span className="text-sm font-medium">Deleted</span>;
  if (entry.action === "update") {
    const fields = entry.changedFields.filter((f) => f in FIELD_LABELS);
    if (fields.length === 0) return <span className="text-sm font-medium">Updated</span>;
    return (
      <div className="space-y-0.5">
        <span className="text-sm font-medium">Updated: {fields.map((f) => FIELD_LABELS[f]).join(", ")}</span>
        <ul className="text-xs text-muted-foreground">
          {fields.slice(0, 5).map((f) => (
            <li key={f}>
              {FIELD_LABELS[f]}: {fmtValue(f, entry.oldData?.[f])} → {fmtValue(f, entry.newData?.[f])}
            </li>
          ))}
        </ul>
      </div>
    );
  }
  return <span className="text-sm font-medium">{entry.action}</span>;
}

export function EquipmentDetailView({ detail, ctx, canWrite, canDelete }: Props) {
  const { equipment: e, currentDrivers, assignments, history, audit } = detail;
  const isTruck = e.kind === "truck";
  const noun = isTruck ? "truck" : "trailer";
  const listHref = isTruck ? "/trucks" : "/trucks?tab=trailers";
  const pairedBase = isTruck ? "/trucks/trailers/" : "/trucks/";
  const vehicle = [e.modelYear, e.make, e.model].filter(Boolean).join(" ");
  const hasHistory = history.assignments + history.loads + history.documents > 0;
  const fmt = (ts: string) => formatInTz(ts, ctx.timeZone, "datetime");
  const inspection = toComplianceDate(e.annualInspectionDueOn, ctx);
  const registration = toComplianceDate(e.registrationExpiresOn, ctx);
  const statusChange = toStatusChange(e, ctx.timeZone);

  return (
    <>
      <Link
        href={listHref}
        className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden />
        {isTruck ? "All trucks" : "All trailers"}
      </Link>
      <PageHeader
        eyebrow={isTruck ? "Truck" : `Trailer · ${TRAILER_TYPE_LABELS[e.trailerType]}`}
        title={
          <span className="flex flex-wrap items-center gap-3">
            <span className="font-mono">{e.unitNumber}</span>
            <StatusBadge domain="equipment" value={e.status} />
          </span>
        }
        description={vehicle || `No make or model recorded for this ${noun}.`}
        actions={
          canWrite ? (
            <EquipmentDetailActions
              kind={e.kind}
              equipment={e}
              hasActiveAssignment={currentDrivers.length > 0}
              hasHistory={hasHistory}
              canDelete={canDelete}
            />
          ) : (
            <Badge variant="secondary" className="font-normal">
              Read-only
            </Badge>
          )
        }
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Overview</CardTitle>
            <CardDescription>Identification and vehicle details.</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
              <Item label="Status" className="col-span-2 sm:col-span-3">
                <EquipmentStatusWithReason status={e.status} change={statusChange} layout="full" />
              </Item>
              <Item label="Unit number">
                <span className="font-mono">{e.unitNumber}</span>
              </Item>
              <Item label="VIN" className="col-span-2">
                {e.vin ? <span className="font-mono tracking-tight">{e.vin}</span> : dash(null)}
              </Item>
              <Item label="Make">{dash(e.make)}</Item>
              <Item label="Model">{dash(e.model)}</Item>
              <Item label="Model year">{dash(e.modelYear)}</Item>
              <Item label="License plate">
                {e.licensePlate ? (
                  <>
                    <span className="font-mono">{e.licensePlate}</span>
                    {e.plateState ? <span className="text-muted-foreground"> · {e.plateState}</span> : null}
                  </>
                ) : (
                  dash(null)
                )}
              </Item>
              {e.kind === "truck" ? (
                <>
                  <Item label="Odometer">{e.odometerMiles !== null ? `${formatNumber(e.odometerMiles)} mi` : dash(null)}</Item>
                  <Item label="ELD device serial">
                    {e.eldDeviceSerial ? <span className="font-mono">{e.eldDeviceSerial}</span> : dash(null)}
                  </Item>
                </>
              ) : (
                <>
                  <Item label="Trailer type">{TRAILER_TYPE_LABELS[e.trailerType]}</Item>
                  <Item label="Length">{e.lengthFt !== null ? `${e.lengthFt} ft` : dash(null)}</Item>
                </>
              )}
              <Item label="Added">{fmt(e.createdAt)}</Item>
              <Item label="Last updated">{fmt(e.updatedAt)}</Item>
              <Item label="Notes" className="col-span-2 sm:col-span-3">
                {e.notes ? <p className="whitespace-pre-wrap">{e.notes}</p> : dash(null)}
              </Item>
            </dl>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <CalendarClock className="size-4 text-muted-foreground" aria-hidden />
                Compliance dates
              </CardTitle>
              <CardDescription>
                Expiring = within {ctx.alertDays} days ({ctx.timeZone}).
              </CardDescription>
            </CardHeader>
            <CardContent>
              <dl className="space-y-4">
                <Item label="Annual inspection due">
                  <ComplianceDateCell value={inspection} layout="inline" />
                </Item>
                <Item label="Registration expires">
                  <ComplianceDateCell value={registration} layout="inline" />
                </Item>
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <UserRound className="size-4 text-muted-foreground" aria-hidden />
                Current assignment
              </CardTitle>
            </CardHeader>
            <CardContent>
              {currentDrivers.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Not assigned to a driver. Assign {noun}s from a driver&apos;s page in{" "}
                  <Link href="/drivers" className="font-medium text-foreground underline-offset-4 hover:underline">
                    Drivers
                  </Link>
                  .
                </p>
              ) : (
                <ul className="space-y-3">
                  {currentDrivers.map((d) => (
                    <li key={d.driverId} className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <Link href={`/drivers/${d.driverId}`} className="text-sm font-medium hover:underline">
                          {d.fullName}
                        </Link>
                        <div className="text-xs text-muted-foreground">
                          <span className="font-mono">{d.driverCode}</span>
                          {d.role === "co_driver" ? " · Co-driver" : " · Primary driver"} · since {fmt(d.since)}
                        </div>
                      </div>
                      {d.pairedUnit && d.pairedId ? (
                        <Link
                          href={`${pairedBase}${d.pairedId}`}
                          className="inline-flex shrink-0 items-center gap-1 rounded-md bg-muted px-2 py-0.5 font-mono text-xs hover:bg-secondary"
                          title={isTruck ? "Trailer on this assignment" : "Truck on this assignment"}
                        >
                          <Link2 className="size-3" aria-hidden />
                          {d.pairedUnit}
                        </Link>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle>Assignment history</CardTitle>
            <CardDescription>
              Every driver this {noun} has been assigned to. Assignments are made and ended from the driver&apos;s page.
            </CardDescription>
          </CardHeader>
          <CardContent className="px-0">
            {assignments.length === 0 ? (
              <EmptyState icon={History} title="No assignments yet" description={`This ${noun} has never been assigned to a driver.`} />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-4">Driver</TableHead>
                    <TableHead>Co-driver</TableHead>
                    <TableHead>{isTruck ? "Trailer" : "Truck"}</TableHead>
                    <TableHead>From</TableHead>
                    <TableHead>To</TableHead>
                    <TableHead className="hidden pr-4 xl:table-cell">Notes</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {assignments.map((a) => (
                    <TableRow key={a.id}>
                      <TableCell className="pl-4">
                        <Link href={`/drivers/${a.driverId}`} className="font-medium hover:underline">
                          {a.driverName}
                        </Link>
                        <span className="ml-1.5 font-mono text-xs text-muted-foreground">{a.driverCode}</span>
                      </TableCell>
                      <TableCell>
                        {a.coDriverId && a.coDriverName ? (
                          <Link href={`/drivers/${a.coDriverId}`} className="hover:underline">
                            {a.coDriverName}
                          </Link>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {a.pairedId && a.pairedUnit ? (
                          <Link href={`${pairedBase}${a.pairedId}`} className="font-mono text-xs hover:underline">
                            {a.pairedUnit}
                          </Link>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-sm whitespace-nowrap tabular-nums">{fmt(a.effectiveFrom)}</TableCell>
                      <TableCell className="text-sm whitespace-nowrap tabular-nums">
                        {a.effectiveTo ? (
                          fmt(a.effectiveTo)
                        ) : (
                          <Badge variant="secondary" className="bg-green-50 text-green-700">
                            Current
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="hidden max-w-[18rem] truncate pr-4 text-sm text-muted-foreground xl:table-cell" title={a.notes ?? undefined}>
                        {a.notes ?? "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        {audit ? (
          <Card className="lg:col-span-3">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="size-4 text-muted-foreground" aria-hidden />
                Audit history
              </CardTitle>
              <CardDescription>
                Every change to this {noun}, newest first. Visible to admins and Safety. Times in {ctx.timeZone}.
              </CardDescription>
            </CardHeader>
            <CardContent className="px-0">
              {audit.length === 0 ? (
                <EmptyState icon={History} title="No audit entries" />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="w-48 pl-4">When</TableHead>
                      <TableHead className="w-48">Who</TableHead>
                      <TableHead className="pr-4">Change</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {audit.map((entry) => (
                      <TableRow key={entry.id} className="align-top">
                        <TableCell className="pl-4 text-sm whitespace-nowrap tabular-nums">{fmt(entry.occurredAt)}</TableCell>
                        <TableCell className="text-sm">
                          {entry.actorName ?? <span className="text-muted-foreground">System</span>}
                          {entry.actorRole ? (
                            <span className="ml-1.5">
                              <StatusBadge domain="role" value={entry.actorRole} dot={false} />
                            </span>
                          ) : null}
                        </TableCell>
                        <TableCell className="pr-4 whitespace-normal">
                          <AuditLine entry={entry} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        ) : null}
      </div>
    </>
  );
}
