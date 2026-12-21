import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";

/**
 * Demo/staff accounts for the Phase 2 role checks. Every spec that signs in
 * skips itself unless all four variables are set (see README → Tests).
 */
export const E2E_USERS = {
  admin: process.env.E2E_ADMIN_EMAIL,
  dispatcher: process.env.E2E_DISPATCHER_EMAIL,
  safety: process.env.E2E_SAFETY_EMAIL,
} as const;
export const E2E_PASSWORD = process.env.E2E_PASSWORD;
export type E2ERole = keyof typeof E2E_USERS;

export const hasRoleCredentials = Boolean(
  E2E_USERS.admin && E2E_USERS.dispatcher && E2E_USERS.safety && E2E_PASSWORD,
);
export const SKIP_REASON =
  "set E2E_ADMIN_EMAIL, E2E_DISPATCHER_EMAIL, E2E_SAFETY_EMAIL and E2E_PASSWORD to run";

/**
 * Unique prefix for every row a run creates (driver codes, truck units, CDLs).
 * Driver codes allow 2–20 letters/digits/hyphens: "QA-E2E-" + 6 chars + "-X" = 15.
 */
export function runTag(): string {
  return Date.now().toString(36).slice(-6).toUpperCase();
}

/** Signs in through the real login form; returns a page on /dashboard. */
export async function signIn(browser: Browser, role: E2ERole): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("/login");
  await page.locator("#login-email").fill(E2E_USERS[role]!);
  await page.locator("#login-password").fill(E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname === "/dashboard", { timeout: 30_000 });
  return { context, page };
}

/**
 * Total rows of the current DataTable: "1–25 of 42" → 42; the filtered empty
 * state → 0. Waits until one of the two is rendered.
 */
export async function tableTotal(page: Page): Promise<number> {
  const pagination = page.getByText(/^\d+–\d+ of [\d,]+$/);
  const empty = page.getByText("No results match your filters");
  await expect(pagination.or(empty).first()).toBeVisible();
  if (await empty.isVisible()) return 0;
  const text = (await pagination.first().textContent()) ?? "";
  return Number(text.split(" of ")[1]!.replace(/,/g, ""));
}

/** Picks an option in a shadcn/Radix Select by its trigger id. */
export async function selectOption(page: Page, triggerId: string, option: string | RegExp) {
  await page.locator(`#${triggerId}`).click();
  await page.getByRole("option", { name: option }).click();
}
