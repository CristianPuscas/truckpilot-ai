/**
 * Next.js instrumentation hook: runs once when a server instance starts.
 * Production deployments (VERCEL_ENV=production or APP_ENV=production) fail fast
 * on a broken environment; preview deployments log the same findings as warnings.
 * Messages name variables only, never values (src/server/services/env-validation.ts).
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { formatEnvReport, isProductionDeployment, validateProductionEnv } = await import("./server/services/env-validation");

  const env = process.env as Record<string, string | undefined>;
  const production = isProductionDeployment(env);
  if (!production && env.VERCEL_ENV !== "preview") return;

  const report = validateProductionEnv(env);
  for (const warning of report.warnings) {
    console.warn(JSON.stringify({ level: "warn", source: "env", event: "env.warning", message: warning }));
  }
  if (!report.errors.length) return;
  if (production) throw new Error(formatEnvReport(report));
  for (const error of report.errors) {
    console.warn(JSON.stringify({ level: "warn", source: "env", event: "env.preview_problem", message: error }));
  }
}
