import { isAppRole, type AppRole } from "./roles";

/**
 * Readers for verified Supabase JWT claims (or an Auth `User`). Only
 * `app_metadata` is used: it is writable solely with the service role, while
 * `user_metadata` is user-editable and never trusted. Isomorphic and pure.
 */

function appMetadataOf(claims: unknown): Record<string, unknown> | null {
  if (!claims || typeof claims !== "object") return null;
  const appMetadata = (claims as { app_metadata?: unknown }).app_metadata;
  if (!appMetadata || typeof appMetadata !== "object") return null;
  return appMetadata as Record<string, unknown>;
}

/**
 * `app_metadata.app_role`, or null. Informational only (used by the Proxy for
 * the HTTP status of denied pages); the DB profile is the source of truth.
 */
export function appRoleFromClaims(claims: unknown): AppRole | null {
  const role = appMetadataOf(claims)?.app_role;
  return isAppRole(role) ? role : null;
}

/**
 * `app_metadata.must_change_password`: set when an admin creates the user with
 * a temporary password, cleared (service role) after the user sets their own.
 */
export function mustChangePasswordFromClaims(claims: unknown): boolean {
  return appMetadataOf(claims)?.must_change_password === true;
}
