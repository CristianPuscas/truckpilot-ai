import type { AppRole } from "./roles";

/**
 * The single permission map used by navigation, pages and server actions
 * (plan §6.6). RLS in the database is the second, independent line of defense;
 * pgTAP tests assert that this map and the RLS matrix agree.
 * Isomorphic: safe to import from client components (for UI hiding only).
 */
export const PERMISSIONS = {
  "users.manage": ["admin"],
  "settings.manage": ["admin"],
  "drivers.write": ["admin", "safety"],
  "drivers.delete": ["admin"],
  "fleet.write": ["admin", "dispatcher"],
  "fleet.delete": ["admin"],
  "assignments.write": ["admin", "dispatcher"],
  "loads.write": ["admin", "dispatcher"],
  "loads.reopen": ["admin"],
  "duty_events.write": ["admin", "safety"],
  "corrections.request": ["admin", "dispatcher", "safety"],
  "corrections.review": ["admin", "safety"],
  "documents.upload": ["admin", "dispatcher", "safety"],
  "documents.review": ["admin", "safety"],
  "documents.delete": ["admin"],
  "violations.manage": ["admin", "safety"],
  "safety.access": ["admin", "safety"],
  "audit.read": ["admin", "safety"],
  "reports.financial": ["admin", "dispatcher"],
  "reports.compliance": ["admin", "safety"],
  "reports.operations": ["admin", "dispatcher", "safety"],
  "ai.use": ["admin", "dispatcher", "safety"],
} as const satisfies Record<string, readonly AppRole[]>;

export type Permission = keyof typeof PERMISSIONS;

export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as Permission[];

export function can(role: AppRole | null | undefined, p: Permission): boolean {
  if (!role) return false;
  return (PERMISSIONS[p] as readonly AppRole[]).includes(role);
}

/** Roles that hold permission `p`. */
export function rolesFor(p: Permission): readonly AppRole[] {
  return PERMISSIONS[p];
}

/** True when `role` holds every listed permission. */
export function canAll(role: AppRole | null | undefined, ps: readonly Permission[]): boolean {
  return ps.every((p) => can(role, p));
}

/** True when `role` holds at least one listed permission. */
export function canAny(role: AppRole | null | undefined, ps: readonly Permission[]): boolean {
  return ps.some((p) => can(role, p));
}
