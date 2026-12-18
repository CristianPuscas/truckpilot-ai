"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircle, Info, Loader2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";

import { PasswordInput } from "@/components/settings/password-input";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { loginSchema, type LoginInput } from "@/lib/validation/auth";
import { applyServerFieldErrors } from "@/lib/validation/form-errors";
import { signIn } from "@/server/actions/auth";

type Notice = { tone: "error" | "info"; text: string };

export function LoginForm({ next, notice }: { next?: string; notice?: Notice }) {
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "", next },
  });

  async function onSubmit(values: LoginInput) {
    setFormError(null);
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
  const shownNotice = formError ? null : notice;

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-6">
      {formError ? (
        <Alert variant="destructive">
          <AlertCircle aria-hidden />
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      ) : null}
      {shownNotice ? (
        <Alert variant={shownNotice.tone === "error" ? "destructive" : "default"}>
          {shownNotice.tone === "error" ? <AlertCircle aria-hidden /> : <Info aria-hidden />}
          <AlertDescription>{shownNotice.text}</AlertDescription>
        </Alert>
      ) : null}

      <FieldGroup>
        <Controller
          name="email"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="login-email">Email</FieldLabel>
              <Input
                {...field}
                id="login-email"
                type="email"
                inputMode="email"
                autoComplete="username"
                autoFocus
                placeholder="you@company.com"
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
                <FieldLabel htmlFor="login-password">Password</FieldLabel>
                <Link
                  href="/forgot-password"
                  className="text-xs font-medium text-primary underline-offset-4 hover:underline"
                >
                  Forgot password?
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
        {submitting ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}
