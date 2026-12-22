import { rolesForRoute } from "@/components/layout/nav-config";
import { AddUserDialog } from "@/components/settings/add-user-dialog";
import { UsersTable, type UserRow } from "@/components/settings/users-table";
import { getFormatter, getT, metadataTitle } from "@/i18n/server";
import { requireRole } from "@/lib/auth/session";
import { getCompanySettings } from "@/server/queries/settings";
import { listStaff } from "@/server/queries/users";

import { formatDate, formatTimestamp } from "../_format";

export const generateMetadata = metadataTitle("settings", "users.meta");

export default async function UsersSettingsPage() {
  const staff = await requireRole(rolesForRoute("/settings/users"));
  const [members, settings, t, format] = await Promise.all([
    listStaff(),
    getCompanySettings(),
    getT("settings"),
    getFormatter(),
  ]);
  const tz = settings?.homeTerminalTimezone ?? "America/Chicago";

  const rows: UserRow[] = members.map((m) => ({
    id: m.id,
    email: m.email,
    fullName: m.fullName,
    phone: m.phone,
    role: m.role,
    isActive: m.isActive,
    lastSignInLabel: formatTimestamp(m.lastSignInAt, tz, format.intlLocale),
    createdLabel: formatDate(m.createdAt, tz, format.intlLocale),
  }));
  const activeAdminCount = members.filter((m) => m.role === "admin" && m.isActive).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-foreground">{t("users.title")}</h2>
          <p className="max-w-2xl text-sm text-muted-foreground">{t("users.description", { tz })}</p>
        </div>
        <AddUserDialog />
      </div>
      <UsersTable users={rows} currentUserId={staff.userId} activeAdminCount={activeAdminCount} />
    </div>
  );
}
