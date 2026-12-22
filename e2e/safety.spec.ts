import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { E2E_PASSWORD, E2E_USERS, hasRoleCredentials, runTag, signIn, SKIP_REASON } from "./support/session";

/**
 * Phase 5 — Safety module (/safety) against a running `next start`:
 *  1. safety: header cards equal their lists; resolves a violation (note required) and sees it
 *     in the audit trail;
 *  2. safety: the driver is listed under "Log reviews due"; "Mark reviewed" records a closed
 *     log_review and clears the driver from the list;
 *  3. safety: opens an investigation with a first note and appends a second note;
 *  4. safety: the driver's missing CDL and medical card documents are listed;
 *  5. dispatcher: /safety answers 403, and direct server-action POSTs are refused (403) with no effect.
 * Uses a dedicated driver QA-SAF-<tag>. Duty events, violations, reviews, notes and audit rows
 * are append-only / never deleted by design: afterAll closes the investigation and terminates
 * the driver so nothing stays open or active. Optional SCREENSHOT_DIR saves phase5-safety.png (2x).
 */

test.skip(!hasRoleCredentials, SKIP_REASON);
test.describe.configure({ mode: "serial" });
test.setTimeout(90_000);

const TAG = runTag();
const CODE = `QA-SAF-${TAG}`;
const NAME = `QA Safety Driver ${TAG}`;
const H = 3_600_000;
const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR;

let api: SupabaseClient;
let driverId = "";
let violationId = "";
let reviewId = "";

async function apiAs(email: string): Promise<SupabaseClient> {
  const c = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await c.auth.signInWithPassword({ email, password: E2E_PASSWORD! });
  if (error) throw error;
  return c;
}

/**
 * Posts a server action the way a browser would (Next-Action header, JSON args) to /safety,
 * the only route that registers the safety actions. Returns the HTTP status and body.
 */
async function callAction(page: Page, name: string, args: unknown[]): Promise<{ status: number; text: string }> {
  const manifest = JSON.parse(readFileSync(".next/server/server-reference-manifest.json", "utf8")) as {
    node: Record<string, { exportedName?: string; filename?: string }>;
  };
  const id = Object.entries(manifest.node).find(
    ([, v]) => v.exportedName === name && (v.filename ?? "").includes("actions/safety"),
  )?.[0];
  if (!id) throw new Error(`server action ${name} not found in the build manifest`);
  const res = await page.request.post("/safety", {
    headers: { "Next-Action": id, "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component" },
    data: JSON.stringify(args),
  });
  return { status: res.status(), text: await res.text() };
}

const cardValue = async (page: Page, label: string) =>
  Number(((await page.getByRole("link", { name: new RegExp(`^${label}: `) }).getAttribute("aria-label")) ?? "").split(": ")[1]?.replace(/,/g, ""));

test.beforeAll(async () => {
  if (!hasRoleCredentials) return;
  api = await apiAs(E2E_USERS.safety!);
  const { data: me } = await api.auth.getUser();
  const { data: driver, error } = await api
    .from("drivers")
    .insert({
      driver_code: CODE,
      full_name: NAME,
      cdl_number: `QASAF${TAG}`,
      cdl_state: "TX",
      cdl_expires_on: new Date(Date.now() + 700 * 86_400_000).toISOString().slice(0, 10),
      timezone: "America/Chicago",
      notes: "QA-SAF e2e driver — terminated after the run; append-only rows remain.",
    })
    .select("id")
    .single();
  if (error) throw error;
  driverId = driver.id;
  const at = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();
  const events = [
    { status: "off_duty", ago: 3 * 24 * H },
    { status: "on_duty_not_driving", ago: 2 * 24 * H },
    { status: "driving", ago: 2 * 24 * H - 0.5 * H },
    { status: "off_duty", ago: 2 * 24 * H - 4 * H },
  ].map((e) => ({
    driver_id: driverId,
    status: e.status,
    started_at: at(e.ago),
    created_at: at(e.ago),
    origin: "manual",
    created_by: me.user!.id,
  }));
  const ev = await api.from("duty_status_events").insert(events);
  if (ev.error) throw ev.error;
  const { data: viol, error: vError } = await api
    .from("violations")
    .insert({
      driver_id: driverId,
      rule: "form_and_manner",
      severity: "low",
      source: "manual",
      occurred_at: at(2 * 24 * H),
      description: `QA ${TAG}: missing shipping document number on the daily log`,
    })
    .select("id")
    .single();
  if (vError) throw vError;
  violationId = viol.id;
});

test.afterAll(async () => {
  if (!hasRoleCredentials || !api) return;
  if (reviewId) await api.from("safety_reviews").update({ status: "closed", outcome: "no_action" }).eq("id", reviewId);
  if (driverId) {
    await api
      .from("drivers")
      .update({ employment_status: "terminated", termination_date: new Date().toISOString().slice(0, 10) })
      .eq("id", driverId);
  }
  await api.auth.signOut({ scope: "local" });
});

test("safety resolves a violation with a required note; cards match their lists; audit shows it", async ({ browser }) => {
  const { context, page } = await signIn(browser, "safety");
  await page.goto("/safety");
  await expect(page.getByTestId("safety-cards")).toBeVisible();
  const open = await cardValue(page, "Open violations");
  await page.getByRole("link", { name: /^Open violations: / }).click();
  await expect(page).toHaveURL(/tab=violations&status=active/);
  await expect(page.getByTestId("violations-count-active")).toHaveText(String(open));
  if (open > 0) await expect(page.getByTestId("pager-range")).toContainText(`of ${open}`);

  await page.goto(`/safety?tab=violations&status=all&violation=${violationId}`);
  const row = page.locator(`[data-violation-id="${violationId}"]`);
  await expect(row).toBeVisible();
  await expect(row.locator("[data-source=manual]")).toBeVisible();
  await row.getByTestId("violation-status").click();
  const dialog = page.getByTestId("violation-status-dialog");
  await dialog.getByLabel("New status").selectOption("resolved");
  await dialog.getByTestId("violation-status-submit").click();
  await expect(dialog.getByText("A resolution note is required")).toBeVisible();
  await dialog.getByLabel("Resolution note").fill(`QA ${TAG}: driver coached; log completed`);
  await dialog.getByTestId("violation-status-submit").click();
  await expect(dialog).toBeHidden();
  await expect(row.getByTestId("violation-resolution")).toContainText("driver coached");
  await expect(row.locator('[data-status="resolved"]')).toBeVisible();
  const { data } = await api.from("violations").select("status, resolution_note, resolved_by").eq("id", violationId).single();
  expect(data).toMatchObject({ status: "resolved", resolution_note: `QA ${TAG}: driver coached; log completed` });
  expect(data!.resolved_by).toBeTruthy();

  await page.goto(`/safety?tab=audit&action=violation.status_changed&record=${violationId}`);
  await expect(page.getByTestId("audit-total")).toHaveText("1");
  await page.getByTestId("audit-row").first().locator("summary").click();
  await expect(page.getByTestId("audit-row").first()).toContainText("resolved");
  await context.close();
});

test("safety marks a log review; the driver leaves the due list", async ({ browser }) => {
  const { context, page } = await signIn(browser, "safety");
  await page.goto("/safety");
  const due = await cardValue(page, "Log reviews due");
  await page.getByRole("link", { name: /^Log reviews due: / }).click();
  await expect(page.getByTestId("log-review-due-row")).toHaveCount(due);
  const dueRow = page.locator(`[data-testid=log-review-due-row][data-driver-id="${driverId}"]`);
  await expect(dueRow).toBeVisible();
  await dueRow.getByRole("link", { name: "Review logs" }).click();
  const detail = page.getByTestId("log-review-detail");
  await expect(detail).toBeVisible();
  await expect(detail.locator("[data-slot=duty-timeline]")).toBeVisible();
  await expect(page.getByTestId("log-review-events").getByTestId("duty-event-row").first()).toBeVisible();
  await page.getByTestId("log-review-submit").click();
  await expect(page.getByTestId("log-review-history-row")).toHaveCount(1);
  await expect(page.locator(`[data-testid=log-review-due-row][data-driver-id="${driverId}"]`)).toHaveCount(0);
  const { data } = await api
    .from("safety_reviews")
    .select("review_type, status, outcome, period_start, period_end")
    .eq("driver_id", driverId)
    .eq("review_type", "log_review");
  expect(data).toHaveLength(1);
  expect(data![0]).toMatchObject({ status: "closed", outcome: "no_action" });
  const { count } = await api
    .from("duty_status_events")
    .select("id", { count: "exact", head: true })
    .eq("driver_id", driverId);
  expect(count).toBe(4); // reviewing never touches the log
  await context.close();
});

test("safety opens an investigation with a note and appends another", async ({ browser }) => {
  const { context, page } = await signIn(browser, "safety");
  await page.goto("/safety?tab=investigations");
  await page.getByTestId("investigation-open").click();
  const dialog = page.getByTestId("investigation-create-dialog");
  await dialog.getByLabel("Type").selectOption("driver_compliance");
  await dialog.getByLabel("Title").fill(`QA ${TAG} compliance check`);
  await dialog.getByLabel("Driver").selectOption(driverId);
  await dialog.getByLabel("First note").fill(`QA ${TAG}: requested medical card copy`);
  await dialog.getByTestId("investigation-create-submit").click();
  await expect(page).toHaveURL(/review=[0-9a-f-]{36}/);
  reviewId = /review=([0-9a-f-]{36})/.exec(page.url())![1]!;
  const detailPanel = page.getByTestId("investigation-detail");
  await expect(detailPanel).toContainText(`QA ${TAG} compliance check`);
  await expect(page.getByTestId("review-note")).toHaveCount(1);
  await page.getByLabel("Add a note").fill(`QA ${TAG}: copy received, pending review`);
  await page.getByTestId("review-note-submit").click();
  await expect(page.getByTestId("review-note")).toHaveCount(2);
  await expect(page.getByTestId("review-note").nth(1)).toContainText("copy received");
  const { data } = await api.from("safety_review_notes").select("body").eq("review_id", reviewId).order("id");
  expect(data?.map((n) => n.body)).toEqual([`QA ${TAG}: requested medical card copy`, `QA ${TAG}: copy received, pending review`]);

  if (SCREENSHOT_DIR) {
    const ctx = await browser.newContext({ deviceScaleFactor: 2, viewport: { width: 1440, height: 1000 } });
    const p = await ctx.newPage();
    await p.goto("/login");
    await p.locator("#login-email").fill(E2E_USERS.safety!);
    await p.locator("#login-password").fill(E2E_PASSWORD!);
    await p.getByRole("button", { name: "Sign in" }).click();
    await p.waitForURL((u) => u.pathname === "/dashboard");
    await p.goto("/safety?tab=violations&status=all");
    await expect(p.getByTestId("violations-table")).toBeVisible();
    await p.waitForLoadState("networkidle");
    await p.screenshot({ path: path.join(SCREENSHOT_DIR, "phase5-safety.png") });
    await ctx.close();
  }
  await context.close();
});

test("safety sees the driver's missing documents; the card equals the list", async ({ browser }) => {
  const { context, page } = await signIn(browser, "safety");
  await page.goto("/safety");
  const missing = await cardValue(page, "Missing documents");
  await page.getByRole("link", { name: /^Missing documents: / }).click();
  await expect(page.getByTestId("missing-count-all")).toHaveText(String(missing));
  await expect(page.getByTestId("missing-doc-row")).toHaveCount(missing);
  await expect(page.getByTestId("verify-with-safety")).toBeVisible();
  const mine = page.locator(`[data-testid=missing-doc-row][data-subject-id="${driverId}"]`);
  await expect(mine).toHaveCount(2);
  await expect(mine.nth(0)).toHaveAttribute("data-doc-type", "cdl");
  await expect(mine.nth(1)).toHaveAttribute("data-doc-type", "medical_card");
  await context.close();
});

test("a dispatcher gets 403 on /safety and every safety action is refused", async ({ browser }) => {
  const { context, page } = await signIn(browser, "dispatcher");
  const res = await page.goto("/safety");
  expect(res?.status()).toBe(403);
  await expect(page.getByText("You don't have access to this page")).toBeVisible();
  await expect(page.getByTestId("safety-cards")).toHaveCount(0);

  const calls: [string, unknown][] = [
    ["changeViolationStatus", { id: violationId, status: "dismissed", note: "dispatcher" }],
    ["assignViolation", { id: violationId, assigneeId: null }],
    ["markLogReviewed", { driverId, periodStart: "2026-01-01", periodEnd: "2026-01-02", outcome: "no_action", notes: "" }],
    ["createInvestigation", { reviewType: "driver_compliance", title: "nope", driverId }],
    ["updateInvestigation", { id: reviewId || violationId, status: "closed", outcome: "no_action" }],
    ["addReviewNote", { reviewId: reviewId || violationId, body: "nope" }],
  ];
  // The Proxy rewrites a dispatcher's document POST to /safety onto the access-denied page, where
  // the action is not registered: Next refuses it ("Server Action unavailable", 409) and no action
  // code runs. Each action also re-checks with authorizeAction (FORBIDDEN) and RLS is the third line.
  for (const [name, arg] of calls) {
    const r = await callAction(page, name, [arg]);
    expect([403, 409], `${name}: ${r.text.slice(0, 120)}`).toContain(r.status);
    expect(r.text, name).not.toContain('"ok":true');
  }
  const { count: dispatcherReviews } = await api
    .from("safety_reviews")
    .select("id", { count: "exact", head: true })
    .eq("driver_id", driverId)
    .eq("title", "nope");
  expect(dispatcherReviews).toBe(0);
  const { data } = await api.from("violations").select("status").eq("id", violationId).single();
  expect(data!.status).toBe("resolved");
  const { count } = await api.from("safety_review_notes").select("id", { count: "exact", head: true }).eq("review_id", reviewId);
  expect(count).toBe(2);
  await context.close();
});
