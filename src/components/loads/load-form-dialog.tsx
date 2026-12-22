"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Controller, useForm, type Control, type Resolver, type UseFormSetValue } from "react-hook-form";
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
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { defaultStopTimezone } from "@/domain/loads/timezones";
import { CA_PROVINCE_CODES, TRAILER_TYPE_LABELS, TRAILER_TYPES, US_STATE_CODES } from "@/lib/validation/fleet";
import { applyServerFieldErrors } from "@/lib/validation/form-errors";
import {
  emptyLoadForm,
  LOAD_FORM_FIELDS,
  loadFormSchema,
  type LoadFormInput,
} from "@/lib/validation/loads";
import { createLoad, updateLoad } from "@/server/actions/loads";

type Props = {
  /** Present → edit mode (form values already converted to stop-local times). */
  load?: { id: string; loadNumber: string; values: LoadFormInput };
  homeTimezone: string;
  planningSpeedMph: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger?: ReactNode;
  /** Go to the new load's page after creating it. */
  openAfterCreate?: boolean;
};

const NONE = "none";

/**
 * Create / edit a load. Each stop's scheduled time is entered in that stop's
 * timezone (pre-filled from its state; changeable) and stored as UTC. The same
 * zod schema validates here and in the server action.
 */
export function LoadFormDialog({ load, homeTimezone, planningSpeedMph, open, onOpenChange, trigger, openAfterCreate }: Props) {
  const router = useRouter();
  const isEdit = Boolean(load);
  const form = useForm<LoadFormInput>({
    resolver: zodResolver(loadFormSchema) as unknown as Resolver<LoadFormInput>,
    defaultValues: load?.values ?? emptyLoadForm(homeTimezone),
  });

  useEffect(() => {
    if (open) form.reset(load?.values ?? emptyLoadForm(homeTimezone));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, load?.id]);

  const submitting = form.formState.isSubmitting;
  const control = form.control;

  async function onSubmit() {
    const values = form.getValues();
    const result = load ? await updateLoad({ id: load.id, values }) : await createLoad(values);
    if (!result.ok) {
      const applied = applyServerFieldErrors(form.setError, result.error, LOAD_FORM_FIELDS);
      if (!applied) toast.error(result.error.message);
      return;
    }
    if (load) {
      toast.success(`Load ${load.loadNumber} was updated`);
      onOpenChange(false);
      router.refresh();
      return;
    }
    const created = result.data as { id: string; loadNumber: string };
    toast.success(`Load ${created.loadNumber} was created`, {
      action: { label: "View", onClick: () => router.push(`/loads/${created.id}`) },
    });
    if (openAfterCreate) {
      // Commit the close (and the content unmount) while this route is still visible:
      // after router.push the route is kept hidden and its pending updates wait, which would
      // leave this dialog's #load-* ids in the DOM next to the detail page's edit dialog.
      flushSync(() => onOpenChange(false));
      router.push(`/loads/${created.id}`);
    } else {
      onOpenChange(false);
      router.refresh();
    }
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
      {/* No exit animation: the content (and its fixed field ids) unmounts the moment the
          dialog closes instead of waiting for an animation end that a hidden route never runs. */}
      <DialogContent
        className="max-h-[92svh] overflow-y-auto sm:max-w-3xl data-closed:animate-none!"
        data-testid="load-form-dialog"
      >
        <DialogHeader>
          <DialogTitle>{isEdit ? `Edit load ${load?.loadNumber}` : "New load"}</DialogTitle>
          <DialogDescription>
            {isEdit
              ? "Status and assignment are changed from the load page so every change is recorded in its history."
              : "The load number is assigned automatically. Enter each stop's appointment in that stop's local time."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-6" aria-label="Load form">
          <FieldSet>
            <FieldLegend variant="label">Broker</FieldLegend>
            <div className="grid gap-4 sm:grid-cols-3">
              <TextInput control={control} name="brokerName" id="load-broker" label="Broker" required placeholder="Example Logistics" maxLength={160} wrapperClassName="sm:col-span-1" />
              <TextInput control={control} name="brokerMc" id="load-broker-mc" label="Broker MC #" placeholder="MC-123456" maxLength={12} className="font-mono" />
              <TextInput control={control} name="brokerReference" id="load-broker-ref" label="Reference / confirmation #" maxLength={60} className="font-mono" />
            </div>
          </FieldSet>

          <StopFields kind="pickup" control={control} setValue={form.setValue} homeTimezone={homeTimezone} />
          <StopFields kind="delivery" control={control} setValue={form.setValue} homeTimezone={homeTimezone} />

          <FieldSet>
            <FieldLegend variant="label">Rate &amp; freight</FieldLegend>
            <div className="grid gap-4 sm:grid-cols-3">
              <TextInput control={control} name="rate" id="load-rate" label="Rate (USD)" required inputMode="decimal" placeholder="2450.00" maxLength={14} />
              <TextInput
                control={control}
                name="miles"
                id="load-miles"
                label="Loaded miles"
                inputMode="decimal"
                placeholder="795"
                maxLength={8}
                description={`Used for $/mile and the HOS estimate (${planningSpeedMph} mph).`}
              />
              <TextInput control={control} name="deadheadMiles" id="load-deadhead" label="Deadhead miles" inputMode="decimal" maxLength={8} />
              <TextInput control={control} name="commodity" id="load-commodity" label="Commodity" maxLength={120} />
              <TextInput control={control} name="weightLbs" id="load-weight" label="Weight (lbs)" inputMode="numeric" maxLength={7} />
              <Controller
                name="equipmentType"
                control={control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor="load-equipment">Equipment</FieldLabel>
                    <Select value={field.value || NONE} onValueChange={(v) => field.onChange(v === NONE ? "" : v)}>
                      <SelectTrigger id="load-equipment" className="w-full" aria-invalid={fieldState.invalid}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE}>Any</SelectItem>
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
            </div>
          </FieldSet>

          <Controller
            name="specialInstructions"
            control={control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="load-instructions">Special instructions</FieldLabel>
                <Textarea {...field} id="load-instructions" rows={3} maxLength={2000} aria-invalid={fieldState.invalid} />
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
              {isEdit ? "Save changes" : "Create load"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function StopFields({
  kind,
  control,
  setValue,
  homeTimezone,
}: {
  kind: "pickup" | "delivery";
  control: Control<LoadFormInput>;
  setValue: UseFormSetValue<LoadFormInput>;
  homeTimezone: string;
}) {
  const p = kind;
  const title = kind === "pickup" ? "Pickup" : "Delivery";
  const f = (suffix: string) => `${p}${suffix}` as keyof LoadFormInput;
  return (
    <FieldSet>
      <FieldLegend variant="label">{title}</FieldLegend>
      <div className="grid gap-4 sm:grid-cols-6">
        <TextInput control={control} name={f("Facility")} id={`load-${p}-facility`} label="Facility" maxLength={160} wrapperClassName="sm:col-span-3" />
        <TextInput control={control} name={f("Address")} id={`load-${p}-address`} label="Street address" required maxLength={240} wrapperClassName="sm:col-span-3" />
        <TextInput control={control} name={f("City")} id={`load-${p}-city`} label="City" required maxLength={100} wrapperClassName="sm:col-span-2" />
        <Controller
          name={f("State")}
          control={control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid} className="sm:col-span-2">
              <FieldLabel htmlFor={`load-${p}-state`}>
                State<span className="text-destructive" aria-hidden>*</span>
              </FieldLabel>
              <Select
                value={(field.value as string) || undefined}
                onValueChange={(v) => {
                  field.onChange(v);
                  setValue(f("Timezone"), defaultStopTimezone(v, homeTimezone), { shouldValidate: true });
                }}
              >
                <SelectTrigger id={`load-${p}-state`} className="w-full" aria-invalid={fieldState.invalid}>
                  <SelectValue placeholder="State" />
                </SelectTrigger>
                <SelectContent className="max-h-72">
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
        <TextInput control={control} name={f("PostalCode")} id={`load-${p}-zip`} label="ZIP / postal" maxLength={10} wrapperClassName="sm:col-span-2" />
        <TextInput
          control={control}
          name={f("AtLocal")}
          id={`load-${p}-at`}
          label={kind === "pickup" ? "Pickup appointment" : "Delivery appointment"}
          type="datetime-local"
          required
          wrapperClassName="sm:col-span-3"
          description="Local time at the stop."
        />
        <Controller
          name={f("Timezone")}
          control={control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid} className="sm:col-span-3">
              <FieldLabel htmlFor={`load-${p}-tz`}>Stop timezone</FieldLabel>
              <TimezoneCombobox
                id={`load-${p}-tz`}
                value={field.value as string}
                onChange={field.onChange}
                invalid={fieldState.invalid}
              />
              {fieldState.invalid ? (
                <FieldError errors={[fieldState.error]} />
              ) : (
                <FieldDescription>Set from the state; change it for split-zone states.</FieldDescription>
              )}
            </Field>
          )}
        />
      </div>
    </FieldSet>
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
  control: Control<LoadFormInput>;
  name: keyof LoadFormInput;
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
          <Input
            {...inputProps}
            {...field}
            value={(field.value as string | undefined) ?? ""}
            id={id}
            aria-invalid={fieldState.invalid}
            aria-required={required}
          />
          {description && !fieldState.invalid ? <FieldDescription>{description}</FieldDescription> : null}
          {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
        </Field>
      )}
    />
  );
}
