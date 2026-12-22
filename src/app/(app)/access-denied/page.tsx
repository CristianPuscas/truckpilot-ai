import type { Metadata } from "next";
import { forbidden } from "next/navigation";

// Static on purpose (prerendered with its 403): the title stays English, the page
// content (forbidden.tsx) is translated.
export const metadata: Metadata = { title: "Access denied" };

/**
 * Internal rewrite target: the Proxy (src/lib/supabase/middleware.ts) rewrites
 * role-denied document requests here, keeping the original URL. Calling
 * forbidden() synchronously (no request data) lets Next prerender this route
 * as the (app) forbidden.tsx boundary with HTTP 403 baked into the entry, so
 * the response carries 403 even though the shell streams under Cache Components.
 */
export default function AccessDeniedPage() {
  forbidden();
}
