import { NextResponse, type NextRequest } from "next/server";

import { authorizeAction } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation/common";

/**
 * GET /documents/{id}/file — the only way the UI reaches a stored file.
 * Authorizes the caller (active staff; documents RLS on the row), then answers
 * with a redirect to a freshly signed Storage URL that lives for
 * FILE_URL_TTL_SECONDS. `?download=1` asks Storage for an attachment.
 * The bucket is private: unsigned / public URLs return 400.
 */
const FILE_URL_TTL_SECONDS = 60;

const NO_STORE = { "Cache-Control": "no-store, max-age=0", "Referrer-Policy": "no-referrer" };

function plain(status: number, message: string) {
  return new NextResponse(message, { status, headers: { ...NO_STORE, "Content-Type": "text/plain; charset=utf-8" } });
}

export async function GET(request: NextRequest, ctx: { params: Promise<{ documentId: string }> }) {
  const auth = await authorizeAction();
  if (!auth.ok) return plain(401, "Sign in to view this document.");
  const { documentId } = await ctx.params;
  if (!uuidSchema.safeParse(documentId).success) return plain(404, "Document not found.");

  const supabase = await createClient();
  const { data: doc, error } = await supabase
    .from("documents")
    .select("id, storage_path, file_name")
    .eq("id", documentId)
    .maybeSingle();
  if (error) return plain(500, "Couldn't load the document.");
  if (!doc) return plain(404, "Document not found.");

  const download = request.nextUrl.searchParams.get("download") === "1";
  const { data: signed, error: signError } = await supabase.storage
    .from("documents")
    .createSignedUrl(doc.storage_path, FILE_URL_TTL_SECONDS, download ? { download: doc.file_name } : undefined);
  if (signError || !signed) return plain(404, "The file for this document is missing from storage.");

  return NextResponse.redirect(signed.signedUrl, { status: 302, headers: NO_STORE });
}
