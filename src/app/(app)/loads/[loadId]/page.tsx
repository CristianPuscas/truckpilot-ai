import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { RecordPlaceholder } from "@/components/layout/module-placeholder";
import { rolesForRoute } from "@/components/layout/nav-config";
import { StatusBadge } from "@/components/shared/status-badge";
import { requireRole } from "@/lib/auth/session";
import { getLoadSummary } from "@/server/queries/records";

export const metadata: Metadata = { title: "Load" };

/** Real route for load links (activity feed); full load details in Phase 4. */
export default async function LoadPage({ params }: PageProps<"/loads/[loadId]">) {
  await requireRole(rolesForRoute("/loads"));
  const { loadId } = await params;
  const load = await getLoadSummary(loadId);
  if (!load) notFound();

  return (
    <RecordPlaceholder
      href="/loads"
      title={`Load ${load.loadNumber}`}
      meta={
        <span className="inline-flex flex-wrap items-center gap-2">
          <span>
            {load.pickupCity}, {load.pickupState} → {load.deliveryCity}, {load.deliveryState}
          </span>
          <StatusBadge domain="load" value={load.status} />
        </span>
      }
      emptyTitle="Load details arrive in Phase 4"
      emptyDescription="Stops, assigned driver and equipment, documents and status history for this load will appear here once Dispatch / Loads ships. Nothing on this page is simulated."
    />
  );
}
