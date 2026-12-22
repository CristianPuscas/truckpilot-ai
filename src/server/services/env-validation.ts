/**
 * Production environment validation (Phase 7). Pure: takes an env record, returns
 * problems by VARIABLE NAME only — values are never echoed, so the messages are safe
 * to print in build/runtime logs.
 *
 * Enforced (errors fail the server start, see src/instrumentation.ts) when the
 * deployment is production: VERCEL_ENV=production, or APP_ENV=production for
 * non-Vercel hosts. Preview deployments get the same checks as warnings.
 * Local `next dev` / `next start` are not affected.
 */

/** Minimum CRON_SECRET length (`openssl rand -hex 32` gives 64 characters). */
export const CRON_SECRET_MIN_LENGTH = 32;

export type EnvRecord = Record<string, string | undefined>;
export type EnvReport = { errors: string[]; warnings: string[] };

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0", "host.docker.internal"]);
/** Names that must never be NEXT_PUBLIC_ (would be inlined into the browser bundle). */
const SECRET_NAME = /(SECRET|SERVICE_ROLE|ANTHROPIC|CRON|PASSWORD|PRIVATE|TOKEN)/i;

export function isProductionDeployment(env: EnvRecord): boolean {
  return env.VERCEL_ENV === "production" || env.APP_ENV === "production";
}

function val(env: EnvRecord, ...names: string[]): string | undefined {
  for (const n of names) {
    const v = env[n]?.trim();
    if (v) return v;
  }
  return undefined;
}

function checkPublicHttpsUrl(name: string, value: string | undefined, errors: string[]): void {
  if (!value) {
    errors.push(`${name} is not set.`);
    return;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    errors.push(`${name} is not a valid absolute URL.`);
    return;
  }
  if (url.protocol !== "https:") errors.push(`${name} must use https:// in production.`);
  if (LOCAL_HOSTS.has(url.hostname)) errors.push(`${name} points to a local host; use the production URL.`);
}

/** Role claim of a legacy Supabase JWT key, if the value looks like one. */
function jwtRole(value: string): string | null {
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as { role?: unknown };
    return typeof payload.role === "string" ? payload.role : null;
  } catch {
    return null;
  }
}

export function validateProductionEnv(env: EnvRecord): EnvReport {
  const errors: string[] = [];
  const warnings: string[] = [];

  checkPublicHttpsUrl("NEXT_PUBLIC_SUPABASE_URL", val(env, "NEXT_PUBLIC_SUPABASE_URL"), errors);
  checkPublicHttpsUrl("APP_URL", val(env, "APP_URL"), errors);

  const publicKey = val(env, "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY");
  if (!publicKey) {
    errors.push("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (or NEXT_PUBLIC_SUPABASE_ANON_KEY) is not set.");
  } else if (publicKey.startsWith("sb_secret_") || jwtRole(publicKey) === "service_role") {
    errors.push("The NEXT_PUBLIC_ Supabase key is a SECRET/service-role key. Use the publishable (anon) key and rotate the exposed secret.");
  }

  const secretKey = val(env, "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY");
  if (!secretKey) {
    errors.push("SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) is not set.");
  } else if (secretKey.startsWith("sb_publishable_") || jwtRole(secretKey) === "anon") {
    errors.push("SUPABASE_SECRET_KEY holds the publishable/anon key; it must be the secret (service-role) key.");
  } else if (publicKey && secretKey === publicKey) {
    errors.push("SUPABASE_SECRET_KEY must differ from the publishable key.");
  }

  const cron = val(env, "CRON_SECRET");
  if (!cron) errors.push(`CRON_SECRET is not set (scheduled jobs would be refused). Generate one with: openssl rand -hex 32`);
  else if (cron.length < CRON_SECRET_MIN_LENGTH) errors.push(`CRON_SECRET must be at least ${CRON_SECRET_MIN_LENGTH} characters.`);

  for (const name of Object.keys(env)) {
    if (name.startsWith("NEXT_PUBLIC_") && SECRET_NAME.test(name.slice("NEXT_PUBLIC_".length)) && env[name]) {
      errors.push(`${name} looks like a secret but is NEXT_PUBLIC_ (shipped to every browser). Remove it and rotate the value.`);
    }
  }

  if (!val(env, "ANTHROPIC_API_KEY")) warnings.push("ANTHROPIC_API_KEY is not set: the AI assistant and document analysis are disabled.");
  for (const name of ["DEMO_USER_PASSWORD", "BOOTSTRAP_ADMIN_PASSWORD"]) {
    if (val(env, name)) warnings.push(`${name} is set in the deployment environment; it is for local scripts only — remove it.`);
  }

  return { errors, warnings };
}

export function formatEnvReport(report: EnvReport): string {
  const lines = ["Invalid production environment configuration:"];
  for (const e of report.errors) lines.push(`  - ${e}`);
  lines.push("See docs/RUNBOOK.md (Vercel environment variables). Values are never printed.");
  return lines.join("\n");
}
