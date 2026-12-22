"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircle, Loader2 } from "lucide-react";
import { useActionState, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";

import { PasswordInput } from "@/components/settings/password-input";
import { PasswordRequirements } from "@/components/settings/password-requirements";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useT } from "@/i18n/client";
import { setPasswordSchema, type SetPasswordInput } from "@/lib/validation/auth";
import { applyServerFieldErrors } from "@/lib/validation/form-errors";
import { setPassword, setPasswordFormAction } from "@/server/actions/auth";

export function SetPasswordForm({ email }: { email: string | null }) {
  const t = useT("auth");
  const [formError, setFormError] = useState<string | null>(null);
  // No-JS fallback (see setPasswordFormAction): only used if the page never hydrates.
  const [fallbackResult, fallbackAction] = useActionState(setPasswordFormAction, null);
  const form = useForm<SetPasswordInput>({
    resolver: zodResolver(setPasswordSchema),
    defaultValues: { password: "", confirmPassword: "" },
  });
  const password = useWatch({ control: form.control, name: "password" });

  async function onSubmit(values: SetPasswordInput) {
    setFormError(null);
    const result = await setPassword(values);
    if (result && !result.ok) {
      applyServerFieldErrors(form.setError, result.error, ["password", "confirmPassword"]);
      setFormError(result.error.message);
    }
  }

  const shownError = formError ?? (fallbackResult && !fallbackResult.ok ? fallbackResult.error.message : null);

  return (
    // `action` renders method="POST" to the server action: an unhydrated
    // submit never puts the password in the URL (see login-form.tsx).
    <form action={fallbackAction} onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-6">
      {shownError ? (
        <Alert variant="destructive">
          <AlertCircle aria-hidden />
          <AlertDescription>{shownError}</AlertDescription>
        </Alert>
      ) : null}
      <FieldGroup>
        {email ? (
          <Field>
            <FieldLabel htmlFor="set-password-email">{t("setPassword.account")}</FieldLabel>
            <Input id="set-password-email" value={email} readOnly autoComplete="username" className="h-10 bg-muted/60" />
          </Field>
        ) : null}
        <Controller
          name="password"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="set-password-new">{t("fields.newPassword")}</FieldLabel>
              <PasswordInput
                {...field}
                id="set-password-new"
                autoComplete="new-password"
                autoFocus
                className="h-10"
                aria-invalid={fieldState.invalid}
              />
              <PasswordRequirements value={password ?? ""} />
              {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
            </Field>
          )}
        />
        <Controller
          name="confirmPassword"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="set-password-confirm">{t("fields.confirmPassword")}</FieldLabel>
              <PasswordInput
                {...field}
                id="set-password-confirm"
                autoComplete="new-password"
                className="h-10"
                aria-invalid={fieldState.invalid}
              />
              {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
            </Field>
          )}
        />
      </FieldGroup>
      <Button type="submit" size="lg" className="h-10 w-full" disabled={form.formState.isSubmitting}>
        {form.formState.isSubmitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
        {t("setPassword.submit")}
      </Button>
    </form>
  );
}
