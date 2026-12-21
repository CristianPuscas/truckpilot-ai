"use server";

import { revalidatePath } from "next/cache";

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
  const parsed = updateProfileSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .update({ full_name: parsed.data.fullName, phone: parsed.data.phone })
    .eq("id", auth.staff.userId)
    .select("id");
  if (error) return dbFailure(error);
  if (!data?.length) return fail("FORBIDDEN", "Your profile could not be updated. Sign in again.");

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
  const parsed = changePasswordSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);

  const supabase = await createClient();
  const { error: verifyError } = await supabase.auth.signInWithPassword({
    email: auth.staff.email,
    password: parsed.data.currentPassword,
  });
  if (verifyError) {
    return fail("VALIDATION", "Your current password is incorrect.", {
      currentPassword: ["Your current password is incorrect."],
    });
  }

  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    if (error.code === "same_password" || error.code === "weak_password") {
      const message =
        error.code === "same_password"
          ? "Choose a password different from your current one."
          : "This password is too weak.";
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
