import { readFileSync } from "node:fs";

import { expect, test, type Browser, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { E2E_PASSWORD, E2E_USERS, hasRoleCredentials, runTag, selectOption, signIn, SKIP_REASON } from "./support/session";

/**
 * Phase 3 — HOS data flows against a running `next start` (HOS-DATA):
 *  1. safety adds duty events → the engine snapshot (hos_calculations) and the HOS page update;
 *  2. a dispatcher sees no entry controls and the server action answers FORBIDDEN;
 *  3. the dispatcher requests a correction, safety (independent reviewer) approves it after
 *     seeing original vs proposed and the engine result before/after → the effective view and
 *     the engine result change while the original row is untouched;
 *  4. ELD CSV import: preview shows row errors; commit is idempotent on re-import;
 *  5. the dashboard HOS warnings card is a real number; HOS notifications are delivered.
 *
 * Uses a dedicated driver QA-HOS-<tag>. Duty events and audit rows are append-only, so they
 * (and the driver, set to terminated at the end) remain in the database by design.
 */

test.skip(!hasRoleCredentials, SKIP_REASON);
test.describe.configure({ mode: "serial" });

const TAG = runTag();
const CODE = `QA-HOS-${TAG}`;
const TZ = "America/Chicago";
const H = 3_600_000;

let api: SupabaseClient;
let driverId = "";
let drivingEventId = "";

/** "YYYY-MM-DDTHH:mm" in the driver's timezone for an instant `msAgo` before now. */
function localInput(msAgo: number): string {
  const d = new Date(Date.now() - msAgo);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: TZ,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

async function latestSnapshot() {
  const { data, error } = await api
    .from("hos_calculations")
    .select("id, current_status, alert_level, drive_remaining_min, violation_count, computed_at, input_hash")
    .eq("driver_id", driverId)
    .order("computed_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/** Calls a server action directly (as the browser would), returning the raw RSC response text. */
async function callAction(page: Page, name: string, args: unknown[]): Promise<string> {
  const manifest = JSON.parse(readFileSync(".next/server/server-reference-manifest.json", "utf8")) as {
    node: Record<string, { exportedName?: string }>;
  };
  const id = Object.entries(manifest.node).find(([, v]) => v.exportedName === name)?.[0];
  if (!id) throw new Error(`server action ${name} not found in the build manifest`);
  const res = await page.request.post(`/hos/${driverId}`, {
    headers: { "Next-Action": id, "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component" },
    data: JSON.stringify(args),
  });
  return res.text();
}

async function addEvent(page: Page, status: RegExp, msAgo: number) {
  await page.getByRole("button", { name: "Add duty status" }).click();
  const dialog = page.getByTestId("duty-event-dialog");
  await expect(dialog).toBeVisible();
  await selectOption(page, "duty-event-status", status);
  await page.locator("#duty-event-started").fill(localInput(msAgo));
  await page.locator("#duty-event-location").fill(`${CODE} test yard`);
  await dialog.getByRole("button", { name: "Save event" }).click();
  await expect(page.getByText(/recorded for/).first()).toBeVisible({ timeout: 20_000 });
  await expect(dialog).toBeHidden();
}

async function signInAs(browser: Browser, role: "admin" | "dispatcher" | "safety") {
  return signIn(browser, role);
}

test.beforeAll(async () => {
  if (!hasRoleCredentials) return;
  api = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error: authError } = await api.auth.signInWithPassword({ email: E2E_USERS.admin!, password: E2E_PASSWORD! });
  if (authError) throw authError;
  const { data: disp } = await api.from("profiles").select("id").eq("email", E2E_USERS.dispatcher!).single();
  const { data, error } = await api
    .from("drivers")
    .insert({
      driver_code: CODE,
      full_name: `QA HOS Driver ${TAG}`,
      cdl_number: `QAHOS${TAG}`,
      cdl_state: "TX",
      cdl_expires_on: new Date(Date.now() + 700 * 86_400_000).toISOString().slice(0, 10),
      timezone: TZ,
      dispatcher_id: disp?.id ?? null,
      notes: "QA-HOS e2e driver — events are append-only and remain after the run.",
    })
    .select("id")
    .single();
  if (error) throw error;
  driverId = data.id;
});

test.afterAll(async () => {
  if (!hasRoleCredentials || !driverId) return;
  // Duty events / audit rows are append-only: retire the driver instead of deleting it.
  await api.from("drivers").update({ employment_status: "terminated", termination_date: new Date().toISOString().slice(0, 10) }).eq("id", driverId);
  await api.auth.signOut({ scope: "local" });
});

test("safety adds duty events → HOS snapshot and page update", async ({ browser }) => {
  const { context, page } = await signInAs(browser, "safety");
  await page.goto(`/hos/${driverId}`);
  await expect(page.getByText("No duty-status events on record")).toBeVisible();
  expect(await latestSnapshot()).toBeNull();

  await addEvent(page, /^On duty \(not driving\)$/, 12 * H);
  const s1 = await latestSnapshot();
  expect(s1?.current_status).toBe("on_duty_not_driving");

  // 11 h 45 min of driving since → an ongoing 11-hour violation.
  await addEvent(page, /^Driving$/, 11.75 * H);
  const s2 = await latestSnapshot();
  expect(s2?.current_status).toBe("driving");
  expect(s2?.alert_level).toBe("violation");
  expect(s2?.drive_remaining_min).toBe(0);
  expect(s2?.input_hash).not.toBe(s1?.input_hash);

  await page.reload();
  await expect(page.getByTestId("hos-detail")).toBeVisible();
  await expect(page.getByTestId("duty-event-row")).toHaveCount(2);
  const { data: viol } = await api
    .from("violations")
    .select("rule, source, status")
    .eq("driver_id", driverId)
    .eq("source", "hos_engine");
  expect(viol?.map((v) => v.rule)).toContain("hos_11_hour_driving");

  const { data: ev } = await api
    .from("duty_status_events")
    .select("id, status, origin, created_by")
    .eq("driver_id", driverId)
    .eq("status", "driving")
    .single();
  expect(ev?.origin).toBe("manual");
  drivingEventId = ev!.id;
  await context.close();
});

test("dispatcher cannot add events (UI and direct action) but can request a correction", async ({ browser }) => {
  const { context, page } = await signInAs(browser, "dispatcher");
  await page.goto(`/hos/${driverId}`);
  await expect(page.getByTestId("hos-detail")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add duty status" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Import ELD CSV" })).toHaveCount(0);

  const before = (await api.from("duty_status_events").select("id").eq("driver_id", driverId)).data?.length;
  const raw = await callAction(page, "addDutyEvent", [
    { driverId, status: "off_duty", startedAtLocal: localInput(10 * 60_000), location: "", notes: "" },
  ]);
  expect(raw).toContain("FORBIDDEN");
  const rawImport = await callAction(page, "commitEldImport", [{ csv: "driver_code,status,started_at_iso,location,source_ref\n" }]);
  expect(rawImport).toContain("FORBIDDEN");
  expect((await api.from("duty_status_events").select("id").eq("driver_id", driverId)).data?.length).toBe(before);

  // Request an edit: the driving started 2 h later than logged.
  const row = page.getByTestId("duty-event-row").filter({ hasText: "Driving" }).first();
  await row.getByRole("button", { name: "Event actions" }).click();
  await page.getByRole("menuitem", { name: "Request edit" }).click();
  const dialog = page.getByTestId("correction-request-dialog");
  await expect(dialog).toBeVisible();
  await page.locator("#correction-started").fill(localInput(9.75 * H));
  await page.locator("#correction-reason").fill(`QA ${CODE}: driver statement — driving began two hours later`);
  await dialog.getByRole("button", { name: "Submit for review" }).click();
  await expect(page.getByText("Correction requested")).toBeVisible({ timeout: 20_000 });

  // The dispatcher cannot review.
  await page.reload();
  const item = page.getByTestId("correction-item").first();
  await expect(item).toContainText("Pending");
  await expect(item.getByRole("button", { name: "Review" })).toHaveCount(0);
  await context.close();
});

test("safety approves the correction: effective view and engine change, original untouched", async ({ browser }) => {
  const { data: original } = await api.from("duty_status_events").select("*").eq("id", drivingEventId).single();
  const before = await latestSnapshot();

  const { context, page } = await signInAs(browser, "safety");
  await page.goto(`/hos/${driverId}`);
  const item = page.getByTestId("correction-item").first();
  await expect(item).toContainText("Original");
  await expect(item).toContainText("Proposed");
  await expect(item).toContainText("driving began two hours later");
  await item.getByRole("button", { name: "Review" }).click();
  const dialog = page.getByTestId("correction-review-dialog");
  await expect(dialog.getByTestId("correction-field-diff")).toContainText("Started at");
  const engine = dialog.getByTestId("correction-engine-diff");
  await expect(engine).toBeVisible({ timeout: 20_000 });
  await expect(engine).toContainText("11-hour driving limit");
  await expect(engine).toContainText("would no longer be detected");
  await dialog.getByLabel("Review note").fill("QA: verified against the driver statement");
  await dialog.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText("Correction approved")).toBeVisible({ timeout: 20_000 });

  // Original row untouched; effective view now holds the correcting event instead.
  const { data: after } = await api.from("duty_status_events").select("*").eq("id", drivingEventId).single();
  expect(after).toEqual(original);
  const { data: effective } = await api
    .from("v_duty_events_effective")
    .select("id, origin, supersedes_event_id, started_at")
    .eq("driver_id", driverId);
  expect(effective?.some((e) => e.id === drivingEventId)).toBe(false);
  const corrected = effective?.find((e) => e.supersedes_event_id === drivingEventId);
  expect(corrected?.origin).toBe("correction");

  // Engine result changed: 9 h 45 min of driving → drive time left, 11-hour violation flagged as superseded.
  const snap = await latestSnapshot();
  expect(snap?.id).not.toBe(before?.id);
  expect(snap!.drive_remaining_min).toBeGreaterThan(0);
  const { data: v11 } = await api
    .from("violations")
    .select("status, details")
    .eq("driver_id", driverId)
    .eq("rule", "hos_11_hour_driving")
    .eq("source", "hos_engine")
    .single();
  expect((v11?.details as Record<string, unknown>).superseded_by_recalc).toBe(true);

  await page.reload();
  await expect(page.getByTestId("correction-item").first()).toContainText("Approved");
  await expect(page.getByTestId("correction-item").first()).toContainText("Approved by");
  await expect(page.locator('[data-testid="duty-event-row"][data-origin="correction"]')).toHaveCount(1);
  await context.close();
});

test("ELD CSV import: preview shows row errors; commit is idempotent", async ({ browser }) => {
  const { context, page } = await signInAs(browser, "safety");
  await page.goto(`/hos/${driverId}`);
  const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString().replace(/\.\d{3}Z$/, "Z");
  const header = "driver_code,status,started_at_iso,location,source_ref";
  const bad = [header, `${CODE},sleeper,${iso(3 * 24 * H)},,${CODE}-ELD-1`, `${CODE},napping,yesterday,,`].join("\n");
  const good = [
    header,
    `${CODE},off_duty,${iso(4 * 24 * H)},"QA Yard, Dallas, TX",${CODE}-ELD-1`,
    `${CODE},on_duty_not_driving,${iso(3 * 24 * H)},,${CODE}-ELD-2`,
  ].join("\n");

  await page.getByRole("button", { name: "Import ELD CSV" }).click();
  const panel = page.getByTestId("eld-import");
  await panel.locator("#eld-file").setInputFiles({ name: "bad.csv", mimeType: "text/csv", buffer: Buffer.from(bad) });
  await expect(panel.getByTestId("eld-summary")).toContainText("1 with errors", { timeout: 20_000 });
  await expect(panel.getByTestId("eld-row-errors").first()).toContainText("Unknown status");
  await expect(panel.getByRole("button", { name: /^Import \d+ new event/ })).toBeDisabled();

  await panel.locator("#eld-file").setInputFiles({ name: "good.csv", mimeType: "text/csv", buffer: Buffer.from(good) });
  await expect(panel.getByTestId("eld-summary")).toContainText("2 new", { timeout: 20_000 });
  await panel.getByRole("button", { name: "Import 2 new events" }).click();
  await expect(panel.getByTestId("eld-result")).toContainText("2 inserted, 0 skipped", { timeout: 20_000 });
  await expect(panel.getByTestId("eld-summary")).toContainText("2 already imported", { timeout: 20_000 });

  // Re-import the same file: nothing new.
  await panel.locator("#eld-file").setInputFiles({ name: "good-again.csv", mimeType: "text/csv", buffer: Buffer.from(good) });
  await expect(panel.getByTestId("eld-summary")).toContainText("0 new", { timeout: 20_000 });
  await expect(panel.getByTestId("eld-summary")).toContainText("2 already imported");
  await expect(panel.getByRole("button", { name: /^Import 0 new events/ })).toBeDisabled();

  const { data: imported } = await api
    .from("duty_status_events")
    .select("source_ref, origin")
    .eq("driver_id", driverId)
    .eq("origin", "eld_import");
  expect(imported?.map((r) => r.source_ref).sort()).toEqual([`${CODE}-ELD-1`, `${CODE}-ELD-2`]);
  await context.close();
});

test("dashboard HOS warnings is a real number and HOS notifications are delivered", async ({ browser }) => {
  const { context, page } = await signInAs(browser, "admin");
  await page.goto("/dashboard");
  const card = page.getByRole("link", { name: /^HOS warnings: / });
  await expect(card).toBeVisible();
  const shown = Number(((await card.getAttribute("aria-label")) ?? "").replace(/^HOS warnings: /, "").replace(/,/g, ""));
  expect(Number.isInteger(shown)).toBe(true);
  const { data: stats } = await api.rpc("get_dashboard_stats", { p_scope: "all" });
  const s = stats as { hos_engine_active: boolean; hos_warnings: number | null };
  expect(s.hos_engine_active).toBe(true);
  expect(typeof s.hos_warnings).toBe("number");
  expect(s.hos_warnings).toBeGreaterThan(0); // at least the QA driver (violation) and DEMO-007
  expect(shown).toBe(s.hos_warnings);

  // The admin received the QA driver's HOS violation notification.
  const { data: notes } = await api
    .from("notifications")
    .select("type, title, dedupe_key")
    .in("type", ["hos_violation", "hos_warning"])
    .like("title", `%${CODE}%`);
  expect(notes?.some((n) => n.type === "hos_violation")).toBe(true);
  await page.getByRole("button", { name: /^Notifications/ }).click();
  await expect(page.getByText(/HOS (violation|warning)/).first()).toBeVisible();
  await context.close();
});
