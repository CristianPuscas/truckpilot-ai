import type { Metadata } from "next";

import { rolesForRoute } from "@/components/layout/nav-config";
import { AddUserDialog } from "@/components/settings/add-user-dialog";
import { UsersTable, type UserRow } from "@/components/settings/users-table";
import { requireRole } from "@/lib/auth/session";
import { getCompanySettings } from "@/server/queries/settings";
import { listStaff } from "@/server/queries/users";

import { formatDate, formatTimestamp } from "../_format";

export const metadata: Metadata = { title: "Users · Settings" };

export default async function UsersSettingsPage() {
  const staff = await requireRole(rolesForRoute("/settings/users"));
  const [members, settings] = await Promise.all([listStaff(), getCompanySettings()]);
  const tz = settings?.homeTerminalTimezone ?? "America/Chicago";

  const rows: UserRow[] = members.map((m) => ({
    id: m.id,
    email: m.email,
    fullName: m.fullName,
    phone: m.phone,
    role: m.role,
    isActive: m.isActive,
    lastSignInLabel: formatTimestamp(m.lastSignInAt, tz),
    createdLabel: formatDate(m.createdAt, tz),
  }));
  const activeAdminCount = members.filter((m) => m.role === "admin" && m.isActive).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-foreground">Staff accounts</h2>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Admins, dispatchers and Safety staff who can sign in. Deactivating a user signs them out
            everywhere and removes all data access immediately. Times in {tz}.
          </p>
        </div>
        <AddUserDialog />
      </div>
      <UsersTable users={rows} currentUserId={staff.userId} activeAdminCount={activeAdminCount} />
    </div>
  );
}
