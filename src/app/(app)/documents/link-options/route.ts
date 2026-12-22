import { NextResponse } from "next/server";

import { authorizeAction } from "@/lib/auth/session";
import { getDocumentLinkOptions } from "@/server/queries/documents";

/** GET /documents/link-options — driver / load / truck / trailer pickers for the upload dialog. */
export async function GET() {
  const auth = await authorizeAction("documents.upload");
  if (!auth.ok) return NextResponse.json({ error: auth.error.message }, { status: 403 });
  try {
    return NextResponse.json(await getDocumentLinkOptions(), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[documents] link options failed", err);
    return NextResponse.json({ error: "Couldn't load the link options" }, { status: 500 });
  }
}
