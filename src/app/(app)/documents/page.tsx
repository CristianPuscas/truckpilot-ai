import type { Metadata } from "next";

import { ModulePlaceholder } from "@/components/layout/module-placeholder";
import { rolesForRoute } from "@/components/layout/nav-config";
import { requireRole } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Documents" };

export default async function Page() {
  await requireRole(rolesForRoute("/documents"));
  return (
    <ModulePlaceholder
      href="/documents"
      planned={[
        "PDF and image uploads to secure storage",
        "BOL, POD, rate confirmation, CDL, insurance and more",
        "Driver and load association with preview",
        "Expiration alerts and review status",
      ]}
    />
  );
}
