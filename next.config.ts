import type { NextConfig } from "next";

/*
 * Security headers (Phase 7, docs/SECURITY.md §"HTTP security headers").
 *
 * CSP without nonces: with Cache Components / Partial Prerendering the static shell is
 * prerendered, so a per-request nonce can't reach its inline scripts (Next 16 CSP guide:
 * "PPR is incompatible with nonce-based CSP"), and the inline Flight payload scripts differ
 * per response, so hashes can't list them either. Scripts are therefore limited to this
 * origin plus inline ('unsafe-inline'); 'unsafe-eval' only in development (React dev
 * tooling). Everything else is locked to self + the Supabase project origin:
 *   - img-src / frame-src: document previews (/documents/{id}/file redirects to a signed
 *     Storage URL shown in an <img> / <iframe>); blob:/data: for generated images.
 *   - connect-src: direct uploads to a signed Storage upload URL (XHR PUT).
 * The values are read when the server starts / at build time (NEXT_PUBLIC_SUPABASE_URL).
 */
const isDev = process.env.NODE_ENV === "development";

function supabaseOrigin(): string | null {
  const raw = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!raw) return null;
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

const supabase = supabaseOrigin();
const supabaseSrc = supabase ? ` ${supabase}` : "";
// HTTPS-only extras (upgrade-insecure-requests, HSTS) when the app is served over HTTPS
// (APP_URL), never for a local `next start` on http://localhost.
const httpsOnly =
  !isDev && (process.env.APP_URL ?? "").startsWith("https://") && (!supabase || supabase.startsWith("https://"));

const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' blob: data:${supabaseSrc}`,
  "font-src 'self' data:",
  `connect-src 'self'${supabaseSrc}${isDev ? " ws: wss:" : ""}`,
  `frame-src 'self'${supabaseSrc}`,
  "media-src 'self'",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  ...(httpsOnly ? ["upgrade-insecure-requests"] : []),
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), browsing-topics=()",
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "X-DNS-Prefetch-Control", value: "off" },
  ...(httpsOnly ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }] : []),
];

const nextConfig: NextConfig = {
  // Self-contained server in .next/standalone (server.js + traced node_modules) for the
  // Docker image in deploy/selfhost (docs/SELF_HOSTING.md). Vercel ignores it.
  // headers() above is evaluated at BUILD time: NEXT_PUBLIC_SUPABASE_URL and APP_URL must
  // be set when the image is built (Docker build args), not only when it runs.
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  experimental: {
    // Lets requireRole() render (app)/forbidden.tsx with a real 403.
    authInterrupts: true,
  },
  logging: {
    // Next dev logs server-action arguments by default, which would print
    // plaintext passwords from signIn / setPassword / createUserWithPassword.
    serverFunctions: false,
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
