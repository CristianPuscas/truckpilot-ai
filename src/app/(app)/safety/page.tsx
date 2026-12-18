import type { Metadata } from "next";

import { ModulePlaceholder } from "@/components/layout/module-placeholder";
import { rolesForRoute } from "@/components/layout/nav-config";
import { requireRole } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Safety & Compliance" };

export default async function Page() {
  await requireRole(rolesForRoute("/safety"));
  return (
    <ModulePlaceholder
      href="/safety"
      planned={[
        "Driver log review queue",
        "Violation investigation with notes",
        "Expiring CDLs, medical cards and insurance",
        "Driver compliance history and audit trail",
      ]}
    />
  );
}
