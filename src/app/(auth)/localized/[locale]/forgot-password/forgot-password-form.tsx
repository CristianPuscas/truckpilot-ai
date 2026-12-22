"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, Loader2, MailCheck } from "lucide-react";
import Link from "next/link";
import { useActionState, useState } from "react";
import { Controller, useForm } from "react-hook-form";

import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useT } from "@/i18n/client";
import { forgotPasswordSchema, type ForgotPasswordInput } from "@/lib/validation/auth";
import { requestPasswordReset, requestPasswordResetFormAction } from "@/server/actions/auth";

export function ForgotPasswordForm() {
  const t = useT("auth");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  // No-JS fallback (see requestPasswordResetFormAction): only used if the page never hydrates.
  const [fallbackResult, fallbackAction] = useActionState(requestPasswordResetFormAction, null);
  const form = useForm<ForgotPasswordInput>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: "" },
  });

  async function onSubmit(values: ForgotPasswordInput) {
    setFormError(null);
    const result = await requestPasswordReset(values);
    if (result.ok) setSentTo(values.email.trim());
    else setFormError(result.error.message);
  }

  const sentEmail = sentTo ?? (fallbackResult?.ok ? fallbackResult.data.email : null);
  const shownError = formError ?? (fallbackResult && !fallbackResult.ok ? fallbackResult.error.message : null);

  if (sentEmail) {
    return (
      <div className="space-y-6">
        <div className="flex gap-3 rounded-lg border bg-card p-4 shadow-xs">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
            <MailCheck className="size-[18px]" aria-hidden />
          </span>
          <div className="space-y-1 text-sm" role="status">
            <p className="font-medium text-foreground">{t("forgot.sentTitle")}</p>
            <p className="text-muted-foreground">
              {t.rich("forgot.sentBody", {
                email: sentEmail,
                b: (chunks) => <span className="font-medium text-foreground">{chunks}</span>,
              })}
            </p>
          </div>
        </div>
        <p className="text-sm text-muted-foreground">{t("forgot.noEmail")}</p>
        <Button asChild variant="outline" className="h-10 w-full">
          <Link href="/login">
            <ArrowLeft aria-hidden />
            {t("backToSignIn")}
          </Link>
        </Button>
      </div>
    );
  }

  return (
    // `action` renders method="POST" to the server action, so an unhydrated
    // submit still works and nothing goes into the URL (see login-form.tsx).
    <form action={fallbackAction} onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-6">
      <FieldGroup>
        <Controller
          name="email"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="forgot-email">{t("fields.email")}</FieldLabel>
              <Input
                {...field}
                id="forgot-email"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoFocus
                placeholder={t("fields.emailPlaceholder")}
                className="h-10"
                aria-invalid={fieldState.invalid}
              />
              {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
            </Field>
          )}
        />
      </FieldGroup>
      {shownError ? (
        <p role="alert" className="text-sm text-destructive">
          {shownError}
        </p>
      ) : null}
      <div className="space-y-3">
        <Button type="submit" size="lg" className="h-10 w-full" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
          {t("forgot.submit")}
        </Button>
        <Button asChild variant="ghost" className="h-10 w-full text-muted-foreground">
          <Link href="/login">
            <ArrowLeft aria-hidden />
            {t("backToSignIn")}
          </Link>
        </Button>
      </div>
    </form>
  );
}
