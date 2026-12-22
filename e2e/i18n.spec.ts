import { expect, test, type Page } from "@playwright/test";

/**
 * Phase 8 i18n (docs/I18N.md): the sign-in pages are served per language without
 * JavaScript, and a signed-in user switches language from the user menu (profile +
 * cookie) with the page re-rendering in place. Ends in English so other specs see en.
 */

const TITLES = { en: "Dashboard", ro: "Panou principal", ru: "Главная панель" } as const;

async function switchTo(page: Page, locale: keyof typeof TITLES) {
  await page.getByRole("button", { name: /Account menu|Meniul contului|Меню учётной записи/ }).click();
  await page.getByTestId("language-menu").click();
  await page.locator(`[data-locale="${locale}"]`).click();
  await expect(page.locator("h1").first()).toHaveText(TITLES[locale], { timeout: 20_000 });
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
}

test("sign-in page: language picker works without JavaScript and keeps the query", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/login?next=/drivers");
  await expect(page.locator("h1")).toHaveText("Sign in");
  await page.getByRole("button", { name: "Русский" }).click();
  await expect(page.locator("h1")).toHaveText("Вход");
  expect(new URL(page.url()).pathname).toBe("/login");
  expect(new URL(page.url()).searchParams.get("next")).toBe("/drivers");
  await page.getByRole("button", { name: "Română" }).click();
  await expect(page.getByRole("link", { name: "Ai uitat parola?" })).toBeVisible();
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("h1")).toHaveText("Sign in");
  await context.close();
});

test("sign-in page follows Accept-Language when no cookie is set", async ({ browser }) => {
  const context = await browser.newContext({ locale: "ro-RO" });
  const page = await context.newPage();
  await page.goto("/forgot-password");
  await expect(page.locator("h1")).toHaveText("Resetează parola");
  await expect(page.locator("html")).toHaveAttribute("lang", "ro");
  await context.close();
});

test("signed-in user switches language from the user menu", async ({ page }) => {
  const email = process.env.E2E_ADMIN_EMAIL ?? process.env.E2E_EMAIL;
  const password = process.env.E2E_PASSWORD;
  test.skip(!email || !password, "set E2E_ADMIN_EMAIL (or E2E_EMAIL) and E2E_PASSWORD to run");
  await page.goto("/login");
  await page.locator("#login-email").fill(email!);
  await page.locator("#login-password").fill(password!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/dashboard");
  try {
    await switchTo(page, "ro");
    await page.reload(); // persisted (profile + cookie)
    await expect(page.locator("h1").first()).toHaveText(TITLES.ro);
    await switchTo(page, "ru");
  } finally {
    await switchTo(page, "en");
  }
});
