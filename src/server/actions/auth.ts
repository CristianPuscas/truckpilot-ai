"use server";

import { redirect } from "next/navigation";

import { logAuditEvent } from "@/lib/auth/audit";
import { mustChangePasswordFromClaims } from "@/lib/auth/claims";
import { TEMPORARY_PASSWORD_PATH } from "@/lib/auth/session";
import { createClient, type ServerSupabaseClient } from "@/lib/supabase/server";
import { fail, ok, validationFailure, type ActionResult } from "@/lib/utils/action-result";
import { safeRedirectPath } from "@/lib/utils/safe-redirect";
import {
  forgotPasswordSchema,
  loginSchema,
  setPasswordSchema,
  type ForgotPasswordInput,
  type LoginInput,
  type SetPasswordInput,
} from "@/lib/validation/auth";
import { appUrl } from "@/server/env";
import { clearMustChangePassword } from "@/server/services/temporary-password";

const INACTIVE_MESSAGE =
  "This account is deactivated or has no access to TruckPilot AI. Contact your administrator.";
const INVALID_CREDENTIALS_MESSAGE = "Incorrect email or password.";

/**
 * Password sign-in. On success redirects (throws) to the sanitized `next`
 * path; on failure returns an ActionResult error.
 */
export async function signIn(input: LoginInput): Promise<ActionResult> {
  const parsed = loginSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const { email, password, next } = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  if (error || !data.user) {
    if (error?.code === "user_banned") return fail("FORBIDDEN", INACTIVE_MESSAGE);
    if (error && error.status === 429) {
      return fail("RULE", "Too many sign-in attempts. Wait a few minutes and try again.");
    }
    if (error && error.code && !["invalid_credentials", "email_not_confirmed"].includes(error.code)) {
      console.warn(`[auth] sign-in failed: ${error.code}`);
    }
    return fail("VALIDATION", INVALID_CREDENTIALS_MESSAGE);
  }

  const userId = data.user.id;
  const { data: profile } = await supabase
    .from("profiles")
    .select("id, is_active, role")
    .eq("id", userId)
    .maybeSingle();

  if (!profile || profile.is_active !== true) {
    await supabase.auth.signOut();
    return fail("FORBIDDEN", INACTIVE_MESSAGE);
  }

  await logAuditEvent(supabase, "auth.sign_in", {
    table: "profiles",
    recordId: userId,
    context: { method: "password" },
  });

  if (mustChangePasswordFromClaims(data.user)) redirect(TEMPORARY_PASSWORD_PATH);
  redirect(safeRedirectPath(next, "/dashboard"));
}

/**
 * Clears `app_metadata.must_change_password` (service role: the user can't
 * write app_metadata), then refreshes the session so the new JWT, and the
 * requireStaff() check that reads it, no longer carry the flag.
 */
async function clearTemporaryPasswordFlag(
  supabase: ServerSupabaseClient,
  userId: string,
): Promise<boolean> {
  const cleared = await clearMustChangePassword(userId);
  if (!cleared.ok) {
    console.warn(`[auth] clearing must_change_password failed: ${cleared.code}`);
    return false;
  }
  const { error: refreshError } = await supabase.auth.refreshSession();
  if (refreshError) {
    console.warn(`[auth] session refresh after password set failed: ${refreshError.code ?? refreshError.status}`);
    return false;
  }
  return true;
}

/** Signs the current user out and returns to the login page. */
export async function signOut(): Promise<void> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (data?.claims?.sub) {
    await logAuditEvent(supabase, "auth.sign_out", { table: "profiles", recordId: data.claims.sub });
  }
  await supabase.auth.signOut();
  redirect("/login");
}

/**
 * Sends a password-reset email. Always returns the same generic success so
 * the response never reveals whether an account exists.
 */
export async function requestPasswordReset(input: ForgotPasswordInput): Promise<ActionResult> {
  const parsed = forgotPasswordSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);

  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: appUrl("/auth/confirm?next=/set-password"),
  });
  if (error) {
    // Logged server-side only; the UI response stays generic.
    console.warn(`[auth] password reset email not sent: ${error.code ?? error.status ?? "error"}`);
  }
  return ok();
}

/**
 * Sets a new password for the signed-in user (after an invite/recovery link,
 * or after signing in with a temporary password). Redirects to the dashboard.
 */
export async function setPassword(input: SetPasswordInput): Promise<ActionResult> {
  const parsed = setPasswordSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);

  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId = claimsData?.claims?.sub;
  if (!userId) {
    return fail("FORBIDDEN", "Your link has expired. Request a new password reset link.");
  }

  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    if (error.code === "same_password") {
      return fail("VALIDATION", "Choose a password different from your current one.", {
        password: ["Choose a password different from your current one."],
      });
    }
    if (error.code === "weak_password") {
      return fail("VALIDATION", "This password is too weak. Choose a longer, less common password.", {
        password: ["This password is too weak."],
      });
    }
    console.warn(`[auth] set password failed: ${error.code ?? error.status}`);
    return fail("UNKNOWN", "Could not update your password. Try again or request a new link.");
  }

  await logAuditEvent(supabase, "auth.password_set", { table: "profiles", recordId: userId });

  if (mustChangePasswordFromClaims(claimsData?.claims)) {
    const cleared = await clearTemporaryPasswordFlag(supabase, userId);
    if (!cleared) {
      return fail("UNKNOWN", "Your password was changed, but we couldn't finish signing you in. Try again.");
    }
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("is_active")
    .eq("id", userId)
    .maybeSingle();
  if (!profile || profile.is_active !== true) {
    await supabase.auth.signOut();
    redirect("/login?error=inactive");
  }
  redirect("/dashboard");
}
