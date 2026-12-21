import { defineConfig, devices } from "@playwright/test";

/**
 * Browser checks against an already running server (`next start` / `next dev`).
 *   E2E_BASE_URL=http://localhost:3600 npm run test:e2e
 * Optional E2E_EMAIL / E2E_PASSWORD enable the successful-sign-in cases.
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    // Talk to the local server directly, never through an HTTP(S) proxy from the environment.
    launchOptions: { args: ["--no-proxy-server"] },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
