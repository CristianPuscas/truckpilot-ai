"use client";

import { FilePen, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { formatInTz } from "@/domain/format";
import { CORRECTION_KIND_LABELS, correctionRequestSchema, type CorrectionKind } from "@/lib/validation/corrections";
import { DUTY_STATUS_LABELS, SPECIAL_CATEGORY_LABELS, utcToLocalInput } from "@/lib/validation/duty-events";
import { requestCorrection } from "@/server/actions/corrections";

import type { CorrectableEvent, HosDriverRef } from "./correction-types";
import {
  DutyEventFields,
  fieldErrorsFrom,
  type DutyEventFieldErrors,
  type DutyEventFieldValues,
} from "./duty-event-dialog";

function initialValues(mode: CorrectionKind, event: CorrectableEvent | null | undefined, timezone: string): DutyEventFieldValues {
  if (mode === "edit" && event) {
    return {
      status: event.status,
      startedAtLocal: utcToLocalInput(event.startedAt, timezone),
      specialCategory: event.specialCategory,
      adverseDriving: event.adverseDriving,
      location: event.locationText ?? "",
      notes: event.notes ?? "",
    };
  }
  let now = "";
  try {
    now = utcToLocalInput(Date.now(), timezone);
  } catch {
    now = "";
  }
  return { status: "off_duty", startedAtLocal: now, specialCategory: "none", adverseDriving: false, location: "", notes: "" };
}

/**
 * Request a log correction (any staff member): edit or void an effective event,
 * or insert a missing one. A reason (10–1000 chars) is mandatory. Nothing
 * changes until admin/safety approve it in the review queue.
 *
 * - mode "edit" / "void" need `event` (an effective event of `driver`).
 * - mode "insert" needs only `driver`.
 */
export function CorrectionRequestDialog({
  driver,
  mode,
  event,
  trigger,
  open: controlledOpen,
  onOpenChange,
  onRequested,
}: {
  driver: HosDriverRef;
  mode: CorrectionKind;
  event?: CorrectableEvent | null;
  /** Element that opens the dialog; pass null when controlled without a trigger. */
  trigger?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onRequested?: (correctionId: string) => void;
}) {
  const router = useRouter();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const [values, setValues] = useState<DutyEventFieldValues>(() => initialValues(mode, event, driver.timezone));
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<DutyEventFieldErrors & { reason?: string; targetEventId?: string }>({});
  const [pending, startTransition] = useTransition();

  // Reset each time the dialog opens (state adjustment during render).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setValues(initialValues(mode, event, driver.timezone));
      setReason("");
      setErrors({});
    }
  }

  function setOpen(next: boolean) {
    if (pending) return;
    if (controlledOpen === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  }

  function buildInput() {
    if (mode === "void") return { kind: "void" as const, targetEventId: event?.id ?? "", reason };
    if (mode === "edit") return { kind: "edit" as const, targetEventId: event?.id ?? "", ...values, reason };
    return { kind: "insert" as const, driverId: driver.id, ...values, reason };
  }

  function submit() {
    const input = buildInput();
    const parsed = correctionRequestSchema.safeParse(input);
    if (!parsed.success) {
      setErrors(fieldErrorsFrom(parsed.error.issues));
      return;
    }
    startTransition(async () => {
      const result = await requestCorrection(input);
      if (!result.ok) {
        setErrors(fieldErrorsFrom(result.error.fieldErrors));
        toast.error(result.error.message);
        return;
      }
      toast.success("Correction requested", {
        description: "Admin or safety staff will review it. The original event stays unchanged until then.",
      });
      if (controlledOpen === undefined) setUncontrolledOpen(false);
      onOpenChange?.(false);
      onRequested?.(result.data.id);
      router.refresh();
    });
  }

  const title =
    mode === "insert" ? "Request a missing event" : mode === "void" ? "Request to void an event" : "Request an event correction";

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {trigger !== null ? (
        <DialogTrigger asChild>
          {trigger ?? (
            <Button size="sm" variant="outline">
              <FilePen aria-hidden /> {CORRECTION_KIND_LABELS[mode]}
            </Button>
          )}
        </DialogTrigger>
      ) : null}
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl" data-testid="correction-request-dialog">
        <DialogHeader>
          <DialogTitle>
            {title} — {driver.fullName}
          </DialogTitle>
          <DialogDescription>
            Corrections never change the original record. If approved by admin or safety staff, a new event is appended
            that {mode === "insert" ? "adds this status" : mode === "void" ? "voids the original" : "supersedes the original"}.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className="flex flex-col gap-4"
        >
          {mode !== "insert" && event ? (
            <div className="rounded-md border bg-muted/40 px-3 py-2 text-[13px]">
              <div className="text-xs font-medium text-muted-foreground uppercase">Original event</div>
              <div className="mt-0.5">
                <span className="font-medium">{DUTY_STATUS_LABELS[event.status]}</span> from{" "}
                <span className="font-mono">{formatInTz(event.startedAt, driver.timezone, "datetime")}</span>
                {event.specialCategory !== "none" ? ` · ${SPECIAL_CATEGORY_LABELS[event.specialCategory]}` : ""}
                {event.adverseDriving ? " · adverse conditions" : ""}
                {event.locationText ? ` · ${event.locationText}` : ""}
              </div>
            </div>
          ) : null}
          {mode !== "void" ? (
            <DutyEventFields
              idPrefix="correction"
              values={values}
              onChange={setValues}
              errors={errors}
              timezone={driver.timezone}
              disabled={pending}
            />
          ) : null}
          <Field data-invalid={Boolean(errors.reason)}>
            <FieldLabel htmlFor="correction-reason">Reason *</FieldLabel>
            <Textarea
              id="correction-reason"
              rows={3}
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              aria-invalid={Boolean(errors.reason)}
              disabled={pending}
              placeholder="What was wrong and how do you know (e.g. fuel receipt time, driver statement)?"
            />
            <FieldDescription>10–1000 characters. Shown to reviewers and kept in the audit log.</FieldDescription>
            {errors.reason ? <FieldError>{errors.reason}</FieldError> : null}
          </Field>
          {errors.targetEventId || errors._form ? (
            <p className="text-sm text-destructive">{errors.targetEventId ?? errors._form}</p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || (mode !== "insert" && !event)}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              Submit for review
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
