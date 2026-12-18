import type { Metadata } from "next";

import { ModulePlaceholder } from "@/components/layout/module-placeholder";
import { rolesForRoute } from "@/components/layout/nav-config";
import { requireRole } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Cycle Calculator" };

export default async function Page() {
  await requireRole(rolesForRoute("/cycle"));
  return (
    <ModulePlaceholder
      href="/cycle"
      planned={[
        "60-hour/7-day and 70-hour/8-day recap",
        "Daily recap table of on-duty hours",
        "Projected availability, kept separate from actual history",
        "34-hour restart tracking",
      ]}
    />
  );
}
