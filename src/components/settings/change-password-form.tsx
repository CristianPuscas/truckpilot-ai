"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { useActionState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { useT } from "@/i18n/client";
import { changePasswordSchema, type ChangePasswordInput } from "@/lib/validation/auth";
import { applyServerFieldErrors } from "@/lib/validation/form-errors";
import { changeMyPassword, changeMyPasswordFormAction } from "@/server/actions/profile";

import { PasswordInput } from "./password-input";
import { PasswordRequirements } from "./password-requirements";

const EMPTY: ChangePasswordInput = { currentPassword: "", password: "", confirmPassword: "" };

export function ChangePasswordForm() {
  // No-JS fallback (see changeMyPasswordFormAction): only used if the page never hydrates.
  const [fallbackResult, fallbackAction] = useActionState(changeMyPasswordFormAction, null);
  const t = useT("settings");
  const form = useForm<ChangePasswordInput>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: EMPTY,
  });
  const password = useWatch({ control: form.control, name: "password" });

  async function onSubmit(values: ChangePasswordInput) {
    const result = await changeMyPassword(values);
    if (result.ok) {
      toast.success(t("password.changed"));
      form.reset(EMPTY);
    } else {
      const applied = applyServerFieldErrors(form.setError, result.error, [
        "currentPassword",
        "password",
        "confirmPassword",
      ]);
      if (!applied) toast.error(result.error.message);
    }
  }

  return (
    // `action` renders method="POST" to the server action: an unhydrated
    // submit never puts passwords in the URL (see login-form.tsx).
    <form action={fallbackAction} onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-6">
      {fallbackResult ? (
        <p role={fallbackResult.ok ? "status" : "alert"} className={fallbackResult.ok ? "text-sm text-foreground" : "text-sm text-destructive"}>
          {fallbackResult.ok ? t("password.changed") : fallbackResult.error.message}
        </p>
      ) : null}
      <FieldGroup>
        <Controller
          name="currentPassword"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="pw-current">{t("password.current")}</FieldLabel>
              <PasswordInput {...field} id="pw-current" autoComplete="current-password" aria-invalid={fieldState.invalid} />
              {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
            </Field>
          )}
        />
        <div className="grid gap-6 md:grid-cols-2">
          <Controller
            name="password"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="pw-new">{t("password.new")}</FieldLabel>
                <PasswordInput {...field} id="pw-new" autoComplete="new-password" aria-invalid={fieldState.invalid} />
                {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
              </Field>
            )}
          />
          <Controller
            name="confirmPassword"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="pw-confirm">{t("password.confirm")}</FieldLabel>
                <PasswordInput {...field} id="pw-confirm" autoComplete="new-password" aria-invalid={fieldState.invalid} />
                {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
              </Field>
            )}
          />
        </div>
        <PasswordRequirements value={password ?? ""} />
      </FieldGroup>
      <div className="flex justify-end">
        <Button type="submit" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
          {t("password.submit")}
        </Button>
      </div>
    </form>
  );
}
