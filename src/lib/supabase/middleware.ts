import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { canAccessPath } from "@/components/layout/nav-config";
import { isLocale, LOCALE_COOKIE, resolveLocale } from "@/i18n/config";
import { appRoleFromClaims } from "@/lib/auth/claims";
import { ACTIVITY_COOKIE, decideIdle, sessionIdleTimeoutMs } from "@/lib/auth/security-policy";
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

/**
 * Sign-in pages are prerendered once per language under this internal prefix
 * (src/app/(auth)/localized/[locale]/…) so they work without JavaScript; the Proxy
 * rewrites `/login` → `/localized/<locale>/login` with the URL unchanged.
 */
export const LOCALIZED_AUTH_PREFIX = "/localized";
const LOCALIZED_AUTH_PAGES = ["/login", "/forgot-password", "/set-password"];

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
  let isAuthenticated = Boolean(data?.claims?.sub);
  let idleExpired = false;

  const { pathname, search } = request.nextUrl;

  // Idle timeout (Phase 7, docs/SECURITY.md §"Sessions"): sign out a session with no user
  // activity for SESSION_IDLE_TIMEOUT_MINUTES (default 12 h). Activity = full page loads and
  // server actions here, plus real input events in the browser (IdleTimeout component).
  const idleTimeoutMs = sessionIdleTimeoutMs();
  if (isAuthenticated && idleTimeoutMs > 0) {
    const claims = data!.claims as { sub: string; session_id?: unknown };
    const decision = decideIdle({
      cookie: request.cookies.get(ACTIVITY_COOKIE)?.value,
      sessionId: typeof claims.session_id === "string" ? claims.session_id : claims.sub,
      nowMs: Date.now(),
      timeoutMs: idleTimeoutMs,
      userActivity: isUserActivity(request),
    });
    if (decision.action === "expire") {
      // Revokes this session's refresh token and clears the auth cookies (through setAll).
      await supabase.auth.signOut({ scope: "local" });
      response.cookies.delete(ACTIVITY_COOKIE);
      isAuthenticated = false;
      idleExpired = true;
    } else if (decision.action === "write") {
      response.cookies.set(ACTIVITY_COOKIE, decision.value, {
        path: "/",
        sameSite: "lax",
        secure: request.nextUrl.protocol === "https:",
        httpOnly: false, // the browser bumps it on user input (src/components/layout/idle-timeout.tsx)
        maxAge: Math.ceil(idleTimeoutMs / 1000) + 86_400,
      });
    }
  }

  const redirectTo = (url: URL) => {
    const redirect = NextResponse.redirect(url);
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
    for (const [key, value] of Object.entries(cacheHeaders)) redirect.headers.set(key, value);
    return redirect;
  };

  // API routes enforce auth themselves (JSON 401), never an HTML redirect.
  if (pathname.startsWith("/api/")) return response;

  // The internal per-language copies are only reachable through the rewrite below.
  if (pathname === LOCALIZED_AUTH_PREFIX || pathname.startsWith(`${LOCALIZED_AUTH_PREFIX}/`)) {
    const [, , maybeLocale, ...rest] = pathname.split("/");
    const url = request.nextUrl.clone();
    url.pathname = isLocale(maybeLocale) && rest.length ? `/${rest.join("/")}` : "/login";
    return redirectTo(url);
  }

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
    if (idleExpired) url.searchParams.set("error", "idle");
    return redirectTo(url);
  }

  if (isAuthenticated && matches(pathname, GUEST_ONLY_PATHS)) {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    url.search = "";
    return redirectTo(url);
  }

  // Sign-in pages: serve the prerendered copy in the visitor's language (docs/I18N.md).
  // No session here, so: tp_locale cookie → Accept-Language → en. The cookie is written
  // from profiles.locale at sign-in/sign-out and by the language pickers.
  if (LOCALIZED_AUTH_PAGES.includes(pathname)) {
    const locale = resolveLocale({
      cookie: request.cookies.get(LOCALE_COOKIE)?.value,
      acceptLanguage: request.headers.get("accept-language"),
    });
    const url = request.nextUrl.clone();
    url.pathname = `${LOCALIZED_AUTH_PREFIX}/${locale}${pathname}`;
    const rewrite = NextResponse.rewrite(url, { request });
    for (const cookie of response.cookies.getAll()) rewrite.cookies.set(cookie);
    for (const [key, value] of Object.entries(cacheHeaders)) rewrite.headers.set(key, value);
    rewrite.headers.set("Vary", "Cookie, Accept-Language");
    return rewrite;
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

/** A request the user caused directly: a full page load or a server action (not RSC polling/prefetch). */
function isUserActivity(request: NextRequest): boolean {
  if (request.method === "POST") return request.headers.has("next-action");
  return request.method === "GET" && !isRscRequest(request) && request.headers.get("sec-fetch-dest") !== "empty";
}

function isRscRequest(request: NextRequest): boolean {
  return request.headers.get("rsc") === "1" || request.headers.has("next-router-prefetch");
}
