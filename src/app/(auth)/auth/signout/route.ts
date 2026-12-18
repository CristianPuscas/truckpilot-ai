import { NextResponse, type NextRequest } from "next/server";

import { createClient } from "@/lib/supabase/server";

const REASONS = new Set(["inactive", "expired"]);

async function handle(request: NextRequest) {
  const supabase = await createClient();
  await supabase.auth.signOut();

  const reason = request.nextUrl.searchParams.get("reason");
  const target = new URL("/login", request.nextUrl.origin);
  if (reason && REASONS.has(reason)) target.searchParams.set("error", reason);
  return NextResponse.redirect(target, { status: 303 });
}

/**
 * Clears the session cookies and returns to /login. Used by the DAL
 * (requireStaff) when a signed-in user is deactivated or has no profile,
 * because Server Components cannot modify cookies.
 */
export async function GET(request: NextRequest) {
  return handle(request);
}

export async function POST(request: NextRequest) {
  return handle(request);
}
