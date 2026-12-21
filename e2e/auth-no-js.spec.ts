import { expect, test, type BrowserContext, type Page } from "@playwright/test";

/**
 * If a page never hydrates (stale chunks after a deploy, JS disabled), the auth
 * forms must still submit with POST to their server action — never fall back to
 * a native GET that would put credentials in the query string (URL, history,
 * proxy and server logs).
 */

const CANARY_PASSWORD = "Canary-NoJs-Pw-0001";

/** Records every URL the context requests or navigates to. */
function trackUrls(context: BrowserContext): string[] {
  const urls: string[] = [];
  context.on("request", (request) => urls.push(request.url()));
  return urls;
}

async function noJsPage(browser: import("@playwright/test").Browser) {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const urls = trackUrls(context);
  const page = await context.newPage();
  page.on("framenavigated", (frame) => urls.push(frame.url()));
  return { context, page, urls };
}

async function expectPostForm(page: Page, selector: string) {
  const form = page.locator("form").filter({ has: page.locator(selector) });
  await expect(form).toHaveCount(1);
  expect((await form.getAttribute("method"))?.toLowerCase()).toBe("post");
}

function expectNotInUrls(urls: string[], secret: string) {
  const leaked = urls.filter((u) => u.includes(secret) || u.includes(encodeURIComponent(secret)));
  expect(leaked, "secret found in a URL").toEqual([]);
}

test.describe("auth forms without JavaScript", () => {
  test("login with a wrong password POSTs and never puts the password in a URL", async ({ browser }) => {
    const { context, page, urls } = await noJsPage(browser);
    await page.goto("/login");
    await expectPostForm(page, "#login-password");

    await page.locator("#login-email").fill("nobody@truckpilot-demo.test");
    await page.locator("#login-password").fill(CANARY_PASSWORD);
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === "POST"),
      page.getByRole("button", { name: "Sign in" }).click(),
    ]);
    expect(response.request().method()).toBe("POST");
    await page.waitForLoadState("load");

    await expect(page.getByText("Incorrect email or password.")).toBeVisible();
    expect(new URL(page.url()).search).toBe("");
    expectNotInUrls(urls, CANARY_PASSWORD);
    await context.close();
  });

  test("login with valid credentials works without JavaScript", async ({ browser }) => {
    const email = process.env.E2E_EMAIL;
    const password = process.env.E2E_PASSWORD;
    test.skip(!email || !password, "set E2E_EMAIL and E2E_PASSWORD to run");

    const { context, page, urls } = await noJsPage(browser);
    await page.goto("/login");
    await page.locator("#login-email").fill(email!);
    await page.locator("#login-password").fill(password!);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL((url) => url.pathname === "/dashboard" || url.pathname === "/set-password");

    expectNotInUrls(urls, password!);
    await context.close();
  });

  test("login on a page that never hydrates (stale chunks) POSTs, no password in a URL", async ({ browser }) => {
    // JavaScript is on, but the app's JS chunks fail to load (e.g. after a deploy).
    const context = await browser.newContext();
    const urls = trackUrls(context);
    await context.route("**/_next/static/chunks/**", (route) => route.abort());
    const page = await context.newPage();
    await page.goto("/login");
    await expectPostForm(page, "#login-password");

    await page.locator("#login-email").fill("nobody@truckpilot-demo.test");
    await page.locator("#login-password").fill(CANARY_PASSWORD);
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === "POST"),
      page.getByRole("button", { name: "Sign in" }).click(),
    ]);
    expect(response.request().method()).toBe("POST");
    await page.waitForLoadState("load");

    expectNotInUrls(urls, CANARY_PASSWORD);
    await context.close();
  });

  test("forgot-password form POSTs to its server action", async ({ browser }) => {
    const { context, page, urls } = await noJsPage(browser);
    await page.goto("/forgot-password");
    await expectPostForm(page, "#forgot-email");

    await page.locator("#forgot-email").fill("nobody@truckpilot-demo.test");
    await page.getByRole("button", { name: "Send reset link" }).click();
    await page.waitForLoadState("load");

    await expect(page.getByText("Check your inbox")).toBeVisible();
    expectNotInUrls(urls, "nobody@truckpilot-demo.test");
    await context.close();
  });
});
