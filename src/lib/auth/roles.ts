/**
 * Staff roles. Mirrors the Postgres enum `public.app_role`.
 * Drivers are records only and never log in, so they are not a role.
 * Isomorphic: safe to import from client and server code.
 */
export const APP_ROLES = ["admin", "dispatcher", "safety"] as const;

export type AppRole = (typeof APP_ROLES)[number];

export const ROLE_LABELS: Record<AppRole, string> = {
  admin: "Admin",
  dispatcher: "Dispatcher",
  safety: "Safety",
};

export const ROLE_DESCRIPTIONS: Record<AppRole, string> = {
  admin: "Full access, including users and company settings.",
  dispatcher: "Fleet, assignments and loads. Read access to drivers and HOS.",
  safety: "Drivers, duty-status logs, corrections, documents and violations.",
};

export function isAppRole(value: unknown): value is AppRole {
  return typeof value === "string" && (APP_ROLES as readonly string[]).includes(value);
}

export function roleLabel(role: AppRole): string {
  return ROLE_LABELS[role];
}
