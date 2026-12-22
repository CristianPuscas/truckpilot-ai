"use server";

import { revalidatePath } from "next/cache";

import { getT } from "@/i18n/server";
import { logAuditEvent } from "@/lib/auth/audit";
import { authorizeAction } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { fail, ok, validationFailure, type ActionResult } from "@/lib/utils/action-result";
import { dbFailure } from "@/lib/utils/db-errors";
import { changePasswordSchema, type ChangePasswordInput } from "@/lib/validation/auth";
import { updateProfileSchema, type UpdateProfileInput } from "@/lib/validation/users";

/** Updates the signed-in user's own name and phone (any role). */
export async function updateMyProfile(input: UpdateProfileInput): Promise<ActionResult> {
  const auth = await authorizeAction();
  if (!auth.ok) return auth;
  const t = await getT("settings", auth.staff.locale);
  const parsed = updateProfileSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error, t("errors.correctFields"));

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .update({ full_name: parsed.data.fullName, phone: parsed.data.phone })
    .eq("id", auth.staff.userId)
    .select("id");
  if (error) return dbFailure(error);
  if (!data?.length) return fail("FORBIDDEN", t("errors.profileUpdateFailed"));

  // Keep Auth user_metadata in sync for emails/templates (best effort).
  await supabase.auth.updateUser({ data: { full_name: parsed.data.fullName } });

  // The name appears in the app shell (user menu), so refresh the whole layout.
  revalidatePath("/", "layout");
  return ok();
}

/** Changes the signed-in user's password after re-verifying the current one. */
export async function changeMyPassword(input: ChangePasswordInput): Promise<ActionResult> {
  const auth = await authorizeAction();
  if (!auth.ok) return auth;
  const t = await getT("settings", auth.staff.locale);
  const parsed = changePasswordSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error, t("errors.correctFields"));

  const supabase = await createClient();
  const { error: verifyError } = await supabase.auth.signInWithPassword({
    email: auth.staff.email,
    password: parsed.data.currentPassword,
  });
  if (verifyError) {
    return fail("VALIDATION", t("errors.currentPasswordIncorrect"), {
      currentPassword: [t("errors.currentPasswordIncorrect")],
    });
  }

  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    if (error.code === "same_password" || error.code === "weak_password") {
      const message =
        error.code === "same_password" ? t("errors.samePassword") : t("errors.weakPassword");
      return fail("VALIDATION", message, { password: [message] });
    }
    return dbFailure(error);
  }

  await logAuditEvent(supabase, "auth.password_changed", {
    table: "profiles",
    recordId: auth.staff.userId,
  });
  return ok();
}

/**
 * Progressive-enhancement entry point for the change-password form
 * (`useActionState` + `<form action>`): if the page hasn't hydrated, the
 * passwords are POSTed in the request body to this action, never in a URL.
 */
export async function changeMyPasswordFormAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult | null> {
  const text = (key: string) => {
    const value = formData.get(key);
    return typeof value === "string" ? value : "";
  };
  return changeMyPassword({
    currentPassword: text("currentPassword"),
    password: text("password"),
    confirmPassword: text("confirmPassword"),
  });
}
