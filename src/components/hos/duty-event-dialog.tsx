"use client";

import { Loader2, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { timeZoneAbbreviation } from "@/domain/format";
import {
  DUTY_STATUS_LABELS,
  DUTY_STATUSES,
  dutyEventFormSchema,
  localDateTimeToUtc,
  SPECIAL_CATEGORIES,
  SPECIAL_CATEGORY_LABELS,
  utcToLocalInput,
  type DutyStatusValue,
  type SpecialCategoryValue,
} from "@/lib/validation/duty-events";
import { addDutyEvent } from "@/server/actions/duty-events";

import type { HosDriverRef } from "./correction-types";

export type DutyEventFieldValues = {
  status: DutyStatusValue;
  startedAtLocal: string;
  specialCategory: SpecialCategoryValue;
  adverseDriving: boolean;
  location: string;
  notes: string;
};

export type DutyEventFieldErrors = Partial<Record<keyof DutyEventFieldValues | "_form", string>>;

/**
 * The shared duty-event fields (status, local start time in the driver's
 * timezone, PC/YM, adverse flag, location, notes). Used by DutyEventDialog and
 * CorrectionRequestDialog.
 */
export function DutyEventFields({
  idPrefix,
  values,
  onChange,
  errors,
  timezone,
  disabled,
}: {
  idPrefix: string;
  values: DutyEventFieldValues;
  onChange: (next: DutyEventFieldValues) => void;
  errors: DutyEventFieldErrors;
  timezone: string;
  disabled?: boolean;
}) {
  const set = <K extends keyof DutyEventFieldValues>(k: K, v: DutyEventFieldValues[K]) => {
    const next = { ...values, [k]: v };
    // Keep flags consistent with the status (same rules as the DB checks).
    if (k === "status") {
      if (next.specialCategory === "personal_conveyance" && v !== "off_duty") next.specialCategory = "none";
      if (next.specialCategory === "yard_move" && v !== "on_duty_not_driving") next.specialCategory = "none";
      if (v !== "driving") next.adverseDriving = false;
    }
    onChange(next);
  };
  const conversion = values.startedAtLocal ? localDateTimeToUtc(values.startedAtLocal, timezone) : null;
  const tzLabel = (() => {
    try {
      return timeZoneAbbreviation(conversion?.ok ? conversion.utc : new Date(), timezone);
    } catch {
      return "";
    }
  })();
  const categories = SPECIAL_CATEGORIES.filter(
    (c) =>
      c === "none" ||
      (c === "personal_conveyance" && values.status === "off_duty") ||
      (c === "yard_move" && values.status === "on_duty_not_driving"),
  );

  return (
    <FieldGroup className="gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field data-invalid={Boolean(errors.status)}>
          <FieldLabel htmlFor={`${idPrefix}-status`}>Duty status</FieldLabel>
          <Select
            value={values.status}
            onValueChange={(v) => set("status", v as DutyStatusValue)}
            disabled={disabled}
          >
            <SelectTrigger id={`${idPrefix}-status`} className="w-full" aria-invalid={Boolean(errors.status)}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DUTY_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {DUTY_STATUS_LABELS[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {errors.status ? <FieldError>{errors.status}</FieldError> : null}
        </Field>
        <Field data-invalid={Boolean(errors.startedAtLocal)}>
          <FieldLabel htmlFor={`${idPrefix}-started`}>Started at ({tzLabel || timezone})</FieldLabel>
          <Input
            id={`${idPrefix}-started`}
            type="datetime-local"
            step={60}
            value={values.startedAtLocal}
            onChange={(e) => set("startedAtLocal", e.target.value)}
            aria-invalid={Boolean(errors.startedAtLocal)}
            disabled={disabled}
          />
          <FieldDescription>
            Driver&apos;s home-terminal time ({timezone})
            {conversion?.ok ? ` · ${conversion.iso.slice(0, 16).replace("T", " ")} UTC` : ""}
            {conversion?.ok && conversion.ambiguous ? " · repeated hour (DST): the earlier time is used" : ""}
          </FieldDescription>
          {errors.startedAtLocal ? <FieldError>{errors.startedAtLocal}</FieldError> : null}
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field data-invalid={Boolean(errors.specialCategory)}>
          <FieldLabel htmlFor={`${idPrefix}-special`}>Special driving category</FieldLabel>
          <Select
            value={values.specialCategory}
            onValueChange={(v) => set("specialCategory", v as SpecialCategoryValue)}
            disabled={disabled || categories.length === 1}
          >
            <SelectTrigger id={`${idPrefix}-special`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {categories.map((c) => (
                <SelectItem key={c} value={c}>
                  {SPECIAL_CATEGORY_LABELS[c]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldDescription>Personal conveyance needs Off duty; yard move needs On duty.</FieldDescription>
          {errors.specialCategory ? <FieldError>{errors.specialCategory}</FieldError> : null}
        </Field>
        <Field orientation="horizontal" data-invalid={Boolean(errors.adverseDriving)} className="self-center">
          <Checkbox
            id={`${idPrefix}-adverse`}
            checked={values.adverseDriving}
            onCheckedChange={(c) => set("adverseDriving", c === true)}
            disabled={disabled || values.status !== "driving"}
          />
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor={`${idPrefix}-adverse`}>Adverse driving conditions</FieldLabel>
            <FieldDescription>Driving only. Applied only if enabled in settings; Safety reviews every use.</FieldDescription>
            {errors.adverseDriving ? <FieldError>{errors.adverseDriving}</FieldError> : null}
          </div>
        </Field>
      </div>
      <Field data-invalid={Boolean(errors.location)}>
        <FieldLabel htmlFor={`${idPrefix}-location`}>Location (optional)</FieldLabel>
        <Input
          id={`${idPrefix}-location`}
          maxLength={200}
          placeholder="City, ST"
          value={values.location}
          onChange={(e) => set("location", e.target.value)}
          disabled={disabled}
        />
        {errors.location ? <FieldError>{errors.location}</FieldError> : null}
      </Field>
      <Field data-invalid={Boolean(errors.notes)}>
        <FieldLabel htmlFor={`${idPrefix}-notes`}>Notes (optional)</FieldLabel>
        <Textarea
          id={`${idPrefix}-notes`}
          rows={2}
          maxLength={500}
          value={values.notes}
          onChange={(e) => set("notes", e.target.value)}
          disabled={disabled}
        />
        {errors.notes ? <FieldError>{errors.notes}</FieldError> : null}
      </Field>
    </FieldGroup>
  );
}

export function fieldErrorsFrom(
  issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }> | Record<string, string[]> | undefined,
): DutyEventFieldErrors {
  const out: Record<string, string> = {};
  if (!issues) return out;
  if (Array.isArray(issues)) {
    for (const i of issues) {
      const key = String(i.path[0] ?? "_form");
      out[key] ??= i.message;
    }
  } else {
    for (const [k, v] of Object.entries(issues)) if (v?.[0]) out[k] ??= v[0];
  }
  return out;
}

function emptyValues(timezone: string, status: DutyStatusValue): DutyEventFieldValues {
  let now = "";
  try {
    now = utcToLocalInput(Date.now(), timezone);
  } catch {
    now = "";
  }
  return { status, startedAtLocal: now, specialCategory: "none", adverseDriving: false, location: "", notes: "" };
}

/**
 * "Add duty status" (admin and safety only — the server action and RLS refuse
 * everyone else; render it only when `can(role, "duty_events.write")`).
 * Appends a manual event; the HOS snapshot is recomputed by the server.
 */
export function DutyEventDialog({
  driver,
  trigger,
  defaultStatus = "on_duty_not_driving",
  open: controlledOpen,
  onOpenChange,
  onSaved,
}: {
  driver: HosDriverRef;
  /** Element that opens the dialog; defaults to an "Add duty status" button. */
  trigger?: ReactNode;
  defaultStatus?: DutyStatusValue;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onSaved?: (eventId: string) => void;
}) {
  const router = useRouter();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const [values, setValues] = useState<DutyEventFieldValues>(() => emptyValues(driver.timezone, defaultStatus));
  const [errors, setErrors] = useState<DutyEventFieldErrors>({});
  const [pending, startTransition] = useTransition();

  // Reset each time the dialog opens (state adjustment during render).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setValues(emptyValues(driver.timezone, defaultStatus));
      setErrors({});
    }
  }

  function setOpen(next: boolean) {
    if (pending) return;
    if (controlledOpen === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  }

  function submit() {
    const input = { driverId: driver.id, ...values };
    const parsed = dutyEventFormSchema.safeParse(input);
    if (!parsed.success) {
      setErrors(fieldErrorsFrom(parsed.error.issues));
      return;
    }
    startTransition(async () => {
      const result = await addDutyEvent(input);
      if (!result.ok) {
        setErrors(fieldErrorsFrom(result.error.fieldErrors));
        toast.error(result.error.message);
        return;
      }
      toast.success(`${DUTY_STATUS_LABELS[values.status]} recorded for ${driver.fullName}`, {
        description: result.data.hos
          ? `HOS recalculated: ${result.data.hos.headline}`
          : "HOS will be recalculated shortly.",
      });
      if (controlledOpen === undefined) setUncontrolledOpen(false);
      onOpenChange?.(false);
      onSaved?.(result.data.id);
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {trigger !== null ? (
        <DialogTrigger asChild>
          {trigger ?? (
            <Button size="sm">
              <Plus aria-hidden /> Add duty status
            </Button>
          )}
        </DialogTrigger>
      ) : null}
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl" data-testid="duty-event-dialog">
        <DialogHeader>
          <DialogTitle>Add duty status — {driver.fullName}</DialogTitle>
          <DialogDescription>
            Appends a manual event to the log. Events are never edited or deleted: to change one later, request a
            correction.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className="flex flex-col gap-4"
        >
          <DutyEventFields
            idPrefix="duty-event"
            values={values}
            onChange={setValues}
            errors={errors}
            timezone={driver.timezone}
            disabled={pending}
          />
          {errors._form ? <p className="text-sm text-destructive">{errors._form}</p> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              Save event
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
