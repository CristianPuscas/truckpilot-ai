/**
 * Sanitizes a user-supplied redirect target (e.g. the `next` query param).
 * Only same-origin, absolute paths are allowed: "/dashboard?x=1" passes;
 * "//evil.com", "/\\evil.com", "https://evil.com", "javascript:..." and
 * anything with control characters fall back to `fallback`.
 * Isomorphic and pure.
 */
const DUMMY_ORIGIN = "http://internal.invalid";

/** Path segments that must never be a post-login destination (would loop or leak). */
const BLOCKED_ROOTS = ["/login", "/auth", "/api", "/_next"];

export function safeRedirectPath(next: unknown, fallback = "/dashboard"): string {
  if (typeof next !== "string") return fallback;
  const value = next.trim();
  if (value.length === 0 || value.length > 2048) return fallback;
  if (!value.startsWith("/")) return fallback;
  if (value.startsWith("//") || value.startsWith("/\\")) return fallback;
  if (value.includes("\\")) return fallback;
  // Reject control characters (incl. tab/newline, which browsers strip in URLs).
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) return fallback;
  }

  let url: URL;
  try {
    url = new URL(value, DUMMY_ORIGIN);
  } catch {
    return fallback;
  }
  if (url.origin !== DUMMY_ORIGIN) return fallback;

  const path = `${url.pathname}${url.search}${url.hash}`;
  const lower = url.pathname.toLowerCase();
  if (BLOCKED_ROOTS.some((root) => lower === root || lower.startsWith(`${root}/`))) {
    return fallback;
  }
  return path;
}
