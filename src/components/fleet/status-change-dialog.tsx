"use client";

import { AlertTriangle, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { StatusBadge } from "@/components/shared/status-badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  changeEquipmentStatusSchema,
  EQUIPMENT_STATUS_DESCRIPTIONS,
  EQUIPMENT_STATUS_LABELS,
  EQUIPMENT_STATUSES,
  type EquipmentKind,
  type EquipmentStatus,
} from "@/lib/validation/fleet";
import { changeTrailerStatus, changeTruckStatus } from "@/server/actions/fleet";

type Props = {
  kind: EquipmentKind;
  equipment: { id: string; unitNumber: string; status: EquipmentStatus; hasActiveAssignment: boolean } | null;
  /** Preselect a target status (e.g. "retired" from the Retire action). */
  initialStatus?: EquipmentStatus;
  onOpenChange: (open: boolean) => void;
};

export function StatusChangeDialog({ kind, equipment, initialStatus, onOpenChange }: Props) {
  const [pending, setPending] = useState(false);
  return (
    <Dialog
      open={equipment !== null}
      onOpenChange={(next) => {
        if (pending) return;
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        {equipment ? (
          // Content unmounts when the dialog closes, so form state starts fresh on every open.
          <StatusChangeForm
            kind={kind}
            equipment={equipment}
            initialStatus={initialStatus}
            onDone={() => onOpenChange(false)}
            pending={pending}
            setPending={setPending}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function StatusChangeForm({
  kind,
  equipment,
  initialStatus,
  onDone,
  pending,
  setPending,
}: {
  kind: EquipmentKind;
  equipment: NonNullable<Props["equipment"]>;
  initialStatus?: EquipmentStatus;
  onDone: () => void;
  pending: boolean;
  setPending: (v: boolean) => void;
}) {
  const router = useRouter();
  const [status, setStatus] = useState<EquipmentStatus | "">(
    initialStatus && initialStatus !== equipment.status ? initialStatus : "",
  );
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<{ status?: string; reason?: string }>({});

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = changeEquipmentStatusSchema.safeParse({ id: equipment.id, status, reason });
    if (!parsed.success) {
      const next: typeof errors = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (key === "status" && !next.status) next.status = "Choose the new status";
        if (key === "reason" && !next.reason) next.reason = issue.message;
      }
      setErrors(next);
      return;
    }
    if (parsed.data.status === equipment.status) {
      setErrors({ status: "Choose a different status" });
      return;
    }
    setPending(true);
    const action = kind === "truck" ? changeTruckStatus : changeTrailerStatus;
    const result = await action(parsed.data);
    setPending(false);
    if (!result.ok) {
      if (result.error.fieldErrors?.status) setErrors({ status: result.error.fieldErrors.status[0] });
      toast.error(result.error.message);
      return;
    }
    toast.success(`${equipment.unitNumber} is now ${EQUIPMENT_STATUS_LABELS[result.data.status].toLowerCase()}`);
    onDone();
    router.refresh();
  }

  const retireBlocked = status === "retired" && equipment.hasActiveAssignment;

  return (
    <>
      <DialogHeader>
        <DialogTitle>Change status · {equipment.unitNumber}</DialogTitle>
        <DialogDescription className="flex flex-wrap items-center gap-1.5">
          Currently <StatusBadge domain="equipment" value={equipment.status} />. The reason is saved to the audit log.
        </DialogDescription>
      </DialogHeader>
      <form onSubmit={submit} noValidate className="space-y-4">
        <Field data-invalid={Boolean(errors.status)}>
          <FieldLabel htmlFor="equipment-status">New status</FieldLabel>
          <Select
            value={status}
            onValueChange={(v) => {
              setStatus(v as EquipmentStatus);
              setErrors((e) => ({ ...e, status: undefined }));
            }}
          >
            <SelectTrigger id="equipment-status" className="w-full" aria-invalid={Boolean(errors.status)}>
              <SelectValue placeholder="Choose a status" />
            </SelectTrigger>
            <SelectContent>
              {EQUIPMENT_STATUSES.map((s) => (
                <SelectItem key={s} value={s} disabled={s === equipment.status}>
                  {EQUIPMENT_STATUS_LABELS[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {status ? <FieldDescription>{EQUIPMENT_STATUS_DESCRIPTIONS[status]}</FieldDescription> : null}
          {errors.status ? <FieldError>{errors.status}</FieldError> : null}
        </Field>
        {retireBlocked ? (
          <Alert variant="destructive">
            <AlertTriangle aria-hidden />
            <AlertDescription>
              This unit is assigned to a driver. End the assignment on the driver&apos;s page before retiring it.
            </AlertDescription>
          </Alert>
        ) : status === "out_of_service" && equipment.hasActiveAssignment ? (
          <Alert>
            <AlertTriangle aria-hidden />
            <AlertDescription>
              This unit is still assigned to a driver. Consider ending the assignment from the driver&apos;s page.
            </AlertDescription>
          </Alert>
        ) : null}
        <Field data-invalid={Boolean(errors.reason)}>
          <FieldLabel htmlFor="equipment-status-reason">Reason</FieldLabel>
          <Textarea
            id="equipment-status-reason"
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setErrors((er) => ({ ...er, reason: undefined }));
            }}
            rows={3}
            maxLength={500}
            placeholder="e.g. Brake repair at Rush Truck Center, ETA Friday"
            aria-invalid={Boolean(errors.reason)}
          />
          {errors.reason ? <FieldError>{errors.reason}</FieldError> : null}
        </Field>
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={pending} onClick={onDone}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant={status === "retired" ? "destructive" : "default"}
            disabled={pending || Boolean(retireBlocked)}
          >
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
            {status === "retired" ? "Retire unit" : "Change status"}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
