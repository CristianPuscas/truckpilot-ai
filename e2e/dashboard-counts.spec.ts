import { expect, test, type Page } from "@playwright/test";

import { hasRoleCredentials, signIn, SKIP_REASON, tableTotal } from "./support/session";

/**
 * Phase 4 fixes (B3, B4): the dashboard's "Completed loads" card and the compliance
 * queue's "Expiring or expired items" link open lists whose totals equal the numbers
 * on the dashboard, for every role and dashboard scope. Read-only: creates no rows.
 */
test.skip(!hasRoleCredentials, SKIP_REASON);

const DASHBOARDS = [
  ["admin", ["/dashboard"]],
  ["dispatcher", ["/dashboard", "/dashboard?scope=mine"]],
  ["safety", ["/dashboard"]],
] as const;

async function completedLoadsLink(page: Page): Promise<{ count: number; href: string }> {
  const link = page.getByRole("link", { name: /^Completed loads: / });
  await expect(link).toBeVisible();
  const label = (await link.getAttribute("aria-label")) ?? "";
  return { count: Number(label.split(": ")[1]!.replace(/,/g, "")), href: (await link.getAttribute("href"))! };
}

async function expiringItemsLink(page: Page): Promise<{ count: number; href: string }> {
  const link = page.getByRole("link", { name: /Expiring or expired items/ });
  await expect(link).toBeVisible();
  return {
    count: Number(await link.locator(":scope > span").last().innerText()),
    href: (await link.getAttribute("href"))!,
  };
}

for (const [role, dashboards] of DASHBOARDS) {
  test(`${role}: Completed loads and Expiring items links list exactly the counted rows`, async ({ browser }) => {
    const { context, page } = await signIn(browser, role);
    for (const dashboard of dashboards) {
      const scope = dashboard.includes("scope=mine") ? "mine" : "all";

      await page.goto(dashboard);
      const completed = await completedLoadsLink(page);
      expect(completed.href).toMatch(/[?&]status=delivered(&|$)/);
      expect(completed.href).toMatch(/[?&]delivered_from=\d{4}-\d{2}-\d{2}(&|$)/);
      expect(completed.href).toContain(`scope=${scope}`);
      await page.goto(completed.href);
      await expect(page.getByTestId("loads-delivered-from")).toBeVisible();
      expect(await tableTotal(page), `${dashboard} → Completed loads (${completed.href})`).toBe(completed.count);

      await page.goto(dashboard);
      const expiring = await expiringItemsLink(page);
      expect(expiring.href).toContain("/documents/expirations");
      expect(expiring.href).toContain(`scope=${scope}`);
      await page.goto(expiring.href);
      const total = Number((await page.getByTestId("expirations-total").locator("span").first().innerText()).replace(/,/g, ""));
      expect(total, `${dashboard} → Expiring items (${expiring.href})`).toBe(expiring.count);
      await expect(page.getByTestId("expiration-row")).toHaveCount(Math.min(total, 500));
    }
    await context.close();
  });
}
