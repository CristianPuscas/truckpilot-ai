import type { Metadata } from "next";

import { ModulePlaceholder } from "@/components/layout/module-placeholder";
import { rolesForRoute } from "@/components/layout/nav-config";
import { requireRole } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Hours of Service" };

export default async function Page() {
  await requireRole(rolesForRoute("/hos"));
  return (
    <ModulePlaceholder
      href="/hos"
      planned={[
        "Deterministic HOS engine (49 CFR 395, property-carrying)",
        "Remaining drive, shift, break and cycle time",
        "ELD-style 24-hour duty-status timeline",
        "Duty-status event entry and correction requests",
        "Correction review with original vs proposed values",
        "Configured assumptions clearly labelled for verification",
      ]}
    />
  );
}
