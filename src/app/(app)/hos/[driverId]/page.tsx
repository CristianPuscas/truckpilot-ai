import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { RecordPlaceholder } from "@/components/layout/module-placeholder";
import { rolesForRoute } from "@/components/layout/nav-config";
import { requireRole } from "@/lib/auth/session";
import { getDriverSummary } from "@/server/queries/records";

export const metadata: Metadata = { title: "Hours of Service" };

/** Real route for per-driver HOS links (activity feed); the HOS engine ships in Phase 3. */
export default async function DriverHosPage({ params }: PageProps<"/hos/[driverId]">) {
  await requireRole(rolesForRoute("/hos"));
  const { driverId } = await params;
  const driver = await getDriverSummary(driverId);
  if (!driver) notFound();

  return (
    <RecordPlaceholder
      href="/hos"
      title={driver.fullName}
      meta={<span className="font-mono text-xs">{driver.driverCode}</span>}
      emptyTitle="HOS logs arrive in Phase 3"
      emptyDescription="The duty-status timeline and remaining drive, shift, break and cycle time for this driver will appear here once the HOS engine ships. No hours are estimated in the meantime."
    />
  );
}
