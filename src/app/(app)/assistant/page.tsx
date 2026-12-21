import type { Metadata } from "next";

import { ModulePlaceholder } from "@/components/layout/module-placeholder";
import { rolesForRoute } from "@/components/layout/nav-config";
import { requireRole } from "@/lib/auth/session";

export const metadata: Metadata = { title: "AI Assistant" };

export default async function Page() {
  await requireRole(rolesForRoute("/assistant"));
  return (
    <ModulePlaceholder
      href="/assistant"
      planned={[
        "Explains HOS results using the deterministic engine",
        "Summarises driver logs and activity",
        "Answers operations questions from verified app data",
        "Never edits logs, resets hours or approves changes",
      ]}
    />
  );
}
