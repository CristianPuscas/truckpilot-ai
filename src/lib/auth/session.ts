import "server-only";

import { redirect, forbidden } from "next/navigation";
import { cache } from "react";

import { DEFAULT_LOCALE, isLocale } from "@/i18n/config";
// Circular at module level only (i18n/server reads getCurrentStaff); both are used at call time.
import { getT } from "@/i18n/server";
import { createClient } from "@/lib/supabase/server";
import { fail, type ActionError } from "@/lib/utils/action-result";

import { mustChangePasswordFromClaims } from "./claims";
import { PERMISSIONS, type Permission } from "./permissions";
import { isAppRole, type AppRole } from "./roles";
import type { StaffSession } from "./types";

export type { StaffSession } from "./types";

/**
 * Data Access Layer for the current staff member (plan §1.2).
 *
 * - Identity comes from `auth.getClaims()` (verifies the JWT). Never trust
 *   `getSession()` on the server.
 * - The profile is read through RLS with the user's own JWT.
 * - Wrapped in React `cache()` so it runs once per request.
 * - With Cache Components, call these only inside a <Suspense> boundary,
 *   in a page/route that is request-time, or in actions/route handlers.
 */

type SessionState =
  | { status: "anonymous" }
  | { status: "no_access"; userId: string } // authenticated, but no active profile
  | { status: "active"; staff: StaffSession; mustChangePassword: boolean };

/** Where a user signed in with a temporary password must go before anything else. */
export const TEMPORARY_PASSWORD_PATH = "/set-password?reason=temporary";

const loadSessionState = cache(async (): Promise<SessionState> => {
  const supabase = await createClient();

  let userId: string | null = null;
  let mustChangePassword = false;
  const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
  if (!claimsError && claimsData?.claims?.sub) {
    userId = claimsData.claims.sub;
    mustChangePassword = mustChangePasswordFromClaims(claimsData.claims);
  } else if (claimsError) {
    // Fallback: verify with the Auth server.
    const { data: userData } = await supabase.auth.getUser();
    userId = userData.user?.id ?? null;
    mustChangePassword = mustChangePasswordFromClaims(userData.user);
  }
  if (!userId) return { status: "anonymous" };

  const { data: profile, error } = await supabase
    .from("profiles")
    .select("id, email, full_name, role, is_active, locale")
    .eq("id", userId)
    .maybeSingle();

  if (error || !profile || profile.is_active !== true || !isAppRole(profile.role)) {
    return { status: "no_access", userId };
  }

  return {
    status: "active",
    staff: {
      userId: String(profile.id),
      email: String(profile.email),
      fullName: String(profile.full_name),
      role: profile.role,
      locale: isLocale(profile.locale) ? profile.locale : DEFAULT_LOCALE,
    },
    mustChangePassword,
  };
});

/** The current active staff member, or null (anonymous, inactive or no profile). Cached per request. */
export async function getCurrentStaff(): Promise<StaffSession | null> {
  const state = await loadSessionState();
  return state.status === "active" ? state.staff : null;
}

/**
 * Requires an active staff member.
 * - anonymous → redirect('/login')
 * - deactivated / no profile → sign out (route handler, which can clear cookies) → /login?error=inactive
 * - signed in with a temporary password → /set-password?reason=temporary
 *   (/set-password itself never calls this, so it stays reachable)
 */
export async function requireStaff(): Promise<StaffSession> {
  const state = await loadSessionState();
  if (state.status === "anonymous") redirect("/login");
  if (state.status === "no_access") redirect("/auth/signout?reason=inactive");
  if (state.mustChangePassword) redirect(TEMPORARY_PASSWORD_PATH);
  return state.staff;
}

/** Renders the forbidden UI when `authInterrupts` is enabled, else redirects to the dashboard. */
export function denyAccess(): never {
  if (process.env.__NEXT_EXPERIMENTAL_AUTH_INTERRUPTS) forbidden();
  redirect("/dashboard?error=forbidden");
}

/** Requires an active staff member whose role is in `roles`; otherwise forbidden. */
export async function requireRole(roles: readonly AppRole[]): Promise<StaffSession> {
  const staff = await requireStaff();
  if (!roles.includes(staff.role)) denyAccess();
  return staff;
}

/** Requires a role that holds permission `p` (see PERMISSIONS). */
export async function requirePermission(p: Permission): Promise<StaffSession> {
  return requireRole(PERMISSIONS[p]);
}

/**
 * For server actions that return ActionResult: never throws or redirects,
 * so the client always receives a serializable FORBIDDEN error.
 * Pass roles, a permission key, or nothing (any active staff).
 */
export async function authorizeAction(
  access?: readonly AppRole[] | Permission,
): Promise<{ ok: true; staff: StaffSession } | { ok: false; error: ActionError }> {
  const state = await loadSessionState();
  if (state.status !== "active") {
    const t = await getT("errors");
    return fail("FORBIDDEN", t("action.sessionExpired"));
  }
  if (state.mustChangePassword) {
    const t = await getT("errors", state.staff.locale);
    return fail("FORBIDDEN", t("action.changePasswordFirst"));
  }
  const roles: readonly AppRole[] | undefined =
    typeof access === "string" ? PERMISSIONS[access] : access;
  if (roles && !roles.includes(state.staff.role)) {
    const t = await getT("errors", state.staff.locale);
    return fail("FORBIDDEN", t("action.forbidden"));
  }
  return { ok: true, staff: state.staff };
}
