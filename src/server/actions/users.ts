"use server";

import { revalidatePath } from "next/cache";

import { logAuditEvent } from "@/lib/auth/audit";
import { authorizeAction } from "@/lib/auth/session";
import type { AppRole } from "@/lib/auth/roles";
import { createAdminClient, type AdminSupabaseClient } from "@/lib/supabase/admin";
import { createClient, type ServerSupabaseClient } from "@/lib/supabase/server";
import { fail, ok, validationFailure, type ActionResult } from "@/lib/utils/action-result";
import { dbFailure, mapDbErrorCode } from "@/lib/utils/db-errors";
import {
  changeRoleSchema,
  createUserWithPasswordSchema,
  inviteUserSchema,
  setUserActiveSchema,
  type ChangeRoleInput,
  type CreateUserWithPasswordInput,
  type InviteUserInput,
  type SetUserActiveInput,
} from "@/lib/validation/users";
import { appUrl } from "@/server/env";

/**
 * Admin user management (plan §1.10). Every action:
 * authorizeAction('users.manage') → zod → guards → Supabase (RLS for profile
 * changes; service role only for Auth admin APIs) → audit → revalidate.
 */

const USERS_PATH = "/settings/users";
/** ~100 years: Supabase has no "ban forever". */
const BAN_FOREVER = "876000h";
const INVITE_REDIRECT_PATH = "/auth/confirm?next=/set-password";

async function emailInUse(supabase: ServerSupabaseClient, email: string): Promise<boolean> {
  const { data } = await supabase.from("profiles").select("id").ilike("email", email).limit(1);
  return Boolean(data && data.length > 0);
}

/** Number of OTHER active admins (excluding `userId`). */
async function otherActiveAdmins(supabase: ServerSupabaseClient, userId: string): Promise<number | null> {
  const { count, error } = await supabase
    .from("profiles")
    .select("id", { count: "exact", head: true })
    .eq("role", "admin")
    .eq("is_active", true)
    .neq("id", userId);
  return error ? null : (count ?? 0);
}

/** After an Auth user exists: set role in app_metadata and activate the profile. */
async function activateProfile(
  admin: AdminSupabaseClient,
  userId: string,
  role: AppRole,
  fullName: string,
): Promise<{ ok: true } | { ok: false; error: unknown }> {
  const { error: metaError } = await admin.auth.admin.updateUserById(userId, {
    app_metadata: { app_role: role },
  });
  if (metaError) return { ok: false, error: metaError };
  const { error } = await admin
    .from("profiles")
    .update({ role, is_active: true, full_name: fullName })
    .eq("id", userId);
  if (error) return { ok: false, error };
  return { ok: true };
}

export type InviteUserResult = { userId: string; inviteLink: string | null };

/**
 * Invites a staff member.
 * - delivery "email": Supabase sends the invite email (requires SMTP).
 * - delivery "link": no email is sent; returns a one-time invite link the
 *   admin shares through a trusted channel (for environments without SMTP).
 */
export async function inviteUser(
  input: InviteUserInput & { delivery?: "email" | "link" },
): Promise<ActionResult<InviteUserResult>> {
  const auth = await authorizeAction("users.manage");
  if (!auth.ok) return auth;
  const parsed = inviteUserSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const { email, fullName, role } = parsed.data;
  const delivery = input.delivery === "link" ? "link" : "email";

  const supabase = await createClient();
  if (await emailInUse(supabase, email)) {
    return fail("CONFLICT", "A user with this email already exists.", {
      email: ["A user with this email already exists."],
    });
  }

  const admin = createAdminClient();
  const redirectTo = appUrl(INVITE_REDIRECT_PATH);
  let userId: string;
  let inviteLink: string | null = null;

  if (delivery === "email") {
    const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
      data: { full_name: fullName },
      redirectTo,
    });
    if (error || !data.user) {
      const code = mapDbErrorCode(error);
      if (code === "CONFLICT") return fail("CONFLICT", "A user with this email already exists.");
      console.warn(`[users] invite email failed: ${error?.code ?? error?.status ?? "unknown"}`);
      return fail(
        "UNKNOWN",
        "The invitation email could not be sent. Email delivery may not be configured: use “Copy invite link” or “Temporary password” instead.",
      );
    }
    userId = data.user.id;
  } else {
    const { data, error } = await admin.auth.admin.generateLink({
      type: "invite",
      email,
      options: { data: { full_name: fullName }, redirectTo },
    });
    if (error || !data.user || !data.properties?.hashed_token) {
      const code = mapDbErrorCode(error);
      if (code === "CONFLICT") return fail("CONFLICT", "A user with this email already exists.");
      console.warn(`[users] invite link failed: ${error?.code ?? error?.status ?? "unknown"}`);
      return fail("UNKNOWN", "Could not create the invitation. Try again.");
    }
    userId = data.user.id;
    const params = new URLSearchParams({
      token_hash: data.properties.hashed_token,
      type: "invite",
      next: "/set-password",
    });
    inviteLink = appUrl(`/auth/confirm?${params.toString()}`);
  }

  const activated = await activateProfile(admin, userId, role, fullName);
  if (!activated.ok) {
    console.warn("[users] invited user created but profile not activated", activated.error);
    return dbFailure(activated.error);
  }

  await logAuditEvent(supabase, "user.invited", {
    table: "profiles",
    recordId: userId,
    context: { role, delivery },
  });
  revalidatePath(USERS_PATH);
  return ok({ userId, inviteLink });
}

/**
 * Creates a staff member with a temporary password (no email needed).
 * The user must choose a new password at first sign-in.
 */
export async function createUserWithPassword(
  input: CreateUserWithPasswordInput,
): Promise<ActionResult<{ userId: string }>> {
  const auth = await authorizeAction("users.manage");
  if (!auth.ok) return auth;
  const parsed = createUserWithPasswordSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const { email, fullName, role, temporaryPassword } = parsed.data;

  const supabase = await createClient();
  if (await emailInUse(supabase, email)) {
    return fail("CONFLICT", "A user with this email already exists.", {
      email: ["A user with this email already exists."],
    });
  }

  const admin = createAdminClient();
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: temporaryPassword,
    email_confirm: true,
    // app_metadata (service-role only): the user can't clear it; requireStaff() enforces it.
    app_metadata: { app_role: role, must_change_password: true },
    user_metadata: { full_name: fullName },
  });
  if (error || !data.user) {
    const code = mapDbErrorCode(error);
    if (code === "CONFLICT") return fail("CONFLICT", "A user with this email already exists.");
    if (error?.code === "weak_password") {
      return fail("VALIDATION", "The temporary password is too weak.", {
        temporaryPassword: ["The temporary password is too weak."],
      });
    }
    console.warn(`[users] create user failed: ${error?.code ?? error?.status ?? "unknown"}`);
    return fail("UNKNOWN", "Could not create the user. Try again.");
  }

  const activated = await activateProfile(admin, data.user.id, role, fullName);
  if (!activated.ok) return dbFailure(activated.error);

  await logAuditEvent(supabase, "user.created", {
    table: "profiles",
    recordId: data.user.id,
    context: { role, method: "temporary_password" },
  });
  revalidatePath(USERS_PATH);
  return ok({ userId: data.user.id });
}

/** Changes another user's role. Admins cannot change their own role or remove the last admin. */
export async function changeUserRole(input: ChangeRoleInput): Promise<ActionResult> {
  const auth = await authorizeAction("users.manage");
  if (!auth.ok) return auth;
  const parsed = changeRoleSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const { userId, role } = parsed.data;

  if (userId === auth.staff.userId) {
    return fail("RULE", "You can't change your own role. Ask another admin.");
  }

  const supabase = await createClient();
  const { data: target, error: targetError } = await supabase
    .from("profiles")
    .select("id, role, is_active")
    .eq("id", userId)
    .maybeSingle();
  if (targetError) return dbFailure(targetError);
  if (!target) return fail("NOT_FOUND", "User not found.");
  if (target.role === role) return ok();

  if (target.role === "admin" && target.is_active === true) {
    const others = await otherActiveAdmins(supabase, userId);
    if (others === null) return fail("UNKNOWN", "Could not verify the remaining admins. Try again.");
    if (others === 0) return fail("RULE", "This is the last active admin. Promote another admin first.");
  }

  // User-scoped client: RLS + app.guard_profile_update + audit trigger record the actor.
  const { data: updated, error } = await supabase.from("profiles").update({ role }).eq("id", userId).select("id");
  if (error) return dbFailure(error);
  if (!updated?.length) return fail("FORBIDDEN", "You don't have permission to change this user's role.");

  // Keep Auth app_metadata in sync (informational; the profile row is the source of truth).
  const admin = createAdminClient();
  const { error: metaError } = await admin.auth.admin.updateUserById(userId, {
    app_metadata: { app_role: role },
  });
  if (metaError) console.warn(`[users] app_metadata role sync failed: ${metaError.code ?? metaError.status}`);

  await logAuditEvent(supabase, "user.role_changed", {
    table: "profiles",
    recordId: userId,
    context: { from: target.role, to: role },
  });
  revalidatePath(USERS_PATH);
  return ok();
}

/**
 * Deactivates (bans + cuts data access via RLS) or reactivates a user.
 * Admins cannot deactivate themselves or the last active admin.
 */
export async function setUserActive(input: SetUserActiveInput): Promise<ActionResult> {
  const auth = await authorizeAction("users.manage");
  if (!auth.ok) return auth;
  const parsed = setUserActiveSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const { userId, active } = parsed.data;

  if (userId === auth.staff.userId && !active) {
    return fail("RULE", "You can't deactivate your own account.");
  }

  const supabase = await createClient();
  const { data: target, error: targetError } = await supabase
    .from("profiles")
    .select("id, role, is_active")
    .eq("id", userId)
    .maybeSingle();
  if (targetError) return dbFailure(targetError);
  if (!target) return fail("NOT_FOUND", "User not found.");
  if (target.is_active === active) return ok();

  if (!active && target.role === "admin") {
    const others = await otherActiveAdmins(supabase, userId);
    if (others === null) return fail("UNKNOWN", "Could not verify the remaining admins. Try again.");
    if (others === 0) return fail("RULE", "This is the last active admin and can't be deactivated.");
  }

  const admin = createAdminClient();

  if (active) {
    // Lift the ban first so the user can sign in as soon as the profile is active.
    const { error: banError } = await admin.auth.admin.updateUserById(userId, { ban_duration: "none" });
    if (banError) return dbFailure(banError);
    const { data: updated, error } = await supabase
      .from("profiles")
      .update({ is_active: true })
      .eq("id", userId)
      .select("id");
    if (error) return dbFailure(error);
    if (!updated?.length) return fail("FORBIDDEN", "You don't have permission to reactivate this user.");
  } else {
    // Profile first: RLS cuts data access immediately, even for still-valid JWTs.
    const { data: updated, error } = await supabase
      .from("profiles")
      .update({ is_active: false })
      .eq("id", userId)
      .select("id");
    if (error) return dbFailure(error);
    if (!updated?.length) return fail("FORBIDDEN", "You don't have permission to deactivate this user.");
    // Then ban in Auth: blocks new sign-ins and token refreshes (revokes sessions).
    const { error: banError } = await admin.auth.admin.updateUserById(userId, {
      ban_duration: BAN_FOREVER,
    });
    if (banError) {
      console.warn(`[users] deactivated profile but ban failed: ${banError.code ?? banError.status}`);
      return fail(
        "UNKNOWN",
        "The user was deactivated and has no data access, but their sign-in could not be blocked. Try again.",
      );
    }
  }

  await logAuditEvent(supabase, active ? "user.reactivated" : "user.deactivated", {
    table: "profiles",
    recordId: userId,
  });
  revalidatePath(USERS_PATH);
  return ok();
}
