"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { Controller, useForm, type Control, type Resolver } from "react-hook-form";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { applyServerFieldErrors } from "@/lib/validation/form-errors";
import {
  CA_PROVINCE_CODES,
  EQUIPMENT_STATUS_LABELS,
  EQUIPMENT_STATUSES,
  maxModelYear,
  MIN_MODEL_YEAR,
  TRAILER_TYPE_LABELS,
  TRAILER_TYPES,
  trailerFormSchema,
  truckFormSchema,
  US_STATE_CODES,
  type EquipmentKind,
  type EquipmentStatus,
  type TrailerType,
} from "@/lib/validation/fleet";
import { createTrailer, createTruck, updateTrailer, updateTruck } from "@/server/actions/fleet";

import type { EquipmentFormDefaults } from "./types";

/** Superset of the truck and trailer form fields; the server parses with the kind's schema. */
type FormState = {
  unitNumber: string;
  vin: string;
  make: string;
  model: string;
  modelYear: string;
  licensePlate: string;
  plateState: string;
  annualInspectionDueOn: string;
  registrationExpiresOn: string;
  notes: string;
  odometerMiles: string;
  eldDeviceSerial: string;
  trailerType: TrailerType;
  lengthFt: string;
  status: EquipmentStatus;
};

const FIELDS: (keyof FormState)[] = [
  "unitNumber",
  "vin",
  "make",
  "model",
  "modelYear",
  "licensePlate",
  "plateState",
  "annualInspectionDueOn",
  "registrationExpiresOn",
  "notes",
  "odometerMiles",
  "eldDeviceSerial",
  "trailerType",
  "lengthFt",
  "status",
];

const NONE = "__none__";

function toFormState(d: EquipmentFormDefaults | undefined): FormState {
  const str = (v: string | number | null | undefined) => (v === null || v === undefined ? "" : String(v));
  return {
    unitNumber: str(d?.unitNumber),
    vin: str(d?.vin),
    make: str(d?.make),
    model: str(d?.model),
    modelYear: str(d?.modelYear),
    licensePlate: str(d?.licensePlate),
    plateState: str(d?.plateState),
    annualInspectionDueOn: str(d?.annualInspectionDueOn),
    registrationExpiresOn: str(d?.registrationExpiresOn),
    notes: str(d?.notes),
    odometerMiles: str(d?.odometerMiles),
    eldDeviceSerial: str(d?.eldDeviceSerial),
    trailerType: d?.trailerType ?? "dry_van",
    lengthFt: str(d?.lengthFt),
    status: d?.status ?? "active",
  };
}

type Props = {
  kind: EquipmentKind;
  /** Present → edit mode. */
  equipment?: EquipmentFormDefaults & { id: string };
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function EquipmentFormDialog({ kind, equipment, open, onOpenChange }: Props) {
  const router = useRouter();
  const isEdit = Boolean(equipment);
  const noun = kind === "truck" ? "truck" : "trailer";
  const schema = kind === "truck" ? truckFormSchema : trailerFormSchema;

  const form = useForm<FormState>({
    resolver: zodResolver(schema) as unknown as Resolver<FormState>,
    defaultValues: toFormState(equipment),
  });

  useEffect(() => {
    if (open) form.reset(toFormState(equipment));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, equipment?.id]);

  const submitting = form.formState.isSubmitting;

  async function onSubmit() {
    const values = form.getValues();
    const { status, ...fields } = values;
    let result;
    if (kind === "truck") {
      result = equipment ? await updateTruck(equipment.id, fields) : await createTruck(fields, status);
    } else {
      result = equipment ? await updateTrailer(equipment.id, fields) : await createTrailer(fields, status);
    }
    if (!result.ok) {
      const applied = applyServerFieldErrors(form.setError, result.error, FIELDS);
      if (!applied || result.error.code === "CONFLICT") toast.error(result.error.message);
      return;
    }
    const unit = fields.unitNumber.trim().toUpperCase();
    const href = kind === "truck" ? `/trucks/${result.data.id}` : `/trucks/trailers/${result.data.id}`;
    if (isEdit) {
      toast.success(`${unit} was updated`);
    } else {
      toast.success(`${noun === "truck" ? "Truck" : "Trailer"} ${unit} was added`, {
        action: { label: "View", onClick: () => router.push(href) },
      });
    }
    onOpenChange(false);
    router.refresh();
  }

  const control = form.control;
  const idp = `${kind}-form`;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (submitting) return;
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {isEdit ? `Edit ${equipment?.unitNumber}` : kind === "truck" ? "Add a truck" : "Add a trailer"}
          </DialogTitle>
          <DialogDescription>
            {isEdit
              ? "Status changes are made separately so a reason is always recorded."
              : `Unit number and VIN must be unique across all ${noun}s. Every change is recorded in the audit log.`}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-6" aria-label={`${noun} form`}>
          <FieldSet>
            <FieldLegend variant="label">Identification</FieldLegend>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextInput control={control} name="unitNumber" id={`${idp}-unit`} label="Unit number" required placeholder={kind === "truck" ? "e.g. T-114" : "e.g. TR-215"} autoComplete="off" className="font-mono uppercase" />
              {isEdit ? null : (
                <Controller
                  name="status"
                  control={control}
                  render={({ field }) => (
                    <Field>
                      <FieldLabel htmlFor={`${idp}-status`}>Initial status</FieldLabel>
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger id={`${idp}-status`} className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {EQUIPMENT_STATUSES.filter((s) => s !== "retired").map((s) => (
                            <SelectItem key={s} value={s}>
                              {EQUIPMENT_STATUS_LABELS[s]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                  )}
                />
              )}
              {kind === "trailer" ? (
                <Controller
                  name="trailerType"
                  control={control}
                  render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                      <FieldLabel htmlFor={`${idp}-type`}>Trailer type</FieldLabel>
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger id={`${idp}-type`} className="w-full" aria-invalid={fieldState.invalid}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {TRAILER_TYPES.map((t) => (
                            <SelectItem key={t} value={t}>
                              {TRAILER_TYPE_LABELS[t]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
                    </Field>
                  )}
                />
              ) : null}
              <TextInput
                control={control}
                name="vin"
                id={`${idp}-vin`}
                label="VIN"
                placeholder="17 characters"
                autoComplete="off"
                maxLength={20}
                className="font-mono uppercase"
                description="Digits and capital letters, never I, O or Q."
                wrapperClassName={kind === "trailer" ? undefined : "sm:col-span-2"}
              />
            </div>
          </FieldSet>

          <FieldSet>
            <FieldLegend variant="label">Vehicle</FieldLegend>
            <div className="grid gap-4 sm:grid-cols-3">
              <TextInput control={control} name="make" id={`${idp}-make`} label="Make" placeholder={kind === "truck" ? "Freightliner" : "Wabash"} maxLength={40} />
              <TextInput control={control} name="model" id={`${idp}-model`} label="Model" placeholder={kind === "truck" ? "Cascadia" : "DuraPlate"} maxLength={40} />
              <TextInput
                control={control}
                name="modelYear"
                id={`${idp}-year`}
                label="Model year"
                inputMode="numeric"
                placeholder={String(maxModelYear() - 2)}
                maxLength={4}
                description={`${MIN_MODEL_YEAR}–${maxModelYear()}`}
              />
              {kind === "truck" ? (
                <>
                  <TextInput control={control} name="odometerMiles" id={`${idp}-odo`} label="Odometer (mi)" inputMode="numeric" placeholder="412500" maxLength={9} />
                  <TextInput control={control} name="eldDeviceSerial" id={`${idp}-eld`} label="ELD device serial" maxLength={50} className="font-mono" wrapperClassName="sm:col-span-2" />
                </>
              ) : (
                <TextInput control={control} name="lengthFt" id={`${idp}-len`} label="Length (ft)" inputMode="numeric" placeholder="53" maxLength={2} description="10–60 ft" />
              )}
            </div>
          </FieldSet>

          <FieldSet>
            <FieldLegend variant="label">Registration &amp; compliance</FieldLegend>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextInput control={control} name="licensePlate" id={`${idp}-plate`} label="License plate" maxLength={10} autoComplete="off" className="font-mono uppercase" />
              <Controller
                name="plateState"
                control={control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor={`${idp}-plate-state`}>Plate state</FieldLabel>
                    <Select value={field.value || NONE} onValueChange={(v) => field.onChange(v === NONE ? "" : v)}>
                      <SelectTrigger id={`${idp}-plate-state`} className="w-full" aria-invalid={fieldState.invalid}>
                        <SelectValue placeholder="State" />
                      </SelectTrigger>
                      <SelectContent className="max-h-72">
                        <SelectItem value={NONE}>—</SelectItem>
                        <SelectGroup>
                          <SelectLabel>United States</SelectLabel>
                          {US_STATE_CODES.map((c) => (
                            <SelectItem key={c} value={c}>
                              {c}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                        <SelectGroup>
                          <SelectLabel>Canada</SelectLabel>
                          {CA_PROVINCE_CODES.map((c) => (
                            <SelectItem key={c} value={c}>
                              {c}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                    {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
                  </Field>
                )}
              />
              <TextInput control={control} name="registrationExpiresOn" id={`${idp}-reg`} label="Registration expires" type="date" />
              <TextInput control={control} name="annualInspectionDueOn" id={`${idp}-insp`} label="Annual inspection due" type="date" description="FMCSA §396.17 periodic inspection." />
            </div>
          </FieldSet>

          <Controller
            name="notes"
            control={control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={`${idp}-notes`}>Notes</FieldLabel>
                <Textarea {...field} id={`${idp}-notes`} rows={3} maxLength={2000} aria-invalid={fieldState.invalid} />
                {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
              </Field>
            )}
          />

          <DialogFooter>
            <Button type="button" variant="ghost" disabled={submitting} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {isEdit ? "Save changes" : kind === "truck" ? "Add truck" : "Add trailer"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TextInput({
  control,
  name,
  id,
  label,
  description,
  required,
  wrapperClassName,
  ...inputProps
}: {
  control: Control<FormState>;
  name: Exclude<keyof FormState, "trailerType" | "status">;
  id: string;
  label: string;
  description?: ReactNode;
  required?: boolean;
  wrapperClassName?: string;
} & Omit<React.ComponentProps<typeof Input>, "name" | "id">) {
  return (
    <Controller
      name={name}
      control={control}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid} className={wrapperClassName}>
          <FieldLabel htmlFor={id}>
            {label}
            {required ? <span className="text-destructive" aria-hidden>*</span> : null}
          </FieldLabel>
          <Input {...inputProps} {...field} value={field.value ?? ""} id={id} aria-invalid={fieldState.invalid} aria-required={required} />
          {description && !fieldState.invalid ? <FieldDescription>{description}</FieldDescription> : null}
          {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
        </Field>
      )}
    />
  );
}

/** Small helper for pages: link to the driver page where assignments are made. */
export function AssignFromDriverHint() {
  return (
    <p className="text-xs text-muted-foreground">
      Assign equipment from a driver&apos;s page in{" "}
      <Link href="/drivers" className="font-medium text-foreground underline-offset-4 hover:underline">
        Drivers
      </Link>
      .
    </p>
  );
}
