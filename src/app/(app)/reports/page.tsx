import type { Metadata } from "next";

import { ModulePlaceholder } from "@/components/layout/module-placeholder";
import { rolesForRoute } from "@/components/layout/nav-config";
import { requireRole } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Reports" };

export default async function Page() {
  await requireRole(rolesForRoute("/reports"));
  return (
    <ModulePlaceholder
      href="/reports"
      planned={[
        "Driver activity and HOS usage",
        "Load performance, miles and revenue per mile",
        "Delivery performance and compliance events",
        "Date filters and CSV export",
      ]}
    />
  );
}
