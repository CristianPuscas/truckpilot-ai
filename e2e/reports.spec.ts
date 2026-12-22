import { readFile } from "node:fs/promises";

import { expect, test, type Page } from "@playwright/test";

import { parseCsv } from "../src/domain/format/csv";

import { adminApi } from "./support/loads";
import { hasRoleCredentials, signIn, SKIP_REASON, type E2ERole } from "./support/session";

/**
 * Phase 5 — Reports against a running `next start`:
 *  1. each role sees exactly the reports §6.6 allows on /reports;
 *  2. a dispatcher gets a 403 page on compliance reports and 403 on their CSV export;
 *     safety the same on financial reports;
 *  3. CSV downloads (BOM, RFC 4180) parse and their column sums equal the page totals;
 *     every export is audited `report.exported`;
 *  4. an invalid range shows the validation message; the export answers 400.
 * Read-only: the spec creates no rows (only audit entries).
 */

test.skip(!hasRoleCredentials, SKIP_REASON);
test.describe.configure({ mode: "serial" });

const OPERATIONS = ["driver-activity", "miles-driven", "delivery-performance"];
const FINANCIAL = ["load-performance", "revenue"];
const COMPLIANCE = ["hos-usage", "cycle-utilization", "compliance-events"];
const EXPECTED: Record<E2ERole, string[]> = {
  admin: [...OPERATIONS, ...FINANCIAL, ...COMPLIANCE],
  dispatcher: [...OPERATIONS, ...FINANCIAL],
  safety: [...OPERATIONS, ...COMPLIANCE],
};

async function reportCards(page: Page): Promise<string[]> {
  await page.goto("/reports");
  await expect(page.getByTestId("reports-index")).toBeVisible();
  const ids = await page.locator("[data-testid^='report-card-']").evaluateAll((els) =>
    els.map((e) => e.getAttribute("data-testid")!.replace("report-card-", "")),
  );
  return ids.sort();
}

for (const role of ["admin", "dispatcher", "safety"] as const) {
  test(`${role} sees the reports of their role`, async ({ browser }) => {
    const { context, page } = await signIn(browser, role);
    expect(await reportCards(page)).toEqual([...EXPECTED[role]].sort());
    if (role !== "admin") await expect(page.getByTestId("reports-hidden-note")).toBeVisible();
    await context.close();
  });
}

test("dispatcher gets 403 on compliance reports and their export; safety on financial ones", async ({ browser }) => {
  const range = "from=2026-01-01&to=2026-01-31";
  for (const [role, denied, allowed] of [
    ["dispatcher", COMPLIANCE, "revenue"],
    ["safety", FINANCIAL, "hos-usage"],
  ] as const) {
    const { context, page } = await signIn(browser, role);
    for (const slug of denied) {
      const res = await page.goto(`/reports/${slug}?${range}`);
      expect(res?.status(), `${role} → /reports/${slug}`).toBe(403);
      await expect(page.getByText("You don't have access to this page")).toBeVisible();
      await expect(page.getByTestId("report-page")).toHaveCount(0);
      const csv = await page.request.get(`/reports/${slug}/export?${range}`);
      expect(csv.status(), `${role} → export ${slug}`).toBe(403);
      expect(csv.headers()["content-type"] ?? "").not.toContain("text/csv");
    }
    const ok = await page.goto(`/reports/${allowed}?${range}`);
    expect(ok?.status()).toBe(200);
    await expect(page.getByTestId("report-page")).toBeVisible();
    await context.close();
  }
});

/** Downloads a table's CSV from the page and checks it against the page table. */
async function checkCsv(page: Page, tableId: string, totals: Array<{ key: string; header: string }>) {
  const table = page.getByTestId(`report-table-${tableId}`);
  await expect(table).toBeVisible();
  const rows = Number(await table.getAttribute("data-rows"));

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId(`report-csv-${tableId}`).click()]);
  const report = await page.getByTestId("report-page").getAttribute("data-report");
  const from = await page.getByTestId("report-page").getAttribute("data-from");
  const to = await page.getByTestId("report-page").getAttribute("data-to");
  expect(download.suggestedFilename()).toMatch(new RegExp(`^truckpilot-${report}(-${tableId})?-${from}_to_${to}\\.csv$`));
  const text = await readFile((await download.path())!, "utf8");
  expect(text.charCodeAt(0), "UTF-8 BOM").toBe(0xfeff);
  expect(text).toContain("\r\n");

  const parsed = parseCsv(text);
  const [header, ...body] = parsed;
  expect(body).toHaveLength(rows);
  for (const { key, header: name } of totals) {
    const col = header!.indexOf(name);
    expect(col, `CSV column "${name}"`).toBeGreaterThanOrEqual(0);
    const sum = Math.round(body.reduce((s, r) => s + (r[col] ? Number(r[col]) : 0), 0) * 100) / 100;
    if (rows > 0) {
      const shown = Number(await page.getByTestId(`report-total-${tableId}-${key}`).getAttribute("data-value"));
      expect(sum, `${tableId}.${key}: CSV sum = page total`).toBeCloseTo(shown, 2);
    } else {
      expect(sum).toBe(0);
    }
  }
}

test("admin: CSV exports parse and match the page totals; exports are audited", async ({ browser }) => {
  const { context, page } = await signIn(browser, "admin");
  const started = new Date(Date.now() - 5_000).toISOString();

  // A closed range (ending two UTC days ago, so before "today" in any company timezone):
  // with today in range, duty segments still open are clipped at now(), so the page and the
  // export (a separate request seconds later) would legitimately differ by drivers-on-duty ×
  // elapsed seconds — ~2 h with load-test data. Same rows and query either way.
  const day = (offset: number) => new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10);
  await page.goto(`/reports/driver-activity?from=${day(31)}&to=${day(2)}`);
  await expect(page.getByTestId("report-page")).toBeVisible();
  await expect(page.getByTestId("report-chart").or(page.getByTestId("report-chart-empty"))).toBeVisible();
  await checkCsv(page, "drivers", [
    { key: "drive", header: "Driving (h)" },
    { key: "on_duty_total", header: "Total on duty (h)" },
    { key: "loads", header: "Loads delivered" },
    { key: "miles", header: "Loaded miles (mi)" },
  ]);

  await page.goto("/reports/revenue?from=2026-01-01&to=2026-12-31");
  await expect(page.getByTestId("report-page")).toBeVisible();
  await checkCsv(page, "brokers", [
    { key: "loads", header: "Loads delivered" },
    { key: "revenue", header: "Revenue (USD)" },
  ]);
  await checkCsv(page, "drivers", [{ key: "revenue", header: "Revenue (USD)" }]);
  // Brokers and drivers split the same delivered loads.
  const brokers = Number(await page.getByTestId("report-total-brokers-revenue").getAttribute("data-value").catch(() => "0"));
  const drivers = Number(await page.getByTestId("report-total-drivers-revenue").getAttribute("data-value").catch(() => "0"));
  expect(brokers).toBeCloseTo(drivers, 2);

  await page.goto("/reports/delivery-performance?from=2026-01-01&to=2026-12-31");
  await checkCsv(page, "drivers", [
    { key: "loads", header: "Delivered" },
    { key: "on_time", header: "On time" },
    { key: "late", header: "Late" },
  ]);

  await page.goto("/reports/cycle-utilization");
  await expect(page.getByTestId("report-page")).toBeVisible();
  await checkCsv(page, "drivers", [{ key: "days", header: "Days with data" }]);

  const api = await adminApi();
  const { data: audits, error } = await api
    .from("audit_logs")
    .select("action, context, occurred_at")
    .eq("action", "report.exported")
    .gte("occurred_at", started);
  expect(error).toBeNull();
  const reports = (audits ?? []).map((a) => (a.context as { report?: string }).report);
  for (const r of ["driver-activity", "revenue", "delivery-performance", "cycle-utilization"]) expect(reports).toContain(r);
  await api.auth.signOut({ scope: "local" });
  await context.close();
});

test("invalid ranges: page shows the message, export answers 400", async ({ browser }) => {
  const { context, page } = await signIn(browser, "safety");
  await page.goto("/reports/driver-activity?from=2026-03-05&to=2026-03-01");
  await expect(page.getByTestId("report-range-error")).toContainText("on or before");
  await page.goto("/reports/cycle-utilization?from=2026-01-01&to=2026-12-31");
  await expect(page.getByTestId("report-range-error")).toContainText("at most 92 days");
  const bad = await page.request.get("/reports/driver-activity/export?from=2026-02-30&to=2026-03-01");
  expect(bad.status()).toBe(400);
  await context.close();
});
