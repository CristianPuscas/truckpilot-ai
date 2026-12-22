"use client";

import { Ban, Check, Loader2, RotateCcw, Undo2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import {
  CANCELLABLE_STATUSES,
  LOAD_STATUS_LABELS,
  LOAD_STATUS_PATH,
  type LoadStatus,
} from "@/domain/loads/status";
import { cn } from "@/lib/utils";
import { cancelLoad, updateLoadStatus } from "@/server/actions/loads";

import type { LoadPermissions } from "./types";

/** Forward actions offered from each status (the stepper's buttons). */
const FORWARD: Partial<Record<LoadStatus, Array<{ to: LoadStatus; label: string }>>> = {
  assigned: [{ to: "dispatched", label: "Dispatch" }],
  dispatched: [{ to: "picked_up", label: "Mark picked up" }],
  picked_up: [
    { to: "in_transit", label: "Mark in transit" },
    { to: "delivered", label: "Mark delivered" },
  ],
  in_transit: [{ to: "delivered", label: "Mark delivered" }],
};

/**
 * Status stepper (Available → … → Delivered) with the allowed next steps.
 * Every button goes through updateLoadStatus / cancelLoad (validated by
 * src/domain/loads/status.ts and the DB trigger); read-only roles see the
 * stepper only.
 */
export function LoadStatusPanel({
  loadId,
  loadNumber,
  status,
  hasAssignment,
  reachedAt,
  cancelledReason,
  permissions,
}: {
  loadId: string;
  loadNumber: string;
  status: LoadStatus;
  hasAssignment: boolean;
  /** Latest time each status was entered (formatted), for the stepper captions. */
  reachedAt: Partial<Record<LoadStatus, string>>;
  cancelledReason: string | null;
  permissions: LoadPermissions;
}) {
  const [pending, startTransition] = useTransition();
  const [busyTo, setBusyTo] = useState<LoadStatus | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);

  const currentIndex = (LOAD_STATUS_PATH as readonly LoadStatus[]).indexOf(status);
  const cancelled = status === "cancelled";

  function move(to: LoadStatus, note?: string) {
    setBusyTo(to);
    startTransition(async () => {
      const r = await updateLoadStatus({ loadId, status: to, note: note ?? "" });
      setBusyTo(null);
      if (!r.ok) {
        toast.error(r.error.message);
        return;
      }
      toast.success(`${loadNumber} is now ${LOAD_STATUS_LABELS[to].toLowerCase()}`);
    });
  }

  async function confirmCancel(): Promise<boolean> {
    const r = await cancelLoad({ loadId, reason });
    if (!r.ok) {
      if (r.error.fieldErrors?.reason?.[0]) setReasonError(r.error.fieldErrors.reason[0]);
      else toast.error(r.error.message);
      return false;
    }
    toast.success(`${loadNumber} was cancelled`);
    setReason("");
    setReasonError(null);
    return true;
  }

  const forward = FORWARD[status] ?? [];

  return (
    <div className="space-y-4" data-testid="load-status-panel">
      <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" aria-label="Load status progress">
        {LOAD_STATUS_PATH.map((s, i) => {
          const done = !cancelled && i < currentIndex;
          const current = !cancelled && i === currentIndex;
          return (
            <li
              key={s}
              aria-current={current ? "step" : undefined}
              className={cn(
                "flex min-w-0 items-start gap-2 rounded-md border px-2.5 py-2",
                current && "border-primary bg-primary/5",
                done && "border-emerald-200 bg-emerald-50/60 dark:border-emerald-900 dark:bg-emerald-950/30",
                cancelled && "opacity-60",
              )}
            >
              <span
                className={cn(
                  "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold",
                  done && "border-emerald-600 bg-emerald-600 text-white",
                  current && "border-primary bg-primary text-primary-foreground",
                )}
                aria-hidden
              >
                {done ? <Check className="size-3" /> : i + 1}
              </span>
              <span className="min-w-0">
                <span className={cn("block text-xs font-medium", !done && !current && "text-muted-foreground")}>
                  {LOAD_STATUS_LABELS[s]}
                </span>
                {reachedAt[s] && (done || current) ? (
                  <span className="block text-[11px] leading-tight text-muted-foreground">{reachedAt[s]}</span>
                ) : null}
              </span>
            </li>
          );
        })}
      </ol>

      {cancelled ? (
        <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300" data-testid="load-cancelled-reason">
          <span className="font-medium">Cancelled{reachedAt.cancelled ? ` ${reachedAt.cancelled}` : ""}.</span>{" "}
          Reason: {cancelledReason ?? "—"}
        </div>
      ) : null}

      {permissions.canWrite ? (
        <div className="flex flex-wrap items-center gap-2">
          {status === "available" ? (
            <p className="text-sm text-muted-foreground">Assign a driver to dispatch this load.</p>
          ) : null}
          {forward.map((f, i) => (
            <Button
              key={f.to}
              size="sm"
              variant={i === 0 ? "default" : "outline"}
              disabled={pending || !hasAssignment}
              onClick={() => move(f.to)}
            >
              {pending && busyTo === f.to ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {f.label}
            </Button>
          ))}
          {status === "dispatched" ? (
            <ConfirmDialog
              trigger={
                <Button size="sm" variant="outline" disabled={pending}>
                  <Undo2 aria-hidden />
                  Withdraw dispatch
                </Button>
              }
              title={`Withdraw dispatch for ${loadNumber}?`}
              description="The load goes back to Assigned with the same driver. The change is recorded in the history."
              confirmLabel="Withdraw dispatch"
              onConfirm={async () => {
                const r = await updateLoadStatus({ loadId, status: "assigned", note: "Dispatch withdrawn" });
                if (!r.ok) {
                  toast.error(r.error.message);
                  return false;
                }
                toast.success(`${loadNumber} is back to assigned`);
              }}
            />
          ) : null}
          {CANCELLABLE_STATUSES.includes(status) ? (
            <ConfirmDialog
              open={cancelOpen}
              onOpenChange={(o) => {
                setCancelOpen(o);
                if (!o) setReasonError(null);
              }}
              trigger={
                <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" disabled={pending}>
                  <Ban aria-hidden />
                  Cancel load
                </Button>
              }
              title={`Cancel ${loadNumber}?`}
              description="Cancelling releases the driver and equipment. Only an admin can reopen a cancelled load."
              confirmLabel="Cancel load"
              cancelLabel="Keep load"
              destructive
              onConfirm={confirmCancel}
            >
              <Field data-invalid={Boolean(reasonError)}>
                <FieldLabel htmlFor="cancel-load-reason">
                  Reason<span className="text-destructive" aria-hidden>*</span>
                </FieldLabel>
                <Textarea
                  id="cancel-load-reason"
                  rows={3}
                  maxLength={500}
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    if (reasonError) setReasonError(null);
                  }}
                  aria-invalid={Boolean(reasonError)}
                  aria-required
                />
                {reasonError ? (
                  <FieldError>{reasonError}</FieldError>
                ) : (
                  <FieldDescription>Required. Shown on the load and in its history.</FieldDescription>
                )}
              </Field>
            </ConfirmDialog>
          ) : null}
          {cancelled && permissions.canReopen ? (
            <ConfirmDialog
              trigger={
                <Button size="sm" variant="outline" disabled={pending}>
                  <RotateCcw aria-hidden />
                  Reopen load
                </Button>
              }
              title={`Reopen ${loadNumber}?`}
              description="The load becomes Available again and can be assigned. The cancellation stays in the history."
              confirmLabel="Reopen"
              onConfirm={async () => {
                const r = await updateLoadStatus({ loadId, status: "available", note: "Reopened" });
                if (!r.ok) {
                  toast.error(r.error.message);
                  return false;
                }
                toast.success(`${loadNumber} was reopened`);
              }}
            />
          ) : null}
          {status === "delivered" ? <p className="text-sm text-muted-foreground">Delivered is the final status.</p> : null}
          {cancelled && !permissions.canReopen ? (
            <p className="text-sm text-muted-foreground">Only an admin can reopen a cancelled load.</p>
          ) : null}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Read-only: status changes are made by Admin and Dispatch.</p>
      )}
    </div>
  );
}
