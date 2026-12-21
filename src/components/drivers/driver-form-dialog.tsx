"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { Controller, useForm, useWatch, type Control } from "react-hook-form";
import { toast } from "sonner";

import { TimezoneCombobox } from "@/components/settings/timezone-combobox";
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
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { applyServerFieldErrors } from "@/lib/validation/form-errors";
import {
  CDL_CLASSES,
  CDL_JURISDICTIONS,
  createDriverSchema,
  DRIVER_FORM_FIELDS,
  EMPLOYMENT_STATUS_LABELS,
  EMPLOYMENT_STATUSES,
  type DriverFormInput,
  type DriverFormValues,
} from "@/lib/validation/drivers";
import { createDriver, updateDriver } from "@/server/actions/drivers";

import type { DriverFormDriver, DispatcherChoice } from "./types";

const CANADIAN = new Set(["AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT"]);
const US_CODES = Object.keys(CDL_JURISDICTIONS).filter((c) => !CANADIAN.has(c));
const CA_CODES = Object.keys(CDL_JURISDICTIONS).filter((c) => CANADIAN.has(c));

export function emptyDriverForm(defaultTimezone: string): DriverFormInput {
  return {
    fullName: "",
    driverCode: "",
    phone: "",
    email: "",
    cdlNumber: "",
    cdlState: "",
    cdlClass: "A",
    cdlExpiresOn: "",
    medicalCardExpiresOn: "",
    homeState: "",
    timezone: defaultTimezone,
    employmentStatus: "active",
    hireDate: "",
    terminationDate: "",
    dispatcherId: "",
    notes: "",
  };
}

export function driverToForm(d: DriverFormDriver): DriverFormInput {
  return {
    fullName: d.fullName,
    driverCode: d.driverCode,
    phone: d.phone ?? "",
    email: d.email ?? "",
    cdlNumber: d.cdlNumber,
    cdlState: d.cdlState,
    cdlClass: (d.cdlClass ?? "") as DriverFormInput["cdlClass"],
    cdlExpiresOn: d.cdlExpiresOn,
    medicalCardExpiresOn: d.medicalCardExpiresOn ?? "",
    homeState: d.homeState ?? "",
    timezone: d.timezone,
    employmentStatus: d.employmentStatus,
    hireDate: d.hireDate ?? "",
    terminationDate: d.terminationDate ?? "",
    dispatcherId: d.dispatcherId ?? "",
    notes: d.notes ?? "",
  };
}

type DriverFormDialogProps = {
  /** Existing driver → edit mode. */
  driver?: DriverFormDriver | null;
  dispatchers: DispatcherChoice[];
  defaultTimezone: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger?: ReactNode;
  /** Navigate to the new driver after creating it. */
  openAfterCreate?: boolean;
};

export function DriverFormDialog({
  driver,
  dispatchers,
  defaultTimezone,
  open,
  onOpenChange,
  trigger,
  openAfterCreate = false,
}: DriverFormDialogProps) {
  const router = useRouter();
  const isEdit = Boolean(driver);
  const form = useForm<DriverFormInput, unknown, DriverFormValues>({
    resolver: zodResolver(createDriverSchema),
    defaultValues: driver ? driverToForm(driver) : emptyDriverForm(defaultTimezone),
  });

  // Re-seed the form whenever the dialog opens (or switches to another driver).
  useEffect(() => {
    if (open) form.reset(driver ? driverToForm(driver) : emptyDriverForm(defaultTimezone));
  }, [open, driver, defaultTimezone, form]);

  const status = useWatch({ control: form.control, name: "employmentStatus" });
  const showTermination = status === "inactive" || status === "terminated";
  const submitting = form.formState.isSubmitting;

  async function onSubmit() {
    const values = form.getValues();
    const result = driver ? await updateDriver({ ...values, id: driver.id }) : await createDriver(values);
    if (!result.ok) {
      const applied = applyServerFieldErrors(form.setError, result.error, DRIVER_FORM_FIELDS);
      toast.error(result.error.code === "CONFLICT" ? result.error.message : applied ? "Please correct the highlighted fields." : result.error.message);
      return;
    }
    toast.success(isEdit ? `${values.fullName.trim()} was updated` : `${values.fullName.trim()} was added`);
    onOpenChange(false);
    if (!isEdit && openAfterCreate) router.push(`/drivers/${result.data.id}`);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (submitting) return;
        onOpenChange(next);
      }}
    >
      {trigger ? <DialogTrigger asChild>{trigger}</DialogTrigger> : null}
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{isEdit ? `Edit ${driver!.fullName}` : "Add driver"}</DialogTitle>
          <DialogDescription>
            Drivers are records only; they never sign in. Fields marked * are required.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-6" aria-label="Driver form">
          <FieldSet>
            <FieldLegend variant="label">Identity &amp; contact</FieldLegend>
            <FieldGroup className="grid gap-4 sm:grid-cols-2">
              <TextField control={form.control} name="fullName" label="Full name *" autoComplete="off" />
              <TextField
                control={form.control}
                name="driverCode"
                label="Driver code *"
                placeholder="DRV-1042"
                className="font-mono uppercase"
                description="Unique ID: letters, digits, hyphens."
              />
              <TextField control={form.control} name="phone" label="Phone" type="tel" placeholder="+1 312-555-0100" />
              <TextField control={form.control} name="email" label="Email" type="email" />
            </FieldGroup>
          </FieldSet>

          <FieldSet>
            <FieldLegend variant="label">License &amp; medical</FieldLegend>
            <FieldGroup className="grid gap-4 sm:grid-cols-3">
              <TextField
                control={form.control}
                name="cdlNumber"
                label="CDL number *"
                className="font-mono uppercase"
                wrapperClassName="sm:col-span-1"
              />
              <StateSelect control={form.control} name="cdlState" label="CDL issuing state *" />
              <Controller
                name="cdlClass"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor="driver-cdlClass">CDL class</FieldLabel>
                    <Select value={field.value || "none"} onValueChange={(v) => field.onChange(v === "none" ? "" : v)}>
                      <SelectTrigger id="driver-cdlClass" className="w-full" aria-invalid={fieldState.invalid}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Not recorded</SelectItem>
                        {CDL_CLASSES.map((c) => (
                          <SelectItem key={c} value={c}>
                            Class {c}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
                  </Field>
                )}
              />
              <TextField control={form.control} name="cdlExpiresOn" label="CDL expiration *" type="date" />
              <TextField control={form.control} name="medicalCardExpiresOn" label="Medical card expiration" type="date" />
            </FieldGroup>
          </FieldSet>

          <FieldSet>
            <FieldLegend variant="label">Employment</FieldLegend>
            <FieldGroup className="grid gap-4 sm:grid-cols-3">
              <Controller
                name="employmentStatus"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor="driver-employmentStatus">Employment status *</FieldLabel>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id="driver-employmentStatus" className="w-full" aria-invalid={fieldState.invalid}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {EMPLOYMENT_STATUSES.map((s) => (
                          <SelectItem key={s} value={s}>
                            {EMPLOYMENT_STATUS_LABELS[s]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {isEdit && (field.value === "inactive" || field.value === "terminated") && driver?.employmentStatus !== field.value ? (
                      <FieldDescription>Saving ends this driver&apos;s active assignments.</FieldDescription>
                    ) : null}
                    {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
                  </Field>
                )}
              />
              <TextField control={form.control} name="hireDate" label="Hire date" type="date" />
              {showTermination ? (
                <TextField
                  control={form.control}
                  name="terminationDate"
                  label={status === "terminated" ? "Termination date *" : "Termination date"}
                  type="date"
                />
              ) : (
                <div className="hidden sm:block" />
              )}
              <Controller
                name="dispatcherId"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor="driver-dispatcherId">Dispatcher</FieldLabel>
                    <Select value={field.value || "none"} onValueChange={(v) => field.onChange(v === "none" ? "" : v)}>
                      <SelectTrigger id="driver-dispatcherId" className="w-full" aria-invalid={fieldState.invalid}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Unassigned</SelectItem>
                        {dispatchers
                          .filter((d) => d.isActive || d.id === field.value)
                          .map((d) => (
                            <SelectItem key={d.id} value={d.id}>
                              {d.fullName}
                              {d.isActive ? "" : " (inactive)"}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                    <FieldDescription>Drives the &ldquo;My drivers&rdquo; view.</FieldDescription>
                    {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
                  </Field>
                )}
              />
              <StateSelect control={form.control} name="homeState" label="Home state" allowEmpty />
              <Controller
                name="timezone"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor="driver-timezone">Home-terminal time zone *</FieldLabel>
                    <TimezoneCombobox id="driver-timezone" value={field.value} onChange={field.onChange} invalid={fieldState.invalid} />
                    <FieldDescription>Used for HOS days.</FieldDescription>
                    {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
                  </Field>
                )}
              />
            </FieldGroup>
          </FieldSet>

          <Controller
            name="notes"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="driver-notes">Notes</FieldLabel>
                <Textarea {...field} id="driver-notes" rows={3} maxLength={2000} aria-invalid={fieldState.invalid} />
                {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
              </Field>
            )}
          />

          <DialogFooter>
            <Button type="button" variant="outline" disabled={submitting} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {isEdit ? "Save changes" : "Add driver"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type TextName = Exclude<keyof DriverFormInput, "cdlClass" | "employmentStatus">;

function TextField({
  control,
  name,
  label,
  type = "text",
  placeholder,
  description,
  autoComplete = "off",
  className,
  wrapperClassName,
}: {
  control: Control<DriverFormInput, unknown, DriverFormValues>;
  name: TextName;
  label: string;
  type?: string;
  placeholder?: string;
  description?: string;
  autoComplete?: string;
  className?: string;
  wrapperClassName?: string;
}) {
  const id = `driver-${name}`;
  return (
    <Controller
      name={name}
      control={control}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid} className={wrapperClassName}>
          <FieldLabel htmlFor={id}>{label}</FieldLabel>
          <Input
            {...field}
            value={field.value ?? ""}
            id={id}
            name={name}
            type={type}
            placeholder={placeholder}
            autoComplete={autoComplete}
            aria-invalid={fieldState.invalid}
            className={className}
          />
          {description && !fieldState.invalid ? <FieldDescription>{description}</FieldDescription> : null}
          {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
        </Field>
      )}
    />
  );
}

function StateSelect({
  control,
  name,
  label,
  allowEmpty = false,
}: {
  control: Control<DriverFormInput, unknown, DriverFormValues>;
  name: "cdlState" | "homeState";
  label: string;
  allowEmpty?: boolean;
}) {
  const id = `driver-${name}`;
  return (
    <Controller
      name={name}
      control={control}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid}>
          <FieldLabel htmlFor={id}>{label}</FieldLabel>
          <Select
            value={field.value || (allowEmpty ? "none" : "")}
            onValueChange={(v) => field.onChange(v === "none" ? "" : v)}
          >
            <SelectTrigger id={id} className="w-full" aria-invalid={fieldState.invalid}>
              <SelectValue placeholder="Select…" />
            </SelectTrigger>
            <SelectContent className="max-h-72">
              {allowEmpty ? <SelectItem value="none">Not recorded</SelectItem> : null}
              <SelectGroup>
                <SelectLabel>United States</SelectLabel>
                {US_CODES.map((code) => (
                  <SelectItem key={code} value={code}>
                    {code} · {CDL_JURISDICTIONS[code as keyof typeof CDL_JURISDICTIONS]}
                  </SelectItem>
                ))}
              </SelectGroup>
              <SelectGroup>
                <SelectLabel>Canada</SelectLabel>
                {CA_CODES.map((code) => (
                  <SelectItem key={code} value={code}>
                    {code} · {CDL_JURISDICTIONS[code as keyof typeof CDL_JURISDICTIONS]}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
        </Field>
      )}
    />
  );
}
