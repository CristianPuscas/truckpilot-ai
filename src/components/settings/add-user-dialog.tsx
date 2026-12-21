"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Check, Copy, KeyRound, Link2, Loader2, Mail, UserPlus } from "lucide-react";
import { useState } from "react";
import { Controller, useForm, type Control } from "react-hook-form";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { APP_ROLES, ROLE_DESCRIPTIONS, ROLE_LABELS } from "@/lib/auth/roles";
import { applyServerFieldErrors } from "@/lib/validation/form-errors";
import {
  createUserWithPasswordSchema,
  inviteUserSchema,
  type CreateUserWithPasswordInput,
} from "@/lib/validation/users";
import { createUserWithPassword, inviteUser } from "@/server/actions/users";
import { z } from "zod";

import { PasswordInput } from "./password-input";

type Mode = "email" | "link" | "password";

const MODES: { value: Mode; label: string; icon: typeof Mail; help: string }[] = [
  {
    value: "email",
    label: "Email invite",
    icon: Mail,
    help: "Sends an invitation email. The user sets their own password from the link.",
  },
  {
    value: "link",
    label: "Invite link",
    icon: Link2,
    help: "No email is sent. Copy a one-time invite link and share it through a trusted channel.",
  },
  {
    value: "password",
    label: "Temporary password",
    icon: KeyRound,
    help: "For environments without email. The user must choose a new password at first sign-in.",
  },
];

const inviteFormSchema = inviteUserSchema.extend({ temporaryPassword: z.string() });

const DEFAULTS: CreateUserWithPasswordInput = { email: "", fullName: "", role: "dispatcher", temporaryPassword: "" };

export function AddUserDialog() {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("email");
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const form = useForm<CreateUserWithPasswordInput, unknown, CreateUserWithPasswordInput>({
    // The temporary password is only validated in "password" mode.
    resolver: zodResolver(mode === "password" ? createUserWithPasswordSchema : inviteFormSchema),
    defaultValues: DEFAULTS,
  });

  function reset() {
    form.reset(DEFAULTS);
    setInviteLink(null);
    setCopied(false);
    setMode("email");
  }

  async function onSubmit() {
    const values = form.getValues();
    if (mode === "password") {
      const result = await createUserWithPassword(values);
      if (!result.ok) {
        if (!applyServerFieldErrors(form.setError, result.error, ["email", "fullName", "role", "temporaryPassword"])) {
          toast.error(result.error.message);
        }
        return;
      }
      toast.success(`${values.fullName} was added`, {
        description: "Share the temporary password securely. They'll choose a new one at first sign-in.",
      });
      setOpen(false);
      reset();
      return;
    }

    const result = await inviteUser({
      email: values.email,
      fullName: values.fullName,
      role: values.role,
      delivery: mode,
    });
    if (!result.ok) {
      if (!applyServerFieldErrors(form.setError, result.error, ["email", "fullName", "role"])) {
        toast.error(result.error.message);
      }
      return;
    }
    if (mode === "link" && result.data.inviteLink) {
      setInviteLink(result.data.inviteLink);
      toast.success(`Invitation created for ${values.fullName}`);
      return;
    }
    toast.success(`Invitation sent to ${values.email}`);
    setOpen(false);
    reset();
  }

  async function copyLink() {
    if (!inviteLink) return;
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopied(true);
      toast.success("Invite link copied");
    } catch {
      toast.error("Copy failed. Select the link and copy it manually.");
    }
  }

  const active = MODES.find((m) => m.value === mode)!;
  const submitting = form.formState.isSubmitting;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (submitting) return;
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button>
          <UserPlus aria-hidden />
          Add user
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{inviteLink ? "Share the invite link" : "Add a staff member"}</DialogTitle>
          <DialogDescription>
            {inviteLink
              ? "This link signs the user in once so they can set a password. Treat it like a password."
              : "Drivers are records, not users. Only add admins, dispatchers and Safety staff."}
          </DialogDescription>
        </DialogHeader>

        {inviteLink ? (
          <div className="space-y-4">
            <Field>
              <FieldLabel htmlFor="invite-link">Invite link</FieldLabel>
              <div className="flex gap-2">
                <Input
                  id="invite-link"
                  readOnly
                  value={inviteLink}
                  className="font-mono text-xs"
                  onFocus={(e) => e.currentTarget.select()}
                />
                <Button type="button" variant="outline" onClick={copyLink} aria-label="Copy invite link">
                  {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                  {copied ? "Copied" : "Copy"}
                </Button>
              </div>
              <FieldDescription>The link expires after first use or after the configured OTP lifetime.</FieldDescription>
            </Field>
            <DialogFooter>
              <Button
                type="button"
                onClick={() => {
                  setOpen(false);
                  reset();
                }}
              >
                Done
              </Button>
            </DialogFooter>
          </div>
        ) : (
          // Only rendered after hydration (dialog content), so there is no
          // no-JS path; method="post" still guarantees a native submit can
          // never put the temporary password in the URL.
          <form method="post" onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-5">
            <Tabs value={mode} onValueChange={(v) => setMode(v as Mode)}>
              <TabsList className="w-full">
                {MODES.map(({ value, label, icon: Icon }) => (
                  <TabsTrigger key={value} value={value} className="flex-1">
                    <Icon aria-hidden />
                    {label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            <p className="-mt-2 text-xs text-muted-foreground">{active.help}</p>

            <FieldGroup>
              <div className="grid gap-5 sm:grid-cols-2">
                <Controller
                  name="fullName"
                  control={form.control}
                  render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                      <FieldLabel htmlFor="add-user-name">Full name</FieldLabel>
                      <Input {...field} id="add-user-name" autoComplete="off" aria-invalid={fieldState.invalid} />
                      {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
                    </Field>
                  )}
                />
                <Controller
                  name="email"
                  control={form.control}
                  render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                      <FieldLabel htmlFor="add-user-email">Work email</FieldLabel>
                      <Input
                        {...field}
                        id="add-user-email"
                        type="email"
                        autoComplete="off"
                        aria-invalid={fieldState.invalid}
                      />
                      {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
                    </Field>
                  )}
                />
              </div>
              <RoleField control={form.control} />
              {mode === "password" ? (
                <Controller
                  name="temporaryPassword"
                  control={form.control}
                  render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                      <FieldLabel htmlFor="add-user-password">Temporary password</FieldLabel>
                      <PasswordInput
                        {...field}
                        id="add-user-password"
                        autoComplete="new-password"
                        aria-invalid={fieldState.invalid}
                      />
                      <FieldDescription>At least 12 characters with letters and numbers or symbols.</FieldDescription>
                      {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
                    </Field>
                  )}
                />
              ) : null}
            </FieldGroup>

            {mode === "email" ? (
              <Alert>
                <Mail aria-hidden />
                <AlertTitle>Requires email delivery</AlertTitle>
                <AlertDescription>
                  If SMTP is not configured for this environment, use an invite link or a temporary password.
                </AlertDescription>
              </Alert>
            ) : null}

            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                disabled={submitting}
                onClick={() => {
                  setOpen(false);
                  reset();
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
                {mode === "email" ? "Send invitation" : mode === "link" ? "Create invite link" : "Create user"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function RoleField({
  control,
}: {
  control: Control<CreateUserWithPasswordInput, unknown, CreateUserWithPasswordInput>;
}) {
  return (
    <Controller
      name="role"
      control={control}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid}>
          <FieldLabel htmlFor="add-user-role">Role</FieldLabel>
          <Select value={field.value} onValueChange={field.onChange}>
            <SelectTrigger id="add-user-role" className="w-full" aria-invalid={fieldState.invalid}>
              <SelectValue placeholder="Choose a role" />
            </SelectTrigger>
            <SelectContent>
              {APP_ROLES.map((role) => (
                <SelectItem key={role} value={role}>
                  {ROLE_LABELS[role]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldDescription>{ROLE_DESCRIPTIONS[field.value]}</FieldDescription>
          {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
        </Field>
      )}
    />
  );
}
