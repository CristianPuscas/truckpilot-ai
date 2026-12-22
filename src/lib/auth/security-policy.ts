/**
 * Phase 7 session / sign-in security policy (docs/SECURITY.md). Pure, isomorphic.
 *
 * Configuration (server env, optional):
 *   LOGIN_MAX_FAILURES            failed sign-ins per email + IP before throttling (default 5)
 *   LOGIN_WINDOW_MINUTES          throttling window (default 15)
 *   SESSION_IDLE_TIMEOUT_MINUTES  sign out after this much inactivity (default 720 = 12 h; 0 = off)
 */

export type LoginThrottleConfig = { maxFailures: number; windowSeconds: number };

function intFromEnv(value: string | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || value.trim() === "") return fallback;
  const n = Number(value);
  if (!Number.isInteger(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

export function loginThrottleConfig(env: Record<string, string | undefined> = process.env): LoginThrottleConfig {
  return {
    maxFailures: intFromEnv(env.LOGIN_MAX_FAILURES, 5, 1, 100),
    windowSeconds: intFromEnv(env.LOGIN_WINDOW_MINUTES, 15, 1, 1440) * 60,
  };
}

/** Idle timeout in milliseconds; 0 disables it. */
export function sessionIdleTimeoutMs(env: Record<string, string | undefined> = process.env): number {
  return intFromEnv(env.SESSION_IDLE_TIMEOUT_MINUTES, 720, 0, 60 * 24 * 30) * 60_000;
}

/**
 * Client IP for throttling. On Vercel (and most reverse proxies) the platform sets
 * X-Forwarded-For, with the client first; X-Real-IP is the fallback. Without a trusted
 * proxy in front, these headers are client-controlled — see docs/SECURITY.md.
 */
export function clientIpFromHeaders(headers: { get(name: string): string | null }): string {
  const forwarded = headers.get("x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim();
  const ip = first || headers.get("x-real-ip")?.trim() || "unknown";
  return ip.slice(0, 100);
}

/** English text of the throttled sign-in answer (the action translates it: auth `errors.throttled`). */
export const LOGIN_THROTTLED_MESSAGE = "Too many sign-in attempts. Wait a few minutes and try again.";

// ---------------------------------------------------------------------------
// Idle timeout: the `tp_activity` cookie holds "<session id>.<last activity, epoch seconds>".
// The Proxy writes it (new session, full page loads, server actions) and the browser bumps
// it on real user input (mouse, keys, touch) — background polling does not count.
// ---------------------------------------------------------------------------
export const ACTIVITY_COOKIE = "tp_activity";
/** The cookie is rewritten at most this often (seconds), to keep Set-Cookie noise low. */
export const ACTIVITY_WRITE_INTERVAL_S = 60;

export type ActivityStamp = { sessionId: string; lastActiveS: number };

export function parseActivityCookie(value: string | undefined | null): ActivityStamp | null {
  if (!value) return null;
  const m = /^([A-Za-z0-9-]{1,64})\.(\d{9,11})$/.exec(value);
  if (!m) return null;
  return { sessionId: m[1]!, lastActiveS: Number(m[2]) };
}

export function formatActivityCookie(stamp: ActivityStamp): string {
  return `${stamp.sessionId}.${Math.floor(stamp.lastActiveS)}`;
}

export type IdleDecision =
  | { action: "expire" }
  | { action: "write"; value: string }
  | { action: "keep" };

/**
 * What the Proxy does with the activity cookie for a signed-in request.
 * - another session's (or no / malformed) stamp → start this session's clock now
 * - idle longer than the timeout → expire (sign out)
 * - user activity (page load / server action) → bump, at most once a minute
 */
export function decideIdle(opts: {
  cookie: string | undefined | null;
  sessionId: string;
  nowMs: number;
  timeoutMs: number;
  userActivity: boolean;
}): IdleDecision {
  const nowS = Math.floor(opts.nowMs / 1000);
  const fresh = { action: "write", value: formatActivityCookie({ sessionId: opts.sessionId, lastActiveS: nowS }) } as const;
  if (opts.timeoutMs <= 0) return { action: "keep" };
  const stamp = parseActivityCookie(opts.cookie);
  if (!stamp || stamp.sessionId !== opts.sessionId) return fresh;
  // A stamp from the future (clock skew, tampering) is treated as "now".
  const last = Math.min(stamp.lastActiveS, nowS);
  if ((nowS - last) * 1000 > opts.timeoutMs) return { action: "expire" };
  if (opts.userActivity && nowS - last >= ACTIVITY_WRITE_INTERVAL_S) return fresh;
  return { action: "keep" };
}
