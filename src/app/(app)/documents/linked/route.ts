import { NextResponse, type NextRequest } from "next/server";

import { authorizeAction } from "@/lib/auth/session";
import { linkedDocumentsFilterSchema } from "@/lib/validation/documents";
import { getDocumentsContext, listLinkedDocuments } from "@/server/queries/documents";

/**
 * GET /documents/linked?driverId=… | loadId=… | truckId=… | trailerId=… [&archived=1]
 * Data for the embedded DocumentsTable (driver / load / equipment pages). JSON;
 * documents RLS applies through the caller's session.
 */
export async function GET(request: NextRequest) {
  const auth = await authorizeAction();
  if (!auth.ok) return NextResponse.json({ error: auth.error.message }, { status: 401 });
  const sp = request.nextUrl.searchParams;
  const parsed = linkedDocumentsFilterSchema.safeParse({
    driverId: sp.get("driverId"),
    loadId: sp.get("loadId"),
    truckId: sp.get("truckId"),
    trailerId: sp.get("trailerId"),
    includeArchived: sp.get("archived") === "1",
  });
  if (!parsed.success) return NextResponse.json({ error: "Invalid filter" }, { status: 400 });
  try {
    const [{ rows, truncated }, context] = await Promise.all([listLinkedDocuments(parsed.data), getDocumentsContext()]);
    return NextResponse.json(
      { rows, truncated, context, viewer: { userId: auth.staff.userId, role: auth.staff.role } },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[documents] linked list failed", err);
    return NextResponse.json({ error: "Couldn't load documents" }, { status: 500 });
  }
}
