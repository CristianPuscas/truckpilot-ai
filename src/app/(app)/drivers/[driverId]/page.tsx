import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { RecordPlaceholder } from "@/components/layout/module-placeholder";
import { rolesForRoute } from "@/components/layout/nav-config";
import { StatusBadge } from "@/components/shared/status-badge";
import { requireRole } from "@/lib/auth/session";
import { getDriverSummary } from "@/server/queries/records";

export const metadata: Metadata = { title: "Driver" };

/** Real route for driver links (notifications, activity feed); full profile in Phase 2. */
export default async function DriverPage({ params }: PageProps<"/drivers/[driverId]">) {
  await requireRole(rolesForRoute("/drivers"));
  const { driverId } = await params;
  const driver = await getDriverSummary(driverId);
  if (!driver) notFound();

  return (
    <RecordPlaceholder
      href="/drivers"
      title={driver.fullName}
      meta={
        <span className="inline-flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs">{driver.driverCode}</span>
          <StatusBadge domain="employment" value={driver.employmentStatus} />
        </span>
      }
      emptyTitle="Driver profile arrives in Phase 2"
      emptyDescription="CDL details, assignments, availability and history for this driver will appear here once the Drivers module ships. Nothing on this page is simulated."
    />
  );
}
