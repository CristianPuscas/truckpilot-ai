import { ArrowLeft, CircleDollarSign, Gauge, MapPin, Milestone, Route } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { DocumentsTable } from "@/components/documents/documents-table";
import { rolesForRoute } from "@/components/layout/nav-config";
import { FeasibilityPanel } from "@/components/loads/feasibility-panel";
import { LoadAssignmentCard } from "@/components/loads/load-assignment-card";
import { LoadDetailActions } from "@/components/loads/load-detail-actions";
import { cityState, formatLoadMiles, formatRate, formatRpm, formatStopTime } from "@/components/loads/load-format";
import { LoadAssignmentHistory, LoadHistoryTimeline } from "@/components/loads/load-history";
import { LoadNotes } from "@/components/loads/load-notes";
import { LoadStatusPanel } from "@/components/loads/load-status-panel";
import type { LoadRow } from "@/components/loads/types";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDuration, formatInTz, formatNumber } from "@/domain/format";
import { estimateDriveMinutes } from "@/domain/loads/feasibility";
import type { LoadStatus } from "@/domain/loads/status";
import { can } from "@/lib/auth/permissions";
import { requireRole } from "@/lib/auth/session";
import { TRAILER_TYPE_LABELS, type TrailerType } from "@/lib/validation/fleet";
import { loadToFormInput } from "@/lib/validation/loads";
import {
  getLoad,
  getLoadAssignOptions,
  getLoadFeasibility,
  listLoadAssignments,
  listLoadHistory,
  listLoadNotes,
} from "@/server/queries/loads";
import { getCompanySettings } from "@/server/queries/settings";

export const metadata: Metadata = { title: "Load" };

/** Feasibility matters until the freight is picked up. */
const FEASIBILITY_STATUSES: readonly LoadStatus[] = ["assigned", "dispatched"];

function Item({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm text-foreground">{children ?? <span className="text-muted-foreground">—</span>}</dd>
    </div>
  );
}

function Metric({ icon: Icon, label, value, hint, testId }: { icon: typeof Gauge; label: string; value: ReactNode; hint?: ReactNode; testId?: string }) {
  return (
    <div className="rounded-lg border bg-card px-4 py-3 shadow-xs" data-testid={testId}>
      <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Icon className="size-3.5" aria-hidden />
        {label}
      </div>
      <div className="mt-1 text-xl font-semibold tabular-nums">{value}</div>
      {hint ? <div className="text-xs text-muted-foreground">{hint}</div> : null}
    </div>
  );
}

function Stop({ kind, load }: { kind: "pickup" | "delivery"; load: LoadRow }) {
  const p = kind === "pickup";
  const facility = p ? load.pickupFacility : load.deliveryFacility;
  const address = p ? load.pickupAddress : load.deliveryAddress;
  const city = p ? load.pickupCity : load.deliveryCity;
  const state = p ? load.pickupState : load.deliveryState;
  const zip = p ? load.pickupPostalCode : load.deliveryPostalCode;
  const at = p ? load.pickupAt : load.deliveryAt;
  const tz = p ? load.pickupTimezone : load.deliveryTimezone;
  const actual = p ? load.actualPickupAt : load.actualDeliveryAt;
  return (
    <div className="space-y-1" data-testid={`load-stop-${kind}`}>
      <div className="flex items-center gap-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        <MapPin className="size-3.5" aria-hidden />
        {p ? "Pickup" : "Delivery"}
      </div>
      <div className="font-medium">{facility ?? cityState(city, state)}</div>
      <div className="text-sm text-muted-foreground">
        {address}, {city}, {state}
        {zip ? ` ${zip}` : ""}
      </div>
      <div className="text-sm">
        Appointment <span className="font-medium">{formatStopTime(at, tz, "datetime")}</span>
      </div>
      {actual ? (
        <div className="text-xs text-muted-foreground">
          Actual {p ? "pickup" : "delivery"}: {formatStopTime(actual, tz, "datetime")}
        </div>
      ) : null}
      <div className="text-[11px] text-muted-foreground">{tz.replaceAll("_", " ")}</div>
    </div>
  );
}

export default async function LoadPage({ params }: PageProps<"/loads/[loadId]">) {
  const staff = await requireRole(rolesForRoute("/loads"));
  const { loadId } = await params;
  const load = await getLoad(loadId);
  if (!load) notFound();

  const canWrite = can(staff.role, "loads.write");
  const permissions = { canWrite, canReopen: can(staff.role, "loads.reopen") };
  const showFeasibility = Boolean(load.driverId) && FEASIBILITY_STATUSES.includes(load.status);

  const [settings, history, assignments, notes, options, feasibility] = await Promise.all([
    getCompanySettings(),
    listLoadHistory(load.id),
    listLoadAssignments(load.id),
    listLoadNotes(load.id),
    canWrite ? getLoadAssignOptions() : Promise.resolve(null),
    showFeasibility && load.driverId ? getLoadFeasibility(load, load.driverId) : Promise.resolve(null),
  ]);
  const tz = settings?.homeTerminalTimezone ?? "America/Chicago";
  const speed = settings?.planningAvgSpeedMph ?? 50;

  // Latest time each status was entered (for the stepper captions).
  const reachedAt: Partial<Record<LoadStatus, string>> = {};
  for (const h of [...history].reverse()) reachedAt[h.toStatus] = formatInTz(h.changedAt, tz, "short");

  const rpm = formatRpm(load.ratePerMile);
  const totalMiles = load.miles !== null ? load.miles + (load.deadheadMiles ?? 0) : null;
  const allInRpm = totalMiles && load.deadheadMiles ? formatRpm(load.rateCents / 100 / totalMiles) : null;
  const estDrive = load.miles !== null ? estimateDriveMinutes(load.miles, speed) : null;

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href="/loads" className="inline-flex items-center gap-1 hover:text-foreground">
            <ArrowLeft className="size-3" aria-hidden />
            Dispatch / Loads
          </Link>
        }
        title={
          <span className="inline-flex flex-wrap items-center gap-3">
            <span className="font-mono">Load {load.loadNumber}</span>
            <StatusBadge domain="load" value={load.status} className="text-sm" />
          </span>
        }
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <Route className="size-4" aria-hidden />
            <span>
              {cityState(load.pickupCity, load.pickupState)} → {cityState(load.deliveryCity, load.deliveryState)}
            </span>
            <span>· {load.brokerName}</span>
            {rpm ? (
              <Badge variant="secondary" className="font-mono" data-testid="load-header-rpm">
                {rpm}
              </Badge>
            ) : null}
            {load.isOverdue ? <Badge variant="destructive">Past delivery time</Badge> : null}
          </span>
        }
        actions={
          canWrite && load.status !== "cancelled" ? (
            <LoadDetailActions
              load={{ id: load.id, loadNumber: load.loadNumber, values: loadToFormInput(load) }}
              homeTimezone={tz}
              planningSpeedMph={speed}
            />
          ) : !canWrite ? (
            <Badge variant="outline">Read-only</Badge>
          ) : undefined
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Metric icon={CircleDollarSign} label="Rate" value={formatRate(load.rateCents)} hint={load.brokerReference ? `Ref ${load.brokerReference}` : undefined} />
        <Metric icon={Milestone} label="Loaded miles" value={formatLoadMiles(load.miles) ?? "—"} hint={load.deadheadMiles !== null ? `+ ${formatLoadMiles(load.deadheadMiles)} deadhead` : undefined} />
        <Metric
          icon={Gauge}
          label="Revenue per mile"
          value={rpm ?? "—"}
          hint={allInRpm ? `${allInRpm} incl. deadhead` : load.miles === null ? "Add miles to compute" : "Loaded miles"}
          testId="load-rpm"
        />
        <Metric
          icon={Route}
          label="Est. driving"
          value={estDrive !== null ? formatDuration(estDrive) : "—"}
          hint={`At the ${speed} mph planning speed · estimate`}
        />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <div className="flex min-w-0 flex-col gap-4 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Status</CardTitle>
              <CardDescription>Available → Assigned → Dispatched → Picked up → In transit → Delivered.</CardDescription>
            </CardHeader>
            <CardContent>
              <LoadStatusPanel
                loadId={load.id}
                loadNumber={load.loadNumber}
                status={load.status}
                hasAssignment={Boolean(load.assignmentId)}
                reachedAt={reachedAt}
                cancelledReason={load.cancelledReason}
                permissions={permissions}
              />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Stops</CardTitle>
              <CardDescription>Appointments in each stop&apos;s local time.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-6 sm:grid-cols-2">
              <Stop kind="pickup" load={load} />
              <Stop kind="delivery" load={load} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>History</CardTitle>
              <CardDescription>Every status change with who made it and when (times in {tz}).</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <LoadHistoryTimeline entries={history} timeZone={tz} />
              <div>
                <h3 className="mb-1 text-sm font-medium">Assignments</h3>
                <LoadAssignmentHistory entries={assignments} timeZone={tz} />
              </div>
            </CardContent>
          </Card>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Assignment</CardTitle>
              <CardDescription>Driver, co-driver and equipment on this load.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <LoadAssignmentCard
                load={load}
                options={options}
                permissions={permissions}
                assignedAtLabel={load.assignedAt ? formatInTz(load.assignedAt, tz, "datetime") : null}
              />
              {feasibility ? <FeasibilityPanel feasibility={feasibility} miles={load.miles} /> : null}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Details</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
                <Item label="Broker">{load.brokerName}</Item>
                <Item label="Broker MC">{load.brokerMc}</Item>
                <Item label="Reference #">{load.brokerReference}</Item>
                <Item label="Equipment">
                  {load.equipmentType ? TRAILER_TYPE_LABELS[load.equipmentType as TrailerType] ?? load.equipmentType : null}
                </Item>
                <Item label="Commodity">{load.commodity}</Item>
                <Item label="Weight">{load.weightLbs !== null ? `${formatNumber(load.weightLbs)} lbs` : null}</Item>
                <Item label="Special instructions" className="col-span-2">
                  {load.specialInstructions ? <span className="whitespace-pre-wrap">{load.specialInstructions}</span> : null}
                </Item>
                <Item label="Created" className="col-span-2">
                  {formatInTz(load.createdAt, tz, "datetime")}
                </Item>
              </dl>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Notes</CardTitle>
              <CardDescription>Internal dispatch notes. They can&apos;t be edited or deleted.</CardDescription>
            </CardHeader>
            <CardContent>
              <LoadNotes loadId={load.id} notes={notes} canWrite={canWrite} timeZone={tz} />
            </CardContent>
          </Card>
        </div>

        <Card className="lg:col-span-3">
          <CardContent>
            <DocumentsTable
              loadId={load.id}
              canUpload={can(staff.role, "documents.upload")}
              canReview={can(staff.role, "documents.review")}
              canDelete={can(staff.role, "documents.delete")}
              defaultUploadType="bol"
              title="Documents"
            />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
