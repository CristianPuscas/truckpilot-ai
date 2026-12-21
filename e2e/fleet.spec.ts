import { expect, test, type Page } from "@playwright/test";

import { cleanupByPrefix } from "./support/cleanup";
import { hasRoleCredentials, runTag, selectOption, signIn, SKIP_REASON, tableTotal } from "./support/session";

/**
 * Phase 2 — Trucks & trailers, per role:
 *  - dispatcher (fleet.write): creates a truck and changes its status with a
 *    reason; the reason is shown on the detail page and in the list;
 *  - safety: read-only (no add / edit / status actions) but sees the reason.
 * Rows are tagged QA-E2E-<tag>-* and removed in afterAll (dispatchers cannot delete).
 */

test.skip(!hasRoleCredentials, SKIP_REASON);

const TAG = runTag();
const PREFIX = `QA-E2E-${TAG}`;
const UNIT = `${PREFIX}-F`;
const REASON = `E2E brake repair ${TAG}`;

test.afterAll(async () => {
  if (hasRoleCredentials) await cleanupByPrefix(PREFIX);
});

async function openTruck(page: Page) {
  await page.goto(`/trucks?q=${encodeURIComponent(UNIT)}`);
  expect(await tableTotal(page)).toBe(1);
  await page.getByRole("link", { name: UNIT, exact: true }).click();
  await page.waitForURL(/\/trucks\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(UNIT);
}

test.describe.serial("fleet", () => {
  test("dispatcher creates a truck and changes its status with a reason", async ({ browser }) => {
    const { context, page } = await signIn(browser, "dispatcher");
    await page.goto("/trucks");
    await page.getByRole("button", { name: "Add truck" }).click();
    const dialog = page.getByRole("dialog", { name: "Add a truck" });
    await page.locator("#truck-form-unit").fill(UNIT.toLowerCase());
    await dialog.getByRole("button", { name: "Add truck" }).click();
    await expect(page.getByText(`Truck ${UNIT} was added`)).toBeVisible();
    await expect(dialog).toBeHidden();

    await openTruck(page);
    await page.getByRole("button", { name: "Change status" }).click();
    const statusDialog = page.getByRole("dialog", { name: `Change status · ${UNIT}` });
    await selectOption(page, "equipment-status", "In shop");
    await page.locator("#equipment-status-reason").fill(REASON);
    await statusDialog.getByRole("button", { name: "Change status" }).click();
    await expect(page.getByText(`${UNIT} is now in shop`)).toBeVisible();
    await expect(statusDialog).toBeHidden();

    // The latest reason is on the row itself, readable by dispatchers.
    await expect(page.getByTestId("equipment-status-reason").first()).toContainText(REASON);
    await page.goto(`/trucks?q=${encodeURIComponent(UNIT)}`);
    await expect(page.getByRole("row", { name: new RegExp(UNIT) }).getByTestId("equipment-status-reason")).toContainText(
      REASON,
    );
    await context.close();
  });

  test("safety is read-only but sees the status reason", async ({ browser }) => {
    const { context, page } = await signIn(browser, "safety");
    await page.goto("/trucks");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: "Add truck" })).toHaveCount(0);
    await page.goto("/trucks?tab=trailers");
    await expect(page.getByRole("button", { name: "Add trailer" })).toHaveCount(0);

    await openTruck(page);
    await expect(page.getByText("Read-only", { exact: true }).first()).toBeVisible();
    for (const name of ["Edit", "Change status"]) {
      await expect(page.getByRole("button", { name })).toHaveCount(0);
    }
    await expect(page.getByRole("button", { name: `More actions for ${UNIT}` })).toHaveCount(0);
    await expect(page.getByTestId("equipment-status-reason").first()).toContainText(REASON);

    // List rows offer no write actions either.
    await page.goto(`/trucks?q=${encodeURIComponent(UNIT)}`);
    const rowActions = page.getByRole("button", { name: "Row actions" });
    if (await rowActions.count()) {
      await rowActions.first().click();
      for (const name of [/Edit/, /Change status/, /Retire/, /Delete/]) {
        await expect(page.getByRole("menuitem", { name })).toHaveCount(0);
      }
      await page.keyboard.press("Escape");
    }
    await context.close();
  });
});
