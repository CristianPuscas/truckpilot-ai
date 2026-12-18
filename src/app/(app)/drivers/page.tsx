import type { Metadata } from "next";

import { ModulePlaceholder } from "@/components/layout/module-placeholder";
import { rolesForRoute } from "@/components/layout/nav-config";
import { requireRole } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Drivers" };

export default async function Page() {
  await requireRole(rolesForRoute("/drivers"));
  return (
    <ModulePlaceholder
      href="/drivers"
      planned={[
        "Driver directory with search and status filters",
        "CDL number, class, state and expiration tracking",
        "Truck, trailer and co-driver assignments",
        "Availability and duty status per driver",
        "Driver history: loads and HOS logs",
        "Create, edit and deactivate drivers (Admin, Safety)",
      ]}
    />
  );
}
