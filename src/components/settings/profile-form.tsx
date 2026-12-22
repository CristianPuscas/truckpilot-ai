"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useT } from "@/i18n/client";
import { applyServerFieldErrors } from "@/lib/validation/form-errors";
import { updateProfileSchema, type UpdateProfileInput } from "@/lib/validation/users";
import { updateMyProfile } from "@/server/actions/profile";
import type { z } from "zod";

type ProfileValues = z.output<typeof updateProfileSchema>;

export function ProfileForm({
  email,
  defaultValues,
}: {
  email: string;
  defaultValues: UpdateProfileInput;
}) {
  const t = useT("settings");
  const form = useForm<UpdateProfileInput, unknown, ProfileValues>({
    resolver: zodResolver(updateProfileSchema),
    defaultValues,
  });

  async function onSubmit() {
    // Send the raw form input; the server re-validates and normalizes it.
    const raw = form.getValues();
    const result = await updateMyProfile(raw);
    if (result.ok) {
      toast.success(t("profile.updated"));
      form.reset(raw);
    } else {
      applyServerFieldErrors(form.setError, result.error, ["fullName", "phone"]);
      toast.error(result.error.message);
    }
  }

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-6">
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="profile-email">{t("profile.email")}</FieldLabel>
          <Input id="profile-email" value={email} readOnly disabled className="bg-muted/60" />
          <FieldDescription>{t("profile.emailHelp")}</FieldDescription>
        </Field>
        <Controller
          name="fullName"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="profile-name">{t("profile.fullName")}</FieldLabel>
              <Input {...field} id="profile-name" autoComplete="name" aria-invalid={fieldState.invalid} />
              {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
            </Field>
          )}
        />
        <Controller
          name="phone"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="profile-phone">{t("profile.phone")}</FieldLabel>
              <Input
                {...field}
                value={field.value ?? ""}
                id="profile-phone"
                type="tel"
                autoComplete="tel"
                placeholder="+1 555-0100"
                aria-invalid={fieldState.invalid}
              />
              <FieldDescription>{t("profile.phoneHelp")}</FieldDescription>
              {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
            </Field>
          )}
        />
      </FieldGroup>
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          disabled={!form.formState.isDirty || form.formState.isSubmitting}
          onClick={() => form.reset()}
        >
          {t("actions.discard")}
        </Button>
        <Button type="submit" disabled={!form.formState.isDirty || form.formState.isSubmitting}>
          {form.formState.isSubmitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
          {t("actions.saveChanges")}
        </Button>
      </div>
    </form>
  );
}
