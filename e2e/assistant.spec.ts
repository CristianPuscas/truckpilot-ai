import path from "node:path";

import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

import { E2E_PASSWORD, E2E_USERS, hasRoleCredentials, signIn, SKIP_REASON } from "./support/session";

/**
 * Phase 6 — AI UI against a running `next start` WITHOUT ANTHROPIC_API_KEY:
 *  1. /assistant shows the "not configured" state, the HOS disclaimer, the suggested prompts
 *     (SPEC §12) and the conversation list; the composer is disabled; the SSE route answers
 *     with an `error` event NOT_CONFIGURED (no model call).
 *  2. Driver detail: "Summarize last 7 days" shows the same not-configured notice.
 *  3. Documents preview sheet: the "AI analysis" panel shows the not-configured notice and
 *     "Analyze with AI" is disabled.
 * Read-only: nothing is created. Optional SCREENSHOT_DIR saves phase6-assistant.png (2x).
 */

test.skip(!hasRoleCredentials, SKIP_REASON);
test.describe.configure({ mode: "serial" });
test.setTimeout(60_000);

const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR;
const NOT_CONFIGURED = "AI assistant not configured (set ANTHROPIC_API_KEY on the server)";

test("assistant page shows the not-configured state and the SSE route agrees", async ({ browser }) => {
  const { context, page } = await signIn(browser, "dispatcher");
  await page.goto("/assistant");
  const notice = page.getByTestId("ai-state-NOT_CONFIGURED");
  await expect(notice).toBeVisible();
  await expect(notice).toContainText(NOT_CONFIGURED);
  await expect(page.locator('[data-slot="hos-disclaimer"]')).toBeVisible();
  await expect(page.getByTestId("assistant-conversations")).toBeVisible();
  const suggestions = page.getByRole("list", { name: "Suggested questions" });
  await expect(suggestions.getByRole("button")).toHaveCount(6);
  await expect(suggestions.getByRole("button", { name: "Which drivers can't drive right now, and why?" })).toBeDisabled();
  await expect(page.locator("#assistant-input")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();

  // Keyboard: the driver picker is reachable and opens with the keyboard.
  await page.locator("#assistant-driver").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByPlaceholder("Search drivers…")).toBeVisible();
  await page.keyboard.press("Escape");

  // The route streams a single NOT_CONFIGURED error event.
  const res = await page.request.post("/api/assistant", { data: { message: "Which drivers can't drive?" } });
  expect(res.headers()["content-type"]).toContain("text/event-stream");
  const body = await res.text();
  expect(body).toContain('"type":"error"');
  expect(body).toContain('"code":"NOT_CONFIGURED"');
  await context.close();
});

async function adminApi() {
  const api = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await api.auth.signInWithPassword({ email: E2E_USERS.admin!, password: E2E_PASSWORD! });
  if (error) throw error;
  return api;
}

test("driver page: Summarize last 7 days shows the not-configured notice", async ({ browser }) => {
  const api = await adminApi();
  const { data: driver } = await api.from("drivers").select("id").eq("employment_status", "active").limit(1).maybeSingle();
  test.skip(!driver, "no active drivers in the database");
  const { context, page } = await signIn(browser, "safety");
  await page.goto(`/drivers/${driver!.id}`);
  await page.getByRole("button", { name: "Summarize last 7 days" }).click();
  const summary = page.getByTestId("driver-ai-summary");
  await expect(summary.getByTestId("ai-state-NOT_CONFIGURED")).toBeVisible();
  await summary.getByRole("button", { name: "Close summary" }).click();
  await expect(summary.getByTestId("ai-state-NOT_CONFIGURED")).toHaveCount(0);
  await context.close();
});

test("document preview: Analyze with AI is unavailable without a key", async ({ browser }) => {
  const api = await adminApi();
  const { data: doc } = await api.from("documents").select("id").is("archived_at", null).limit(1).maybeSingle();
  test.skip(!doc, "no documents in the database");

  const { context, page } = await signIn(browser, "admin");
  await page.goto(`/documents?doc=${doc!.id}`);
  const panel = page.getByTestId("document-preview-sheet").getByTestId("document-ai-analysis");
  await expect(panel.getByTestId("ai-state-NOT_CONFIGURED")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Analyze with AI" })).toBeDisabled();
  await context.close();
});

test("screenshot", async ({ browser }) => {
  test.skip(!SCREENSHOT_DIR, "set SCREENSHOT_DIR to save phase6-assistant.png");
  const ctx = await browser.newContext({ deviceScaleFactor: 2, viewport: { width: 1440, height: 1000 } });
  const p = await ctx.newPage();
  await p.goto("/login");
  await p.locator("#login-email").fill(E2E_USERS.dispatcher!);
  await p.locator("#login-password").fill(E2E_PASSWORD!);
  await p.getByRole("button", { name: "Sign in" }).click();
  await p.waitForURL((url) => url.pathname === "/dashboard", { timeout: 30_000 });
  await p.goto("/assistant");
  await expect(p.getByTestId("ai-state-NOT_CONFIGURED")).toBeVisible();
  await p.screenshot({ path: path.join(SCREENSHOT_DIR!, "phase6-assistant.png") });
  await ctx.close();
});
