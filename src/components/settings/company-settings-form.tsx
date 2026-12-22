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
import { useT } from "@/i18n/client";
import { cn } from "@/lib/utils";
import { applyServerFieldErrors } from "@/lib/validation/form-errors";
import {
  companySettingsSchema,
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
  const t = useT("settings");
  const form = useForm<CompanySettingsInput, unknown, CompanySettingsValues>({
    resolver: zodResolver(companySettingsSchema),
    defaultValues,
  });

  async function onSubmit() {
    const raw = form.getValues();
    const result = await updateCompanySettings(raw);
    if (result.ok) {
      toast.success(t("company.saved"));
      form.reset(raw);
    } else {
      applyServerFieldErrors(form.setError, result.error, ALL_FIELDS);
      toast.error(result.error.message);
    }
  }

  const { isDirty, isSubmitting } = form.formState;

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-10 pb-24">
      <SettingsSection title={t("company.identity.title")} description={t("company.identity.description")}>
        <FieldGroup>
          <TextField
            control={form.control}
            name="companyName"
            label={t("company.identity.name")}
            autoComplete="organization"
          />
          <div className="grid gap-6 sm:grid-cols-2">
            <TextField
              control={form.control}
              name="usdotNumber"
              label={t("company.identity.usdot")}
              inputMode="numeric"
              placeholder={t("company.identity.usdotPlaceholder")}
            />
            <TextField
              control={form.control}
              name="mcNumber"
              label={t("company.identity.mc")}
              placeholder={t("company.identity.mcPlaceholder")}
            />
          </div>
        </FieldGroup>
      </SettingsSection>

      <SettingsSection title={t("company.terminal.title")} description={t("company.terminal.description")}>
        <FieldGroup>
          <Controller
            name="homeTerminalTimezone"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="cs-timezone">{t("company.terminal.timezone")}</FieldLabel>
                <TimezoneCombobox id="cs-timezone" value={field.value} onChange={field.onChange} invalid={fieldState.invalid} />
                <FieldDescription>{t("company.terminal.timezoneHelp")}</FieldDescription>
                {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
              </Field>
            )}
          />
          <Controller
            name="homeTerminalAddress"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="cs-address">{t("company.terminal.address")}</FieldLabel>
                <Textarea {...field} value={field.value ?? ""} id="cs-address" rows={2} aria-invalid={fieldState.invalid} />
                {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
              </Field>
            )}
          />
        </FieldGroup>
      </SettingsSection>

      <SettingsSection title={t("company.hos.title")} description={t("company.hos.description")}>
        <FieldGroup>
          <Controller
            name="hosCycleRule"
            control={form.control}
            render={({ field }) => (
              <Field>
                <FieldLabel id="cs-cycle-label">{t("company.hos.cycle")}</FieldLabel>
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
                        <span className="block text-sm font-semibold text-foreground">
                          {t(`company.hos.cycles.${rule}.label`)}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {t(`company.hos.cycles.${rule}.description`)}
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
                <FieldLabel htmlFor="cs-day-start">{t("company.hos.dayStart")}</FieldLabel>
                <Input {...field} id="cs-day-start" type="time" step={60} aria-invalid={fieldState.invalid} />
                <FieldDescription>{t("company.hos.dayStartHelp")}</FieldDescription>
                {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
              </Field>
            )}
          />
          <FieldSeparator />
          <ToggleField
            control={form.control}
            name="hosRestart34Enabled"
            label={t("company.hos.restart34")}
            description={t("company.hos.restart34Help")}
          />
          <ToggleField
            control={form.control}
            name="hosSplitSleeperEnabled"
            label={t("company.hos.splitSleeper")}
            description={t("company.hos.splitSleeperHelp")}
          />
          <ToggleField
            control={form.control}
            name="hosAdverseDrivingEnabled"
            label={t("company.hos.adverse")}
            description={t("company.hos.adverseHelp")}
            requiresVerification
          />
          <ToggleField
            control={form.control}
            name="hosShortHaulEnabled"
            label={t("company.hos.shortHaul")}
            description={t("company.hos.reservedHelp")}
            requiresVerification
          />
          <ToggleField
            control={form.control}
            name="hosBigDay16hEnabled"
            label={t("company.hos.bigDay")}
            description={t("company.hos.reservedHelp")}
            requiresVerification
          />
        </FieldGroup>
      </SettingsSection>

      <SettingsSection title={t("company.thresholds.title")} description={t("company.thresholds.description")}>
        <div className="grid gap-6 sm:grid-cols-2">
          <NumberInput control={form.control} name="hosWarnDriveMin" label={t("company.thresholds.drive")} unit={t("units.min")} max={660} />
          <NumberInput control={form.control} name="hosWarnShiftMin" label={t("company.thresholds.shift")} unit={t("units.min")} max={840} />
          <NumberInput control={form.control} name="hosWarnBreakMin" label={t("company.thresholds.break")} unit={t("units.min")} max={480} />
          <NumberInput control={form.control} name="hosWarnCycleMin" label={t("company.thresholds.cycle")} unit={t("units.min")} max={4200} />
        </div>
      </SettingsSection>

      <SettingsSection title={t("company.alerts.title")} description={t("company.alerts.description")}>
        <FieldGroup>
          <div className="grid gap-6 sm:grid-cols-2">
            <NumberInput
              control={form.control}
              name="docExpiryAlertDays"
              label={t("company.alerts.documents")}
              unit={t("units.days")}
              min={1}
              max={365}
            />
            <NumberInput
              control={form.control}
              name="cdlExpiryAlertDays"
              label={t("company.alerts.cdl")}
              unit={t("units.days")}
              min={1}
              max={365}
            />
          </div>
          <FieldSeparator />
          <ToggleField
            control={form.control}
            name="requireIndependentCorrectionReview"
            label={t("company.alerts.independentReview")}
            description={t("company.alerts.independentReviewHelp")}
          />
        </FieldGroup>
      </SettingsSection>

      <SettingsSection title={t("company.planning.title")} description={t("company.planning.description")}>
        <FieldGroup>
          <NumberInput
            control={form.control}
            name="planningAvgSpeedMph"
            label={t("company.planning.speed")}
            unit={t("units.mph")}
            min={20}
            max={70}
            step={0.5}
            description={t("company.planning.speedHelp")}
          />
          <FieldSeparator />
          <ToggleField
            control={form.control}
            name="aiEnabled"
            label={t("company.planning.ai")}
            description={t("company.planning.aiHelp")}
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
        <span className="text-sm text-muted-foreground">{t("company.unsaved")}</span>
        <Button type="button" variant="ghost" disabled={isSubmitting} onClick={() => form.reset()}>
          {t("actions.discard")}
        </Button>
        <Button type="submit" disabled={!isDirty || isSubmitting}>
          {isSubmitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
          {t("company.save")}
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
  const t = useT("settings");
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
                  {t("company.requiresVerification")}
                </Badge>
              ) : null}
            </FieldLabel>
            <FieldDescription>
              {description}
              {requiresVerification ? ` ${t("company.verificationHelp")}` : null}
            </FieldDescription>
          </FieldContent>
          <Switch id={id} checked={field.value} onCheckedChange={field.onChange} onBlur={field.onBlur} />
        </Field>
      )}
    />
  );
}
