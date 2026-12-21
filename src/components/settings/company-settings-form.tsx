"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { AlertTriangle, Loader2 } from "lucide-react";
import type { ReactNode } from "react";
import { Controller, useForm, type Control, type FieldPath } from "react-hook-form";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldSeparator,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { applyServerFieldErrors } from "@/lib/validation/form-errors";
import {
  companySettingsSchema,
  HOS_CYCLE_LABELS,
  HOS_CYCLE_RULES,
  type CompanySettingsInput,
  type CompanySettingsValues,
} from "@/lib/validation/settings";
import { updateCompanySettings } from "@/server/actions/settings";

import { SettingsSection } from "./section-card";
import { TimezoneCombobox } from "./timezone-combobox";

type FormControl = Control<CompanySettingsInput, unknown, CompanySettingsValues>;
type BoolField = {
  [K in FieldPath<CompanySettingsInput>]: CompanySettingsInput[K] extends boolean ? K : never;
}[FieldPath<CompanySettingsInput>];
type NumberField = {
  [K in FieldPath<CompanySettingsInput>]: CompanySettingsInput[K] extends number ? K : never;
}[FieldPath<CompanySettingsInput>];

const ALL_FIELDS = Object.keys(companySettingsSchema.shape) as FieldPath<CompanySettingsInput>[];

export function CompanySettingsForm({ defaultValues }: { defaultValues: CompanySettingsInput }) {
  const form = useForm<CompanySettingsInput, unknown, CompanySettingsValues>({
    resolver: zodResolver(companySettingsSchema),
    defaultValues,
  });

  async function onSubmit() {
    const raw = form.getValues();
    const result = await updateCompanySettings(raw);
    if (result.ok) {
      toast.success("Company settings saved");
      form.reset(raw);
    } else {
      applyServerFieldErrors(form.setError, result.error, ALL_FIELDS);
      toast.error(result.error.message);
    }
  }

  const { isDirty, isSubmitting } = form.formState;

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-10 pb-24">
      <SettingsSection
        title="Company"
        description="Legal identity used on reports and exports. USDOT and MC are optional until you go live."
      >
        <FieldGroup>
          <TextField control={form.control} name="companyName" label="Company name" autoComplete="organization" />
          <div className="grid gap-6 sm:grid-cols-2">
            <TextField control={form.control} name="usdotNumber" label="USDOT number" inputMode="numeric" placeholder="e.g. 1234567" />
            <TextField control={form.control} name="mcNumber" label="MC number" placeholder="e.g. MC-123456" />
          </div>
        </FieldGroup>
      </SettingsSection>

      <SettingsSection
        title="Home terminal"
        description="HOS days and all compliance times are evaluated in the home terminal timezone."
      >
        <FieldGroup>
          <Controller
            name="homeTerminalTimezone"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="cs-timezone">Home terminal timezone</FieldLabel>
                <TimezoneCombobox id="cs-timezone" value={field.value} onChange={field.onChange} invalid={fieldState.invalid} />
                <FieldDescription>IANA timezone, e.g. America/Chicago. Daylight saving is handled automatically.</FieldDescription>
                {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
              </Field>
            )}
          />
          <Controller
            name="homeTerminalAddress"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="cs-address">Home terminal address</FieldLabel>
                <Textarea {...field} value={field.value ?? ""} id="cs-address" rows={2} aria-invalid={fieldState.invalid} />
                {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
              </Field>
            )}
          />
        </FieldGroup>
      </SettingsSection>

      <SettingsSection
        title="Hours of Service"
        description="Property-carrying rules (49 CFR 395). Choose the cycle your carrier operates under."
      >
        <FieldGroup>
          <Controller
            name="hosCycleRule"
            control={form.control}
            render={({ field }) => (
              <Field>
                <FieldLabel id="cs-cycle-label">Cycle</FieldLabel>
                <div role="radiogroup" aria-labelledby="cs-cycle-label" className="grid gap-3 sm:grid-cols-2">
                  {HOS_CYCLE_RULES.map((rule) => {
                    const selected = field.value === rule;
                    return (
                      <button
                        key={rule}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => field.onChange(rule)}
                        className={cn(
                          "rounded-lg border p-3 text-left transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                          selected ? "border-primary/40 bg-accent/60" : "hover:bg-muted",
                        )}
                      >
                        <span className="block text-sm font-semibold text-foreground">{HOS_CYCLE_LABELS[rule]}</span>
                        <span className="block text-xs text-muted-foreground">
                          {rule === "us_60_7"
                            ? "Carriers that do not operate every day of the week."
                            : "Carriers operating vehicles every day of the week."}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </Field>
            )}
          />
          <Controller
            name="hosDayStartTime"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid} className="sm:max-w-56">
                <FieldLabel htmlFor="cs-day-start">24-hour period starts at</FieldLabel>
                <Input {...field} id="cs-day-start" type="time" step={60} aria-invalid={fieldState.invalid} />
                <FieldDescription>Home-terminal time. Usually midnight.</FieldDescription>
                {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
              </Field>
            )}
          />
          <FieldSeparator />
          <ToggleField
            control={form.control}
            name="hosRestart34Enabled"
            label="34-hour restart"
            description="A 34+ consecutive hour off-duty period resets the 60/70-hour cycle."
          />
          <ToggleField
            control={form.control}
            name="hosSplitSleeperEnabled"
            label="Split sleeper berth"
            description="Allow 7/3 and 8/2 sleeper-berth pairings to pause the 14-hour window."
          />
          <ToggleField
            control={form.control}
            name="hosAdverseDrivingEnabled"
            label="Adverse driving conditions"
            description="Up to 2 extra driving hours when conditions could not be known before dispatch."
            requiresVerification
          />
          <ToggleField
            control={form.control}
            name="hosShortHaulEnabled"
            label="Short-haul exception (150 air-miles)"
            description="Reserved. The HOS engine reports this exception as not applied."
            requiresVerification
          />
          <ToggleField
            control={form.control}
            name="hosBigDay16hEnabled"
            label="16-hour property-carrying exception"
            description="Reserved. The HOS engine reports this exception as not applied."
            requiresVerification
          />
        </FieldGroup>
      </SettingsSection>

      <SettingsSection
        title="HOS warning thresholds"
        description="Warn dispatch and Safety this many minutes before a limit is reached."
      >
        <div className="grid gap-6 sm:grid-cols-2">
          <NumberInput control={form.control} name="hosWarnDriveMin" label="11-hour driving" unit="min" max={660} />
          <NumberInput control={form.control} name="hosWarnShiftMin" label="14-hour window" unit="min" max={840} />
          <NumberInput control={form.control} name="hosWarnBreakMin" label="30-minute break" unit="min" max={480} />
          <NumberInput control={form.control} name="hosWarnCycleMin" label="60/70-hour cycle" unit="min" max={4200} />
        </div>
      </SettingsSection>

      <SettingsSection title="Compliance alerts" description="When to flag expiring documents and credentials.">
        <FieldGroup>
          <div className="grid gap-6 sm:grid-cols-2">
            <NumberInput control={form.control} name="docExpiryAlertDays" label="Document expiry alert" unit="days" min={1} max={365} />
            <NumberInput control={form.control} name="cdlExpiryAlertDays" label="CDL / medical card alert" unit="days" min={1} max={365} />
          </div>
          <FieldSeparator />
          <ToggleField
            control={form.control}
            name="requireIndependentCorrectionReview"
            label="Independent correction review"
            description="A duty-status correction must be approved by someone other than the requester."
          />
        </FieldGroup>
      </SettingsSection>

      <SettingsSection title="Planning & AI" description="Estimates and assistant features.">
        <FieldGroup>
          <NumberInput
            control={form.control}
            name="planningAvgSpeedMph"
            label="Planning average speed"
            unit="mph"
            min={20}
            max={70}
            step={0.5}
            description="Used only for load-feasibility estimates, never for HOS calculations."
          />
          <FieldSeparator />
          <ToggleField
            control={form.control}
            name="aiEnabled"
            label="AI assistant"
            description="Allow staff to use the AI assistant and document analysis. AI suggestions are never applied automatically."
          />
        </FieldGroup>
      </SettingsSection>

      <div
        className={cn(
          "sticky bottom-4 z-10 ml-auto flex w-fit items-center gap-3 rounded-lg border bg-card/95 p-2 pl-4 shadow-lg backdrop-blur transition-opacity",
          isDirty ? "opacity-100" : "pointer-events-none opacity-0",
        )}
        aria-hidden={!isDirty}
      >
        <span className="text-sm text-muted-foreground">You have unsaved changes</span>
        <Button type="button" variant="ghost" disabled={isSubmitting} onClick={() => form.reset()}>
          Discard
        </Button>
        <Button type="submit" disabled={!isDirty || isSubmitting}>
          {isSubmitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
          Save settings
        </Button>
      </div>
    </form>
  );
}

function TextField({
  control,
  name,
  label,
  ...inputProps
}: {
  control: FormControl;
  name: "companyName" | "usdotNumber" | "mcNumber";
  label: string;
} & Omit<React.ComponentProps<typeof Input>, "name">) {
  const id = `cs-${name}`;
  return (
    <Controller
      name={name}
      control={control}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid}>
          <FieldLabel htmlFor={id}>{label}</FieldLabel>
          <Input {...inputProps} {...field} value={field.value ?? ""} id={id} aria-invalid={fieldState.invalid} />
          {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
        </Field>
      )}
    />
  );
}

function NumberInput({
  control,
  name,
  label,
  unit,
  min = 0,
  max,
  step = 1,
  description,
}: {
  control: FormControl;
  name: NumberField;
  label: string;
  unit: string;
  min?: number;
  max: number;
  step?: number;
  description?: ReactNode;
}) {
  const id = `cs-${name}`;
  return (
    <Controller
      name={name}
      control={control}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid}>
          <FieldLabel htmlFor={id}>{label}</FieldLabel>
          <div className="relative">
            <Input
              id={id}
              type="number"
              inputMode="decimal"
              min={min}
              max={max}
              step={step}
              name={field.name}
              ref={field.ref}
              onBlur={field.onBlur}
              value={Number.isFinite(field.value) ? field.value : ""}
              onChange={(e) => field.onChange(e.target.value === "" ? Number.NaN : e.target.valueAsNumber)}
              className="pr-14 tabular-nums"
              aria-invalid={fieldState.invalid}
            />
            <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">
              {unit}
            </span>
          </div>
          {description ? <FieldDescription>{description}</FieldDescription> : null}
          {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
        </Field>
      )}
    />
  );
}

function ToggleField({
  control,
  name,
  label,
  description,
  requiresVerification = false,
}: {
  control: FormControl;
  name: BoolField;
  label: string;
  description: string;
  requiresVerification?: boolean;
}) {
  const id = `cs-${name}`;
  return (
    <Controller
      name={name}
      control={control}
      render={({ field }) => (
        <Field orientation="horizontal">
          <FieldContent>
            <FieldLabel htmlFor={id} className="flex-wrap">
              {label}
              {requiresVerification ? (
                <Badge variant="outline" className="h-5 gap-1 border-warning/40 bg-warning/10 px-1.5 text-[11px] text-warning">
                  <AlertTriangle className="size-3" aria-hidden />
                  Requires verification
                </Badge>
              ) : null}
            </FieldLabel>
            <FieldDescription>
              {description}
              {requiresVerification
                ? " Confirm with your Safety/compliance lead that your operation qualifies before enabling."
                : null}
            </FieldDescription>
          </FieldContent>
          <Switch id={id} checked={field.value} onCheckedChange={field.onChange} onBlur={field.onBlur} />
        </Field>
      )}
    />
  );
}
