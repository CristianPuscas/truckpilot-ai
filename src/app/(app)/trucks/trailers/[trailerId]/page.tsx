import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { DocumentsTable } from "@/components/documents/documents-table";
import { EquipmentDetailView } from "@/components/fleet/equipment-detail";
import { rolesForRoute } from "@/components/layout/nav-config";
import { can } from "@/lib/auth/permissions";
import { requireRole } from "@/lib/auth/session";
import { getFleetContext, getTrailerDetail } from "@/server/queries/fleet";

export const metadata: Metadata = { title: "Trailer · Fleet" };

export default async function TrailerDetailPage({ params }: PageProps<"/trucks/trailers/[trailerId]">) {
  const staff = await requireRole(rolesForRoute("/trucks"));
  const { trailerId } = await params;
  const [detail, ctx] = await Promise.all([getTrailerDetail(trailerId), getFleetContext()]);
  if (!detail) notFound();
  return (
    <>
      <EquipmentDetailView
        detail={detail}
        ctx={ctx}
        canWrite={can(staff.role, "fleet.write")}
        canDelete={can(staff.role, "fleet.delete")}
      />
      <div className="mt-4">
        <DocumentsTable
          trailerId={detail.equipment.id}
          canUpload={can(staff.role, "documents.upload")}
          canReview={can(staff.role, "documents.review")}
          canDelete={can(staff.role, "documents.delete")}
          defaultUploadType="registration"
        />
      </div>
    </>
  );
}
