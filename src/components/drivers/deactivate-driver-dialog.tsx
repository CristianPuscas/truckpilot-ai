"use client";

import { useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { deactivateDriverSchema } from "@/lib/validation/drivers";
import { deactivateDriver } from "@/server/actions/drivers";

type Target = { id: string; fullName: string; hasAssignment: boolean };

/**
 * Deactivate = inactive or terminated (with termination date). Ends the
 * driver's active assignments in the same DB transaction.
 */
export function DeactivateDriverDialog({
  driver,
  today,
  open,
  onOpenChange,
}: {
  driver: Target | null;
  today: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [status, setStatus] = useState<"inactive" | "terminated">("inactive");
  const [terminationDate, setTerminationDate] = useState(today);
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Reset the fields each time the dialog opens (state adjustment during render).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setStatus("inactive");
      setTerminationDate(today);
      setReason("");
      setErrors({});
    }
  }

  async function confirm(): Promise<boolean> {
    if (!driver) return false;
    const input = { driverId: driver.id, status, terminationDate, reason };
    const parsed = deactivateDriverSchema.safeParse(input);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return false;
    }
    const result = await deactivateDriver(input);
    if (!result.ok) {
      if (result.error.fieldErrors) {
        setErrors(Object.fromEntries(Object.entries(result.error.fieldErrors).map(([k, v]) => [k, v[0] ?? ""])));
      }
      toast.error(result.error.message);
      return false;
    }
    const ended = result.data.endedAssignments;
    toast.success(`${driver.fullName} is now ${status}`, {
      description: ended
        ? `${ended} active assignment${ended === 1 ? " was" : "s were"} ended.`
        : "No active assignments to end.",
    });
    return true;
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={driver ? `Deactivate ${driver.fullName}?` : "Deactivate driver"}
      description={
        driver?.hasAssignment
          ? "The driver's current truck, trailer and co-driver assignment will be ended. History is kept, and you can reactivate the driver later by editing them."
          : "History is kept, and you can reactivate the driver later by editing them."
      }
      confirmLabel="Deactivate"
      destructive
      onConfirm={confirm}
    >
      <FieldGroup className="gap-4">
        <Field>
          <FieldLabel htmlFor="deactivate-status">New status</FieldLabel>
          <Select value={status} onValueChange={(v) => setStatus(v as "inactive" | "terminated")}>
            <SelectTrigger id="deactivate-status" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="inactive">Inactive</SelectItem>
              <SelectItem value="terminated">Terminated</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field data-invalid={Boolean(errors.terminationDate)}>
          <FieldLabel htmlFor="deactivate-date">
            Termination date{status === "terminated" ? " *" : " (optional)"}
          </FieldLabel>
          <Input
            id="deactivate-date"
            type="date"
            value={terminationDate}
            onChange={(e) => setTerminationDate(e.target.value)}
            aria-invalid={Boolean(errors.terminationDate)}
          />
          {errors.terminationDate ? <FieldError>{errors.terminationDate}</FieldError> : null}
        </Field>
        <Field data-invalid={Boolean(errors.reason)}>
          <FieldLabel htmlFor="deactivate-reason">Reason (optional)</FieldLabel>
          <Textarea
            id="deactivate-reason"
            rows={2}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <FieldDescription>Recorded in the audit log.</FieldDescription>
          {errors.reason ? <FieldError>{errors.reason}</FieldError> : null}
        </Field>
      </FieldGroup>
    </ConfirmDialog>
  );
}
