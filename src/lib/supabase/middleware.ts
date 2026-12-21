import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { canAccessPath } from "@/components/layout/nav-config";
import { appRoleFromClaims } from "@/lib/auth/claims";
import { getPublicEnv } from "@/lib/utils/env";

import type { Database } from "./database.types";

/**
 * Session refresh + optimistic auth redirects, called from src/proxy.ts.
 * NO database reads here (per Next docs, Proxy is an optimistic check);
 * pages, queries and actions re-verify with the DAL (src/lib/auth/session.ts).
 */

/**
 * Internal page that renders the forbidden UI. The Proxy rewrites to it (URL
 * unchanged) so a role-denied document request gets a real HTTP 403: with
 * Cache Components, a page-level `forbidden()` runs after the 200 shell has
 * already streamed.
 */
export const FORBIDDEN_REWRITE_PATH = "/access-denied";

/** Paths reachable without a session. */
const PUBLIC_PATHS = ["/login", "/forgot-password", "/set-password", "/auth/confirm", "/auth/signout"];
/** Public paths that a signed-in user should not see (bounce to the dashboard). */
const GUEST_ONLY_PATHS = ["/login", "/forgot-password"];

function matches(pathname: string, paths: readonly string[]): boolean {
  return paths.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function isPublicPath(pathname: string): boolean {
  return matches(pathname, PUBLIC_PATHS);
}

export async function updateSession(request: NextRequest): Promise<NextResponse> {
  const { supabaseUrl, supabasePublishableKey } = getPublicEnv();
  let response = NextResponse.next({ request });
  let cacheHeaders: Record<string, string> = {};

  const supabase = createServerClient<Database>(supabaseUrl, supabasePublishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
        cacheHeaders = { ...cacheHeaders, ...(headers ?? {}) };
        for (const [key, value] of Object.entries(cacheHeaders)) response.headers.set(key, value);
      },
    },
  });

  // Do not run code between createServerClient and getClaims(): it verifies the
  // JWT and refreshes an expired session (writing Set-Cookie through setAll).
  const { data } = await supabase.auth.getClaims();
  const isAuthenticated = Boolean(data?.claims?.sub);

  const { pathname, search } = request.nextUrl;

  const redirectTo = (url: URL) => {
    const redirect = NextResponse.redirect(url);
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
    for (const [key, value] of Object.entries(cacheHeaders)) redirect.headers.set(key, value);
    return redirect;
  };

  // API routes enforce auth themselves (JSON 401), never an HTML redirect.
  if (pathname.startsWith("/api/")) return response;

  if (pathname === "/") {
    const url = request.nextUrl.clone();
    url.pathname = isAuthenticated ? "/dashboard" : "/login";
    url.search = "";
    return redirectTo(url);
  }

  if (!isAuthenticated && !isPublicPath(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    url.searchParams.set("next", `${pathname}${search}`);
    return redirectTo(url);
  }

  if (isAuthenticated && matches(pathname, GUEST_ONLY_PATHS)) {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    url.search = "";
    return redirectTo(url);
  }

  // HTTP-status layer only: role from the verified JWT (app_metadata is
  // service-role-only), route rules from the nav/permission map. The page's
  // requireRole() (DB profile) and RLS remain the real enforcement. RSC
  // (client navigation/prefetch) requests are left to the page-level
  // forbidden(): a non-2xx Flight response would force a full reload.
  const jwtRole = appRoleFromClaims(data?.claims);
  if (
    isAuthenticated &&
    jwtRole &&
    !isRscRequest(request) &&
    !canAccessPath(jwtRole, pathname)
  ) {
    const url = request.nextUrl.clone();
    url.pathname = FORBIDDEN_REWRITE_PATH;
    url.search = "";
    const rewrite = NextResponse.rewrite(url, { request, status: 403 });
    for (const cookie of response.cookies.getAll()) rewrite.cookies.set(cookie);
    for (const [key, value] of Object.entries(cacheHeaders)) rewrite.headers.set(key, value);
    return rewrite;
  }

  return response;
}

function isRscRequest(request: NextRequest): boolean {
  return request.headers.get("rsc") === "1" || request.headers.has("next-router-prefetch");
}
