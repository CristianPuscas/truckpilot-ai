import type { Metadata } from "next";
import Link from "next/link";

import { DocumentsBrowser } from "@/components/documents/documents-browser";
import { rolesForRoute } from "@/components/layout/nav-config";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { can } from "@/lib/auth/permissions";
import { requireRole } from "@/lib/auth/session";
import { getDocumentRow, getDocumentsContext, listDocuments, parseDocumentsParams } from "@/server/queries/documents";

export const metadata: Metadata = { title: "Documents" };

export default async function DocumentsPage({ searchParams }: PageProps<"/documents">) {
  const staff = await requireRole(rolesForRoute("/documents"));
  const params = parseDocumentsParams(await searchParams);

  const [{ rows, total }, context] = await Promise.all([listDocuments(params), getDocumentsContext()]);
  const initialDocument = params.doc ? (rows.find((r) => r.id === params.doc) ?? (await getDocumentRow(params.doc))) : null;

  const isFiltered =
    Boolean(params.q) ||
    params.type.length > 0 ||
    params.expiry.length > 0 ||
    params.review.length > 0 ||
    params.linked.length > 0 ||
    params.archived.length > 0;
  const canReview = can(staff.role, "documents.review");

  return (
    <>
      <PageHeader
        eyebrow="Compliance"
        title="Documents"
        description={
          <>
            BOLs, PODs, rate confirmations, CDLs, medical cards, insurance and inspection reports. Files are private and
            open through short-lived links. Expiring = within {context.docAlertDays} days ({context.cdlAlertDays} for
            CDLs), dates in {context.timeZone}.
            {canReview ? null : " Admin and Safety review uploads."}
          </>
        }
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link href="/documents/expirations">Compliance expirations</Link>
          </Button>
        }
      />
      <DocumentsBrowser
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        isFiltered={isFiltered}
        context={context}
        permissions={{
          canUpload: can(staff.role, "documents.upload"),
          canReview,
          canDelete: can(staff.role, "documents.delete"),
          userId: staff.userId,
          role: staff.role,
        }}
        initialDocument={initialDocument}
      />
    </>
  );
}
