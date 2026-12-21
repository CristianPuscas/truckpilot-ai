import { expect, test, type Browser, type Page } from "@playwright/test";

import { cleanupByPrefix } from "./support/cleanup";
import { hasRoleCredentials, runTag, selectOption, signIn, SKIP_REASON, tableTotal } from "./support/session";

/**
 * Phase 2 — Drivers module, per role:
 *  - dispatcher: read-only, "My drivers" by default;
 *  - admin: create → duplicate code / CDL errors → assign equipment → deactivate
 *    → delete (refused: history) and delete of a driver without history;
 *  - dashboard: every Driver status / Availability link opens a Drivers list
 *    whose row count equals the number shown in the widget (admin, dispatcher).
 * Rows are tagged QA-E2E-<tag>-* and removed in afterAll.
 */

test.skip(!hasRoleCredentials, SKIP_REASON);

const TAG = runTag();
const PREFIX = `QA-E2E-${TAG}`;
const isoDate = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

test.afterAll(async () => {
  if (hasRoleCredentials) await cleanupByPrefix(PREFIX);
});

async function openAddDriver(page: Page) {
  await page.goto("/drivers");
  await page.getByRole("button", { name: "Add driver" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add driver" });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function fillDriver(page: Page, d: { name: string; code: string; cdl: string }) {
  await page.locator("#driver-fullName").fill(d.name);
  await page.locator("#driver-driverCode").fill(d.code);
  await page.locator("#driver-cdlNumber").fill(d.cdl);
  await selectOption(page, "driver-cdlState", /^TX · /);
  await page.locator("#driver-cdlExpiresOn").fill(isoDate(700));
}

test.describe("drivers — dispatcher", () => {
  test("read-only, and the list defaults to My drivers", async ({ browser }) => {
    const { context, page } = await signIn(browser, "dispatcher");
    await page.goto("/drivers");

    await expect(page.getByRole("radio", { name: "My drivers" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByText("Driver records are maintained by Admin and Safety.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Add driver" })).toHaveCount(0);
    const mine = await tableTotal(page);

    // Explicit scope=mine is the same set; scope=all is the whole fleet.
    await page.goto("/drivers?scope=mine");
    expect(await tableTotal(page)).toBe(mine);
    await page.goto("/drivers?scope=all");
    await expect(page.getByRole("radio", { name: "All drivers" })).toHaveAttribute("aria-checked", "true");
    expect(await tableTotal(page)).toBeGreaterThanOrEqual(mine);

    // Row menu: view only — no edit, deactivate or delete.
    await page.getByRole("button", { name: "Row actions" }).first().click();
    await expect(page.getByRole("menuitem", { name: "View" })).toBeVisible();
    for (const name of ["Edit", "Deactivate", "Delete"]) {
      await expect(page.getByRole("menuitem", { name })).toHaveCount(0);
    }
    await page.keyboard.press("Escape");

    // Detail page: no edit / more actions.
    await page.locator("tbody a[href^='/drivers/']").first().click();
    await page.waitForURL(/\/drivers\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: "Edit" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "More driver actions" })).toHaveCount(0);
    await context.close();
  });
});

test.describe.serial("drivers — admin lifecycle", () => {
  const driverA = { name: `QA E2E Driver A ${TAG}`, code: `${PREFIX}-A`, cdl: `QAE2E-${TAG}-1` };
  const driverB = { name: `QA E2E Driver B ${TAG}`, code: `${PREFIX}-B`, cdl: `QAE2E${TAG}2` };
  const truckUnit = `${PREFIX}-T`;
  let admin: { page: Page; close: () => Promise<void> };
  let driverAUrl = "";

  test.beforeAll(async ({ browser }: { browser: Browser }) => {
    const { context, page } = await signIn(browser, "admin");
    admin = { page, close: () => context.close() };
  });
  test.afterAll(async () => {
    await admin?.close();
  });

  test("create a driver (CDL is stored without hyphens)", async () => {
    const { page } = admin;
    const dialog = await openAddDriver(page);
    await fillDriver(page, driverA);
    await dialog.getByRole("button", { name: "Add driver" }).click();
    await page.waitForURL(/\/drivers\/[0-9a-f-]{36}$/);
    driverAUrl = new URL(page.url()).pathname;
    await expect(page.getByRole("heading", { level: 1, name: driverA.name })).toBeVisible();
    await expect(page.getByText(driverA.cdl.replace(/-/g, "")).first()).toBeVisible();
  });

  test("duplicate driver code and duplicate CDL (hyphens ignored) are friendly errors", async () => {
    const { page } = admin;
    let dialog = await openAddDriver(page);
    await fillDriver(page, { name: `QA E2E Dup ${TAG}`, code: driverA.code, cdl: `QAE2E${TAG}9` });
    await dialog.getByRole("button", { name: "Add driver" }).click();
    await expect(dialog.getByText(`Driver code ${driverA.code} is already used by ${driverA.name}.`)).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();

    dialog = await openAddDriver(page);
    // Same CDL as driver A, typed without hyphens.
    await fillDriver(page, { name: `QA E2E Dup ${TAG}`, code: `${PREFIX}-C`, cdl: driverA.cdl.replace(/-/g, "") });
    await dialog.getByRole("button", { name: "Add driver" }).click();
    await expect(dialog.getByText(/is already on file for/)).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();

    // Search with the hyphenated CDL still finds the driver.
    await page.goto(`/drivers?q=${encodeURIComponent(driverA.cdl)}`);
    await expect(page.getByRole("link", { name: driverA.name })).toBeVisible();
    expect(await tableTotal(page)).toBe(1);
  });

  test("assign equipment", async () => {
    const { page } = admin;
    // A truck of our own, so the run never touches seed assignments.
    await page.goto("/trucks");
    await page.getByRole("button", { name: "Add truck" }).click();
    const truckDialog = page.getByRole("dialog", { name: "Add a truck" });
    await page.locator("#truck-form-unit").fill(truckUnit);
    await truckDialog.getByRole("button", { name: "Add truck" }).click();
    await expect(truckDialog).toBeHidden();

    await page.goto(driverAUrl);
    await page.getByRole("button", { name: "Assign equipment" }).click();
    const dialog = page.getByRole("dialog", { name: "Assign equipment" });
    await selectOption(page, "assign-truck", new RegExp(truckUnit));
    await dialog.getByRole("button", { name: "Save assignment" }).click();
    await expect(page.getByText(`Equipment assigned to ${driverA.name}`)).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(truckUnit).first()).toBeVisible();
  });

  test("deactivate ends the assignment; delete is refused because of history", async () => {
    const { page } = admin;
    await page.goto(driverAUrl);
    await page.getByRole("button", { name: "More driver actions" }).click();
    await page.getByRole("menuitem", { name: "Deactivate" }).click();
    const confirm = page.getByRole("alertdialog");
    await confirm.getByRole("button", { name: "Deactivate" }).click();
    await expect(page.getByText(`${driverA.name} is now inactive`)).toBeVisible();
    await expect(page.getByText("1 active assignment was ended.")).toBeVisible();

    await page.getByRole("button", { name: "More driver actions" }).click();
    await page.getByRole("menuitem", { name: "Delete permanently" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete driver" }).click();
    await expect(page.getByText("Driver has history; deactivate instead.")).toBeVisible();
  });

  test("a driver without history can be deleted", async () => {
    const { page } = admin;
    const dialog = await openAddDriver(page);
    await fillDriver(page, driverB);
    await dialog.getByRole("button", { name: "Add driver" }).click();
    await page.waitForURL(/\/drivers\/[0-9a-f-]{36}$/);

    await page.getByRole("button", { name: "More driver actions" }).click();
    await page.getByRole("menuitem", { name: "Delete permanently" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete driver" }).click();
    await expect(page.getByText(`${driverB.name} was deleted`)).toBeVisible();

    await page.goto(`/drivers?q=${encodeURIComponent(driverB.code)}&status=active,on_leave,inactive,terminated`);
    expect(await tableTotal(page)).toBe(0);
  });
});

/** Widget number + drill-down href for every Driver status / Availability link. */
async function driverStatusLinks(page: Page) {
  const section = page.locator("section").filter({
    has: page.getByRole("heading", { level: 2, name: "Driver status", exact: true }),
  });
  await expect(section.locator("a[href^='/drivers?']").first()).toBeVisible();
  const links: { label: string; href: string; count: number }[] = [];

  for (const a of await section.locator("li:has(a[href^='/drivers?activity='])").all()) {
    const link = a.locator("a");
    links.push({
      label: (await link.innerText()).trim(),
      href: (await link.getAttribute("href"))!,
      count: Number(await a.locator(":scope > span").last().innerText()),
    });
  }
  for (const link of await section.locator("a[href^='/drivers?availability=']").all()) {
    links.push({
      label: (await link.locator("span").first().innerText()).trim(),
      href: (await link.getAttribute("href"))!,
      count: Number(await link.locator(":scope > span").last().innerText()),
    });
  }
  return links;
}

test.describe("dashboard driver links", () => {
  for (const [role, dashboards] of [
    ["admin", ["/dashboard"]],
    ["dispatcher", ["/dashboard", "/dashboard?scope=mine"]],
  ] as const) {
    test(`${role}: list counts equal the Driver status widget`, async ({ browser }) => {
      const { context, page } = await signIn(browser, role);
      for (const dashboard of dashboards) {
        await page.goto(dashboard);
        const links = await driverStatusLinks(page);
        expect(links).toHaveLength(9); // 6 duty states + 3 availability buckets
        const scope = dashboard.includes("scope=mine") ? "mine" : "all";
        for (const { label, href, count } of links) {
          expect(href, label).toContain("status=active");
          expect(href, label).toContain(`scope=${scope}`);
          await page.goto(href);
          expect(await tableTotal(page), `${dashboard} → ${label} (${href})`).toBe(count);
        }
      }
      await context.close();
    });
  }
});
