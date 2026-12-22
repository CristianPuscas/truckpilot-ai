import "server-only";

import { loginThrottleConfig } from "@/lib/auth/security-policy";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Login throttling (Phase 7, docs/SECURITY.md §"Rate limits"). Stored in
 * public.auth_login_attempts (service role only; email kept as a SHA-256 hash) and
 * evaluated by public.login_throttle_check / login_throttle_record.
 *
 * Called by the signIn action BEFORE any caller is authenticated, which is why it uses
 * the service-role client: the table and functions are closed to anon / authenticated.
 * Fails open (logs a warning) if the database can't be reached, since GoTrue's own
 * rate limits still apply and a throttle outage must not lock every user out.
 */

/** Seconds until another attempt is allowed for this email + IP (0 = allowed). */
export async function loginRetryAfterSeconds(email: string, ip: string): Promise<number> {
  const { maxFailures, windowSeconds } = loginThrottleConfig();
  try {
    const { data, error } = await createAdminClient().rpc("login_throttle_check", {
      p_email: email,
      p_ip: ip,
      p_max_failures: maxFailures,
      p_window_seconds: windowSeconds,
    });
    if (error) {
      console.warn(`[auth] login throttle check failed: ${error.code ?? "error"}`);
      return 0;
    }
    return typeof data === "number" && data > 0 ? data : 0;
  } catch (e) {
    console.warn(`[auth] login throttle check failed: ${e instanceof Error ? e.name : "error"}`);
    return 0;
  }
}

/** Records a failed attempt, or clears this email + IP's failures after a success. */
export async function recordLoginAttempt(email: string, ip: string, succeeded: boolean): Promise<void> {
  try {
    const { error } = await createAdminClient().rpc("login_throttle_record", {
      p_email: email,
      p_ip: ip,
      p_succeeded: succeeded,
    });
    if (error) console.warn(`[auth] login throttle record failed: ${error.code ?? "error"}`);
  } catch (e) {
    console.warn(`[auth] login throttle record failed: ${e instanceof Error ? e.name : "error"}`);
  }
}
