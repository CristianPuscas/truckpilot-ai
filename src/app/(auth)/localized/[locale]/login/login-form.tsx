"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircle, Loader2 } from "lucide-react";
import Link from "next/link";
import { useActionState, useState, type BaseSyntheticEvent, type ReactNode } from "react";
import { Controller, useForm } from "react-hook-form";

import { PasswordInput } from "@/components/settings/password-input";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useT } from "@/i18n/client";
import { loginSchema, type LoginInput } from "@/lib/validation/auth";
import { applyServerFieldErrors } from "@/lib/validation/form-errors";
import { signIn, signInFormAction } from "@/server/actions/auth";

/**
 * Rendered in the page's static shell (not behind a Suspense boundary), so the
 * form is visible and submittable even when JavaScript is disabled.
 * `params` is the streamed part that depends on the URL (`next` hidden input,
 * notice); see page.tsx.
 */
export function LoginForm({ params }: { params?: ReactNode }) {
  const t = useT("auth");
  const [formError, setFormError] = useState<string | null>(null);
  // No-JS fallback (see signInFormAction): only used if the page never hydrates.
  const [fallbackResult, fallbackAction] = useActionState(signInFormAction, null);
  const form = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
  });

  async function onSubmit(values: LoginInput, event?: BaseSyntheticEvent) {
    setFormError(null);
    // `next` arrives as a hidden input in the streamed `params` slot.
    const formEl = event?.target instanceof HTMLFormElement ? event.target : null;
    const nextField = formEl?.elements.namedItem("next");
    const next = nextField instanceof HTMLInputElement && nextField.value ? nextField.value : undefined;
    const result = await signIn({ ...values, next });
    // On success the action redirects and this code is not reached.
    if (result && !result.ok) {
      applyServerFieldErrors(form.setError, result.error, ["email", "password"]);
      setFormError(result.error.message);
      form.resetField("password", { keepError: false });
      form.setFocus("password");
    }
  }

  const submitting = form.formState.isSubmitting;
  const shownError = formError ?? (fallbackResult && !fallbackResult.ok ? fallbackResult.error.message : null);

  return (
    // `action` makes React render method="POST" (multipart) to the server
    // action, so an unhydrated submit never puts the password in the URL.
    // When hydrated, handleSubmit calls preventDefault and the action is skipped.
    <form
      action={fallbackAction}
      onSubmit={form.handleSubmit(onSubmit)}
      noValidate
      // While an error is shown, the URL notice (in `params`) is hidden via CSS.
      data-error={shownError ? "" : undefined}
      className="group/login space-y-6"
    >
      {shownError ? (
        <Alert variant="destructive">
          <AlertCircle aria-hidden />
          <AlertDescription>{shownError}</AlertDescription>
        </Alert>
      ) : null}
      {params}

      <FieldGroup>
        <Controller
          name="email"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="login-email">{t("fields.email")}</FieldLabel>
              <Input
                {...field}
                id="login-email"
                type="email"
                inputMode="email"
                autoComplete="username"
                autoFocus
                placeholder={t("fields.emailPlaceholder")}
                className="h-10"
                aria-invalid={fieldState.invalid}
              />
              {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
            </Field>
          )}
        />
        <Controller
          name="password"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <div className="flex items-center justify-between">
                <FieldLabel htmlFor="login-password">{t("fields.password")}</FieldLabel>
                <Link
                  href="/forgot-password"
                  className="text-xs font-medium text-primary underline-offset-4 hover:underline"
                >
                  {t("login.forgot")}
                </Link>
              </div>
              <PasswordInput
                {...field}
                id="login-password"
                autoComplete="current-password"
                className="h-10"
                aria-invalid={fieldState.invalid}
              />
              {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
            </Field>
          )}
        />
      </FieldGroup>

      <Button type="submit" size="lg" className="h-10 w-full" disabled={submitting}>
        {submitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
        {submitting ? t("login.submitting") : t("login.submit")}
      </Button>
    </form>
  );
}
