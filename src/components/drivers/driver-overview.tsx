import { Activity, IdCard, Link2, UserRound } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { StatusBadge } from "@/components/shared/status-badge";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCalendarDate, formatInTz, formatRelative } from "@/domain/format";
import { CDL_JURISDICTIONS } from "@/lib/validation/drivers";
import type { DriverRow } from "./types";

import { AssignEquipmentDialog, type CoDriverChoice, type EquipmentChoice } from "./assign-equipment-dialog";
import { EndAssignmentButton } from "./end-assignment-button";
import { ExpiryDate } from "./expiry-badge";
import type { ComplianceThresholds } from "./types";

function Item({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm text-foreground">{children}</dd>
    </div>
  );
}

const Muted = ({ children = "Not on file" }: { children?: ReactNode }) => (
  <span className="text-muted-foreground">{children}</span>
);

function stateName(code: string | null): string | null {
  if (!code) return null;
  return (CDL_JURISDICTIONS as Record<string, string>)[code] ?? code;
}

export type AssignmentControls = {
  canAssign: boolean;
  trucks: EquipmentChoice[];
  trailers: EquipmentChoice[];
  coDrivers: CoDriverChoice[];
};

export function assignmentSummary(d: Pick<DriverRow, "truckUnit" | "trailerUnit" | "coDriverName" | "assignmentRole">): string {
  const parts = [
    d.truckUnit ? `Truck ${d.truckUnit}` : null,
    d.trailerUnit ? `Trailer ${d.trailerUnit}` : null,
    d.coDriverName ? (d.assignmentRole === "co_driver" ? `co-driver for ${d.coDriverName}` : `with ${d.coDriverName}`) : null,
  ].filter(Boolean);
  return parts.join(" · ") || "Assignment";
}

/** Current truck / trailer / co-driver with assign + end controls (admin, dispatcher). */
export function CurrentAssignmentCard({
  driver,
  controls,
  timeZone,
}: {
  driver: DriverRow;
  controls: AssignmentControls;
  timeZone: string;
}) {
  const hasAssignment = Boolean(driver.assignmentId);
  const isCoDriver = driver.assignmentRole === "co_driver";
  const assignable = driver.employmentStatus === "active";

  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Link2 className="size-4 text-muted-foreground" aria-hidden />
          Current assignment
        </CardTitle>
        <CardDescription>
          {hasAssignment
            ? isCoDriver
              ? `Rides as co-driver with ${driver.coDriverName ?? "another driver"}.`
              : "Truck, trailer and team partner right now."
            : "No truck, trailer or co-driver assigned."}
        </CardDescription>
        {controls.canAssign ? (
          <CardAction className="flex flex-wrap gap-2">
            {assignable && !isCoDriver ? (
              <AssignEquipmentDialog
                driverId={driver.id}
                driverName={driver.fullName}
                current={{ truckId: driver.truckId, trailerId: driver.trailerId, coDriverId: driver.coDriverId }}
                trucks={controls.trucks}
                trailers={controls.trailers}
                coDrivers={controls.coDrivers}
              />
            ) : null}
            {hasAssignment && driver.assignmentId ? (
              <EndAssignmentButton assignmentId={driver.assignmentId} summary={assignmentSummary(driver)} />
            ) : null}
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
          <Item label="Truck">
            {driver.truckUnit && driver.truckId ? (
              <Link href={`/trucks/${driver.truckId}`} className="font-mono hover:underline">
                {driver.truckUnit}
              </Link>
            ) : (
              <Muted>None</Muted>
            )}
          </Item>
          <Item label="Trailer">
            {driver.trailerUnit && driver.trailerId ? (
              <Link href={`/trucks/trailers/${driver.trailerId}`} className="font-mono hover:underline">
                {driver.trailerUnit}
              </Link>
            ) : (
              <Muted>None</Muted>
            )}
          </Item>
          <Item label={isCoDriver ? "Primary driver" : "Co-driver"}>
            {driver.coDriverName && driver.coDriverId ? (
              <Link href={`/drivers/${driver.coDriverId}`} className="hover:underline">
                {driver.coDriverName}
              </Link>
            ) : (
              <Muted>None</Muted>
            )}
          </Item>
        </dl>
        {controls.canAssign && !assignable ? (
          <p className="mt-4 text-xs text-muted-foreground">
            Only active drivers can be assigned equipment. Change the employment status to assign.
          </p>
        ) : null}
        {controls.canAssign && isCoDriver ? (
          <p className="mt-4 text-xs text-muted-foreground">
            To give this driver their own truck, end the team assignment first.
          </p>
        ) : null}
        {!controls.canAssign ? (
          <p className="mt-4 text-xs text-muted-foreground">Admins and dispatchers manage assignments.</p>
        ) : null}
        <p className="sr-only">Times in {timeZone}</p>
      </CardContent>
    </Card>
  );
}

export function DriverOverview({
  driver,
  compliance,
  controls,
  timeZone,
  now,
}: {
  driver: DriverRow;
  compliance: ComplianceThresholds;
  controls: AssignmentControls;
  timeZone: string;
  now: string;
}) {
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="gap-4 lg:col-span-2">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <UserRound className="size-4 text-muted-foreground" aria-hidden />
            Profile
          </CardTitle>
          <CardDescription>Contact, employment and dispatch details.</CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
            <Item label="Driver code">
              <span className="font-mono">{driver.driverCode}</span>
            </Item>
            <Item label="Phone">
              {driver.phone ? (
                <a href={`tel:${driver.phone.replace(/[^+0-9]/g, "")}`} className="hover:underline">
                  {driver.phone}
                </a>
              ) : (
                <Muted />
              )}
            </Item>
            <Item label="Email">
              {driver.email ? (
                <a href={`mailto:${driver.email}`} className="break-all hover:underline">
                  {driver.email}
                </a>
              ) : (
                <Muted />
              )}
            </Item>
            <Item label="Employment">
              <StatusBadge domain="employment" value={driver.employmentStatus} />
            </Item>
            <Item label="Hire date">{driver.hireDate ? formatCalendarDate(driver.hireDate) : <Muted />}</Item>
            <Item label="Termination date">
              {driver.terminationDate ? formatCalendarDate(driver.terminationDate) : <Muted>—</Muted>}
            </Item>
            <Item label="Dispatcher">{driver.dispatcherName ?? <Muted>Unassigned</Muted>}</Item>
            <Item label="Home state">{stateName(driver.homeState) ?? <Muted />}</Item>
            <Item label="Home-terminal time zone">
              <span className="font-mono text-xs">{driver.timezone}</span>
            </Item>
            <Item label="Notes" className="col-span-2 sm:col-span-3">
              {driver.notes ? <p className="whitespace-pre-wrap">{driver.notes}</p> : <Muted>No notes</Muted>}
            </Item>
          </dl>
        </CardContent>
      </Card>

      <Card className="gap-4">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <IdCard className="size-4 text-muted-foreground" aria-hidden />
            Compliance
          </CardTitle>
          <CardDescription>
            Flagged {compliance.cdlAlertDays} days before CDL expiry and {compliance.docAlertDays} days before medical
            card expiry (company settings).
          </CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4">
            <Item label="CDL number">
              <span className="font-mono">{driver.cdlNumber}</span>
            </Item>
            <Item label="Issuing state / class">
              {driver.cdlState}
              {driver.cdlClass ? ` · Class ${driver.cdlClass}` : ""}
            </Item>
            <Item label="CDL expiration" className="col-span-2">
              <ExpiryDate
                date={driver.cdlExpiresOn}
                today={compliance.today}
                thresholdDays={compliance.cdlAlertDays}
                layout="inline"
              />
            </Item>
            <Item label="Medical card expiration" className="col-span-2">
              <ExpiryDate
                date={driver.medicalCardExpiresOn}
                today={compliance.today}
                thresholdDays={compliance.docAlertDays}
                layout="inline"
              />
            </Item>
          </dl>
        </CardContent>
      </Card>

      <div className="lg:col-span-2">
        <CurrentAssignmentCard driver={driver} controls={controls} timeZone={timeZone} />
      </div>

      <Card className="gap-4">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Activity className="size-4 text-muted-foreground" aria-hidden />
            Right now
          </CardTitle>
          <CardDescription>From the latest duty status event and active loads.</CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4">
            <Item label="Duty status">
              <StatusBadge domain="activity" value={driver.activityState} />
            </Item>
            <Item label="Since">
              {driver.statusSince ? (
                <span title={formatInTz(driver.statusSince, timeZone, "datetime")}>
                  {formatRelative(driver.statusSince, now)}
                </span>
              ) : (
                <Muted>No duty events</Muted>
              )}
            </Item>
            <Item label="Availability">
              <StatusBadge domain="availability" value={driver.availability} />
            </Item>
            <Item label="Active load">
              {driver.activeLoadId && driver.activeLoadNumber ? (
                <Link href={`/loads/${driver.activeLoadId}`} className="font-mono hover:underline">
                  {driver.activeLoadNumber}
                </Link>
              ) : (
                <Muted>None</Muted>
              )}
            </Item>
          </dl>
        </CardContent>
      </Card>
    </div>
  );
}
