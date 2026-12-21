import type { Metadata } from "next";

import { ModulePlaceholder } from "@/components/layout/module-placeholder";
import { rolesForRoute } from "@/components/layout/nav-config";
import { requireRole } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Dispatch / Loads" };

export default async function Page() {
  await requireRole(rolesForRoute("/loads"));
  return (
    <ModulePlaceholder
      href="/loads"
      planned={[
        "Load board with search, status and date filters",
        "Pickup and delivery schedule, broker, rate and miles",
        "Assign driver, truck and trailer",
        "Status workflow from Available to Delivered",
        "Load status history and special instructions",
      ]}
    />
  );
}
