import { createClient } from "@supabase/supabase-js";

import { E2E_PASSWORD, E2E_USERS } from "./session";

/**
 * Removes every row a spec created, matched by its unique QA-E2E-<tag> prefix.
 * Runs as the admin user through the public API (RLS applies), so it needs only
 * NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (loaded from
 * .env.local by playwright.config.ts when present). Rows with history (an
 * assignment) cannot be deleted from the UI by design, so this is the only way
 * to leave the database as it was.
 */
export async function cleanupByPrefix(prefix: string): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error(
      `E2E cleanup needs NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY; rows with prefix ${prefix} were left behind.`,
    );
  }
  const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error: authError } = await supabase.auth.signInWithPassword({
    email: E2E_USERS.admin!,
    password: E2E_PASSWORD!,
  });
  if (authError) throw new Error(`E2E cleanup sign-in failed: ${authError.message}`);

  const like = `${prefix}%`;
  const [{ data: drivers }, { data: trucks }, { data: trailers }] = await Promise.all([
    supabase.from("drivers").select("id").like("driver_code", like),
    supabase.from("trucks").select("id").like("unit_number", like),
    supabase.from("trailers").select("id").like("unit_number", like),
  ]);
  const driverIds = (drivers ?? []).map((d) => d.id);
  const truckIds = (trucks ?? []).map((t) => t.id);
  const trailerIds = (trailers ?? []).map((t) => t.id);

  const check = (what: string, error: { message: string } | null) => {
    if (error) throw new Error(`E2E cleanup (${what}): ${error.message}`);
  };
  const ors = [
    driverIds.length ? `driver_id.in.(${driverIds.join(",")})` : null,
    driverIds.length ? `co_driver_id.in.(${driverIds.join(",")})` : null,
    truckIds.length ? `truck_id.in.(${truckIds.join(",")})` : null,
    trailerIds.length ? `trailer_id.in.(${trailerIds.join(",")})` : null,
  ].filter(Boolean);
  if (ors.length) {
    const { error } = await supabase.from("driver_assignments").delete().or(ors.join(","));
    check("driver_assignments", error);
  }
  if (driverIds.length) check("drivers", (await supabase.from("drivers").delete().in("id", driverIds)).error);
  if (truckIds.length) check("trucks", (await supabase.from("trucks").delete().in("id", truckIds)).error);
  if (trailerIds.length) check("trailers", (await supabase.from("trailers").delete().in("id", trailerIds)).error);

  await supabase.auth.signOut({ scope: "local" });
}
