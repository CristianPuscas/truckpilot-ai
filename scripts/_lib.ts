/**
 * Shared helpers for local maintenance scripts (run with `tsx`).
 * Scripts create their own service-role client instead of importing
 * src/lib/supabase/admin.ts, because that module is `server-only` (Next).
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { createClient } from "@supabase/supabase-js";

import type { Database } from "../src/lib/supabase/database.types";

/** npm scripts run from the repository root. */
export const ROOT = process.cwd();

/** Loads .env.local then .env (existing process env wins). */
export function loadEnv(): void {
  for (const file of [".env.local", ".env"]) {
    const path = resolve(ROOT, file);
    if (existsSync(path)) process.loadEnvFile(path);
  }
}

export function requireEnv(name: string, ...fallbacks: string[]): string {
  for (const key of [name, ...fallbacks]) {
    const value = process.env[key];
    if (value && value.trim()) return value.trim();
  }
  throw new Error(`Missing environment variable ${[name, ...fallbacks].join(" / ")}`);
}

export function createScriptAdminClient() {
  const url = requireEnv("NEXT_PUBLIC_SUPABASE_URL");
  const key = requireEnv("SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY");
  return {
    url,
    client: createClient<Database>(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    }),
  };
}

export type ScriptAdminClient = ReturnType<typeof createScriptAdminClient>["client"];
export type AppRole = Database["public"]["Enums"]["app_role"];

export const PASSWORD_MIN_LENGTH = 12;

export function assertStrongPassword(password: string, label: string): void {
  if (password.length < PASSWORD_MIN_LENGTH) {
    throw new Error(`${label} must be at least ${PASSWORD_MIN_LENGTH} characters`);
  }
  if (!/[A-Za-z]/.test(password) || !/[^A-Za-z]/.test(password)) {
    throw new Error(`${label} must mix letters with numbers or symbols`);
  }
}

/**
 * Creates the staff user, or (if it exists) brings it to the requested state:
 * role in app_metadata + profile, active, unbanned. Returns the user id.
 */
export async function upsertStaffUser(
  admin: ScriptAdminClient,
  opts: { email: string; fullName: string; role: AppRole; password: string; resetPassword: boolean },
): Promise<{ id: string; created: boolean }> {
  const email = opts.email.trim().toLowerCase();
  const { data: existing, error: lookupError } = await admin
    .from("profiles")
    .select("id")
    .eq("email", email)
    .maybeSingle();
  if (lookupError) throw new Error(`Profile lookup failed for ${email}: ${lookupError.message}`);

  let id: string;
  let created = false;
  if (existing) {
    id = existing.id;
    const { error } = await admin.auth.admin.updateUserById(id, {
      app_metadata: { app_role: opts.role },
      user_metadata: { full_name: opts.fullName },
      ban_duration: "none",
      email_confirm: true,
      ...(opts.resetPassword ? { password: opts.password } : {}),
    });
    if (error) throw new Error(`Updating auth user ${email} failed: ${error.message}`);
  } else {
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: opts.password,
      email_confirm: true,
      app_metadata: { app_role: opts.role },
      user_metadata: { full_name: opts.fullName },
    });
    if (error || !data.user) throw new Error(`Creating auth user ${email} failed: ${error?.message}`);
    id = data.user.id;
    created = true;
  }

  const { error: profileError } = await admin
    .from("profiles")
    .update({ role: opts.role, is_active: true, full_name: opts.fullName })
    .eq("id", id);
  if (profileError) throw new Error(`Updating profile ${email} failed: ${profileError.message}`);
  return { id, created };
}

export async function main(fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    console.error(`\n✖ ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
}
