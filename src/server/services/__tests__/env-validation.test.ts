import { describe, expect, it } from "vitest";

import { formatEnvReport, isProductionDeployment, validateProductionEnv } from "../env-validation";

/** Builds an obviously fake, unsigned JWT-shaped string carrying only a role claim. */
function fakeJwt(role: string): string {
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${enc({ alg: "none", typ: "JWT" })}.${enc({ role, note: "fake-test-value" })}.fake-signature`;
}

const FAKE = {
  url: "https://example-project.supabase.example",
  publishable: "sb_publishable_FAKE_TEST_VALUE_0000000000",
  secret: "sb_" + "secret_FAKE_TEST_VALUE_0000000000",
  cron: "fake-cron-secret-for-tests-".padEnd(64, "0"),
};

const good = {
  VERCEL_ENV: "production",
  NEXT_PUBLIC_SUPABASE_URL: FAKE.url,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: FAKE.publishable,
  SUPABASE_SECRET_KEY: FAKE.secret,
  APP_URL: "https://app.example.test",
  CRON_SECRET: FAKE.cron,
  ANTHROPIC_API_KEY: "fake-anthropic-key",
};

describe("validateProductionEnv", () => {
  it("passes a complete production environment", () => {
    expect(validateProductionEnv(good)).toEqual({ errors: [], warnings: [] });
  });

  it("detects production deployments", () => {
    expect(isProductionDeployment({ VERCEL_ENV: "production" })).toBe(true);
    expect(isProductionDeployment({ APP_ENV: "production" })).toBe(true);
    expect(isProductionDeployment({ VERCEL_ENV: "preview" })).toBe(false);
    expect(isProductionDeployment({ NODE_ENV: "production" })).toBe(false);
  });

  it("reports missing variables by name", () => {
    const { errors } = validateProductionEnv({ VERCEL_ENV: "production" });
    const text = errors.join("\n");
    for (const name of ["NEXT_PUBLIC_SUPABASE_URL", "APP_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY", "CRON_SECRET"]) {
      expect(text).toContain(name);
    }
  });

  it("requires https, non-local URLs and a long CRON_SECRET", () => {
    const { errors } = validateProductionEnv({
      ...good,
      APP_URL: "http://localhost:3000",
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
      CRON_SECRET: "short",
    });
    expect(errors.some((e) => e.startsWith("APP_URL must use https"))).toBe(true);
    expect(errors.some((e) => e.startsWith("NEXT_PUBLIC_SUPABASE_URL points to a local host"))).toBe(true);
    expect(errors.some((e) => e.startsWith("CRON_SECRET must be at least"))).toBe(true);
  });

  it("catches swapped Supabase keys (new and legacy formats)", () => {
    expect(
      validateProductionEnv({ ...good, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: FAKE.secret }).errors.join(" "),
    ).toContain("SECRET/service-role");
    expect(
      validateProductionEnv({ ...good, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: fakeJwt("service_role") }).errors.join(" "),
    ).toContain("SECRET/service-role");
    expect(validateProductionEnv({ ...good, SUPABASE_SECRET_KEY: fakeJwt("anon") }).errors.join(" ")).toContain(
      "publishable/anon",
    );
    expect(validateProductionEnv({ ...good, SUPABASE_SECRET_KEY: FAKE.publishable }).errors.join(" ")).toContain(
      "publishable/anon",
    );
  });

  it("rejects secret-looking NEXT_PUBLIC_ variables", () => {
    const { errors } = validateProductionEnv({ ...good, NEXT_PUBLIC_ANTHROPIC_API_KEY: "fake", NEXT_PUBLIC_CRON_SECRET: "fake" });
    expect(errors.filter((e) => e.includes("looks like a secret"))).toHaveLength(2);
  });

  it("warns (does not fail) about optional / script-only variables", () => {
    const { errors, warnings } = validateProductionEnv({
      ...good,
      ANTHROPIC_API_KEY: "",
      DEMO_USER_PASSWORD: "fake-demo-password",
    });
    expect(errors).toEqual([]);
    expect(warnings.join(" ")).toContain("ANTHROPIC_API_KEY");
    expect(warnings.join(" ")).toContain("DEMO_USER_PASSWORD");
  });

  it("never echoes values", () => {
    const env = { ...good, CRON_SECRET: "tiny-fake", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: FAKE.secret };
    const report = validateProductionEnv(env);
    const out = formatEnvReport(report) + report.warnings.join("");
    expect(out).not.toContain("tiny-fake");
    expect(out).not.toContain(FAKE.secret);
    expect(out).toContain("Values are never printed");
  });
});
