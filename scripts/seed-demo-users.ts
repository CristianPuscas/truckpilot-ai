/**
 * LOCAL / PREVIEW ONLY. Creates the demo staff accounts and links demo
 * drivers to the demo dispatchers (drivers.dispatcher_id).
 *
 *   DEMO_USER_PASSWORD=… npm run seed:demo-users        (local Supabase only)
 *   npm run seed:demo-users -- --force-demo             (non-local preview branch)
 *
 * Refuses to run when NODE_ENV=production, or when the Supabase URL is not
 * local unless --force-demo is given. Idempotent: re-running resets the demo
 * users' passwords to DEMO_USER_PASSWORD and re-applies roles.
 */
import {
  assertStrongPassword,
  createScriptAdminClient,
  loadEnv,
  main,
  requireEnv,
  upsertStaffUser,
  type AppRole,
} from "./_lib";

const DEMO_USERS: { email: string; fullName: string; role: AppRole }[] = [
  { email: "demo.admin@truckpilot-demo.test", fullName: "Demo Admin", role: "admin" },
  { email: "demo.dispatcher@truckpilot-demo.test", fullName: "Demo Dispatcher One", role: "dispatcher" },
  { email: "demo.dispatcher2@truckpilot-demo.test", fullName: "Demo Dispatcher Two", role: "dispatcher" },
  { email: "demo.safety@truckpilot-demo.test", fullName: "Demo Safety Lead", role: "safety" },
];

function isLocalUrl(url: string): boolean {
  try {
    const { hostname } = new URL(url);
    return ["localhost", "127.0.0.1", "::1", "[::1]", "host.docker.internal"].includes(hostname);
  } catch {
    return false;
  }
}

void main(async () => {
  loadEnv();
  const force = process.argv.includes("--force-demo");
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to seed demo users with NODE_ENV=production.");
  }
  const password = requireEnv("DEMO_USER_PASSWORD");
  assertStrongPassword(password, "DEMO_USER_PASSWORD");

  const { url, client } = createScriptAdminClient();
  if (!isLocalUrl(url) && !force) {
    throw new Error(`Refusing to seed demo users on non-local Supabase (${url}). Pass --force-demo for a preview branch.`);
  }

  console.log(`Seeding demo users on ${url} …`);
  const ids = new Map<string, string>();
  for (const user of DEMO_USERS) {
    const { id, created } = await upsertStaffUser(client, { ...user, password, resetPassword: true });
    ids.set(user.email, id);
    console.log(`  ${created ? "+ created" : "~ updated"}  ${user.role.padEnd(10)} ${user.email}`);
  }

  // Link demo drivers to the two demo dispatchers ("My drivers").
  const { data: drivers, error } = await client
    .from("drivers")
    .select("id, driver_code, employment_status")
    .like("driver_code", "DEMO-%")
    .order("driver_code");
  if (error) throw new Error(`Reading demo drivers failed: ${error.message}`);
  if (!drivers || drivers.length === 0) {
    console.log("  (no DEMO-* drivers found; run `npm run db:reset` to load supabase/seed.sql, then re-run)");
    return;
  }

  const d1 = ids.get("demo.dispatcher@truckpilot-demo.test")!;
  const d2 = ids.get("demo.dispatcher2@truckpilot-demo.test")!;
  // Active drivers alternate in blocks: first half → dispatcher one, second half → dispatcher two.
  // The last active driver is left unassigned to demo the "All drivers" scope.
  const active = drivers.filter((d) => d.employment_status === "active");
  const assignable = active.slice(0, Math.max(0, active.length - 1));
  const half = Math.ceil(assignable.length / 2);
  const plan = new Map<string, string | null>();
  for (const d of drivers) plan.set(d.id, null);
  assignable.forEach((d, i) => plan.set(d.id, i < half ? d1 : d2));

  for (const [dispatcherId, label] of [
    [d1, "Demo Dispatcher One"],
    [d2, "Demo Dispatcher Two"],
    [null, "unassigned"],
  ] as const) {
    const driverIds = [...plan.entries()].filter(([, v]) => v === dispatcherId).map(([k]) => k);
    if (driverIds.length === 0) continue;
    const { error: updateError } = await client
      .from("drivers")
      .update({ dispatcher_id: dispatcherId })
      .in("id", driverIds);
    if (updateError) throw new Error(`Linking drivers to ${label} failed: ${updateError.message}`);
    const codes = drivers.filter((d) => driverIds.includes(d.id)).map((d) => d.driver_code);
    console.log(`  → ${label}: ${codes.join(", ")}`);
  }
  console.log("✔ Demo users ready. Password: value of DEMO_USER_PASSWORD.");
});
