"use client";

import { Container, Link2, Truck, UserMinus, UserRound, Users } from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { ASSIGNABLE_STATUSES, UNASSIGNABLE_STATUSES, type LoadStatus } from "@/domain/loads/status";
import { unassignLoad } from "@/server/actions/loads";

import { AssignLoadDialog } from "./assign-load-dialog";
import type { LoadAssignOptions, LoadPermissions, LoadRow } from "./types";

function Line({ icon: Icon, label, children }: { icon: typeof Truck; label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2.5">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="text-sm">{children}</div>
      </div>
    </div>
  );
}

/** Current driver / co-driver / truck / trailer with assign, reassign and unassign. */
export function LoadAssignmentCard({
  load,
  options,
  permissions,
  assignedAtLabel,
}: {
  load: Pick<
    LoadRow,
    | "id"
    | "loadNumber"
    | "status"
    | "miles"
    | "driverId"
    | "driverName"
    | "driverCode"
    | "coDriverId"
    | "coDriverName"
    | "truckId"
    | "truckUnit"
    | "trailerId"
    | "trailerUnit"
  >;
  options: LoadAssignOptions | null;
  permissions: LoadPermissions;
  assignedAtLabel: string | null;
}) {
  const status: LoadStatus = load.status;
  const canAssign = permissions.canWrite && options !== null && ASSIGNABLE_STATUSES.includes(status);
  const canUnassign = permissions.canWrite && load.driverId !== null && UNASSIGNABLE_STATUSES.includes(status);

  return (
    <div className="space-y-4" data-testid="load-assignment">
      {load.driverId ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Line icon={UserRound} label="Driver">
            <Link href={`/drivers/${load.driverId}`} className="font-medium hover:underline" data-testid="load-driver-link">
              {load.driverName}
            </Link>{" "}
            <span className="font-mono text-xs text-muted-foreground">{load.driverCode}</span>
          </Line>
          <Line icon={Users} label="Co-driver">
            {load.coDriverId ? (
              <Link href={`/drivers/${load.coDriverId}`} className="hover:underline">
                {load.coDriverName}
              </Link>
            ) : (
              <span className="text-muted-foreground">None</span>
            )}
          </Line>
          <Line icon={Truck} label="Truck">
            {load.truckId ? (
              <Link href={`/trucks/${load.truckId}`} className="font-mono hover:underline" data-testid="load-truck">
                {load.truckUnit}
              </Link>
            ) : (
              <span className="text-muted-foreground">None</span>
            )}
          </Line>
          <Line icon={Container} label="Trailer">
            {load.trailerId ? (
              <Link href={`/trucks/trailers/${load.trailerId}`} className="font-mono hover:underline" data-testid="load-trailer">
                {load.trailerUnit}
              </Link>
            ) : (
              <span className="text-muted-foreground">None</span>
            )}
          </Line>
          {assignedAtLabel ? <p className="text-xs text-muted-foreground sm:col-span-2">Assigned {assignedAtLabel}</p> : null}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {status === "cancelled" ? "Cancelled loads have no driver." : "No driver assigned yet."}
        </p>
      )}

      {permissions.canWrite && (canAssign || canUnassign) ? (
        <div className="flex flex-wrap gap-2">
          {canAssign && options ? (
            <AssignLoadDialog
              loadId={load.id}
              loadNumber={load.loadNumber}
              miles={load.miles}
              current={{
                driverId: load.driverId,
                truckId: load.truckId,
                trailerId: load.trailerId,
                coDriverId: load.coDriverId,
              }}
              options={options}
              trigger={
                <Button size="sm" variant={load.driverId ? "outline" : "default"}>
                  <Link2 aria-hidden />
                  {load.driverId ? "Reassign" : "Assign driver"}
                </Button>
              }
            />
          ) : null}
          {canUnassign ? (
            <ConfirmDialog
              trigger={
                <Button size="sm" variant="ghost">
                  <UserMinus aria-hidden />
                  Unassign
                </Button>
              }
              title={`Unassign ${load.driverName} from ${load.loadNumber}?`}
              description={
                status === "dispatched"
                  ? "The dispatch is withdrawn and the load returns to Available. Both steps are recorded in the history."
                  : "The load returns to Available. The assignment stays in the history."
              }
              confirmLabel="Unassign"
              onConfirm={async () => {
                const r = await unassignLoad({ loadId: load.id, note: "" });
                if (!r.ok) {
                  toast.error(r.error.message);
                  return false;
                }
                toast.success(`${load.loadNumber} is available again`);
              }}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
