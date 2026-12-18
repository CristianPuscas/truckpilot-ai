import type { Metadata } from "next";

import { ModulePlaceholder } from "@/components/layout/module-placeholder";
import { rolesForRoute } from "@/components/layout/nav-config";
import { requireRole } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Fleet" };

export default async function Page() {
  await requireRole(rolesForRoute("/trucks"));
  return (
    <ModulePlaceholder
      href="/trucks"
      planned={[
        "Trucks and trailers with unit numbers and VINs",
        "Equipment status: active, in shop, out of service",
        "Effective-dated driver ↔ truck ↔ trailer assignments",
        "Registration and inspection document links",
      ]}
    />
  );
}
