import "server-only";

import { cache } from "react";

import { requireRole, requireStaff } from "@/lib/auth/session";
import { isAppRole, type AppRole } from "@/lib/auth/roles";
import { createClient } from "@/lib/supabase/server";

export type StaffMember = {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: AppRole;
  isActive: boolean;
  deactivatedAt: string | null;
  lastSignInAt: string | null;
  createdAt: string;
};

const STAFF_COLUMNS =
  "id, email, full_name, phone, role, is_active, deactivated_at, last_sign_in_at, created_at";

function mapStaffRow(row: Record<string, unknown>): StaffMember | null {
  if (!isAppRole(row.role)) return null;
  return {
    id: String(row.id),
    email: String(row.email),
    fullName: String(row.full_name),
    phone: typeof row.phone === "string" ? row.phone : null,
    role: row.role,
    isActive: row.is_active === true,
    deactivatedAt: typeof row.deactivated_at === "string" ? row.deactivated_at : null,
    lastSignInAt: typeof row.last_sign_in_at === "string" ? row.last_sign_in_at : null,
    createdAt: String(row.created_at),
  };
}

/** All staff accounts (admin only). Active first, then by name. */
export async function listStaff(): Promise<StaffMember[]> {
  await requireRole(["admin"]);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select(STAFF_COLUMNS)
    .order("is_active", { ascending: false })
    .order("full_name", { ascending: true });
  if (error) throw new Error(`Failed to load users (${error.code ?? "unknown"})`);
  return (data ?? [])
    .map((row) => mapStaffRow(row as Record<string, unknown>))
    .filter((m): m is StaffMember => m !== null);
}

/** The signed-in user's own profile (any role). Cached per request. */
export const getMyProfile = cache(async (): Promise<StaffMember> => {
  const staff = await requireStaff();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select(STAFF_COLUMNS)
    .eq("id", staff.userId)
    .single();
  if (error) throw new Error(`Failed to load profile (${error.code ?? "unknown"})`);
  const profile = mapStaffRow(data as Record<string, unknown>);
  if (!profile) throw new Error("Profile has an unknown role");
  return profile;
});
