import { createHash, timingSafeEqual } from "node:crypto";

import { CRON_SECRET_MIN_LENGTH } from "../env-validation";

/**
 * Cron request authentication (Vercel Cron sends `Authorization: Bearer <CRON_SECRET>`
 * when the project has a CRON_SECRET environment variable).
 *
 * - Only the Authorization header counts: a signed-in browser session (cookies) never
 *   authorizes a cron run.
 * - Constant-time comparison of SHA-256 digests (equal length whatever the input).
 * - A missing or too-short secret disables the endpoint (every request is refused).
 */

export { CRON_SECRET_MIN_LENGTH };

/** Usable secret, or null when unset / too short. */
export function usableCronSecret(secret: string | null | undefined): string | null {
  const s = secret?.trim();
  return s && s.length >= CRON_SECRET_MIN_LENGTH ? s : null;
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

export function isAuthorizedCronRequest(authorization: string | null | undefined, secret: string | null | undefined): boolean {
  const usable = usableCronSecret(secret);
  if (!usable || typeof authorization !== "string" || authorization.length === 0) return false;
  // Bound the work done on attacker-controlled input before hashing.
  if (authorization.length > 1024) return false;
  return timingSafeEqual(digest(authorization), digest(`Bearer ${usable}`));
}
