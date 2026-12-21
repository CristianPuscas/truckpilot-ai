/**
 * Creates (or repairs) the first admin account. There is no public signup,
 * so this is how a fresh environment gets its first user.
 *
 *   BOOTSTRAP_ADMIN_EMAIL=… BOOTSTRAP_ADMIN_PASSWORD=… BOOTSTRAP_ADMIN_NAME=… npm run bootstrap:admin
 *
 * Idempotent: if the user exists it is made an active admin again. The
 * password is only changed for an existing user with --reset-password.
 */
import {
  assertStrongPassword,
  createScriptAdminClient,
  loadEnv,
  main,
  requireEnv,
  upsertStaffUser,
} from "./_lib";

void main(async () => {
  loadEnv();
  const email = requireEnv("BOOTSTRAP_ADMIN_EMAIL").toLowerCase();
  const password = requireEnv("BOOTSTRAP_ADMIN_PASSWORD");
  const fullName = process.env.BOOTSTRAP_ADMIN_NAME?.trim() || "Administrator";
  const resetPassword = process.argv.includes("--reset-password");

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("BOOTSTRAP_ADMIN_EMAIL is not a valid email");
  assertStrongPassword(password, "BOOTSTRAP_ADMIN_PASSWORD");

  const { url, client } = createScriptAdminClient();
  console.log(`Bootstrapping admin ${email} on ${url} …`);
  const { id, created } = await upsertStaffUser(client, {
    email,
    fullName,
    role: "admin",
    password,
    resetPassword,
  });
  console.log(
    created
      ? `✔ Created admin ${email} (${id}).`
      : `✔ ${email} (${id}) is an active admin${resetPassword ? " and the password was reset" : ""}.`,
  );
});
