import { existsSync } from "node:fs";

import { defineConfig, devices } from "@playwright/test";

/**
 * Browser checks against an already running server (`next start` / `next dev`).
 *   E2E_BASE_URL=http://localhost:3600 npm run test:e2e
 * Optional E2E_EMAIL / E2E_PASSWORD enable the successful-sign-in cases.
 * Optional E2E_ADMIN_EMAIL / E2E_DISPATCHER_EMAIL / E2E_SAFETY_EMAIL / E2E_PASSWORD
 * enable the Phase 2 role specs (drivers, fleet, dashboard links); they clean up
 * through the Supabase API using NEXT_PUBLIC_SUPABASE_URL / _PUBLISHABLE_KEY.
 */
// Public Supabase URL/key for spec cleanup; never overrides variables already set.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  // Every spec shares one database: files running side by side change each other's counts
  // (e.g. a Phase 3 spec puts a QA driver on "Driving" while the dashboard-count spec runs).
  workers: 1,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    // Talk to the local server directly, never through an HTTP(S) proxy from the environment.
    launchOptions: { args: ["--no-proxy-server"] },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
