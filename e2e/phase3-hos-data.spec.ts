import { readFileSync } from "node:fs";

import { expect, test, type Browser, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { E2E_PASSWORD, E2E_USERS, hasRoleCredentials, runTag, selectOption, signIn, SKIP_REASON } from "./support/session";

/**
 * Phase 3 — HOS data flows against a running `next start` (HOS-DATA):
 *  1. a log recorded live (created_at = started_at) with driving past 11 h → the dashboard's
 *     snapshot refresh records the violation and notifies; the HOS page shows it;
 *  1b. safety back-fills a legal day event by event in the UI → snapshots update after every
 *     event, but no violation row and no violation notification is ever written;
 *  2. a dispatcher sees no entry controls and the server action answers FORBIDDEN;
 *  3. the dispatcher requests a correction, safety (independent reviewer) approves it after
 *     seeing original vs proposed and the engine result before/after → the effective view and
 *     the engine result change while the original row is untouched;
 *  4. ELD CSV import: preview shows row errors; commit is idempotent on re-import;
 *  5. the dashboard HOS warnings card is a real number; HOS notifications are delivered;
 *  6. fleet corrections queue (/hos?view=corrections): counts match get_dashboard_stats,
 *     safety reviews from the queue, dispatchers see their own requests, cancelled time shown.
 *
 * Uses a dedicated driver QA-HOS-<tag>. Duty events and audit rows are append-only, so they
 * (and the driver, set to terminated at the end) remain in the database by design.
 */

test.skip(!hasRoleCredentials, SKIP_REASON);
test.describe.configure({ mode: "serial" });

const TAG = runTag();
const CODE = `QA-HOS-${TAG}`;
const CODE_B = `QA-HOS-${TAG}-B`;
const TZ = "America/Chicago";
const H = 3_600_000;

let api: SupabaseClient;
let driverId = "";
let driverBId = "";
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

async function latestSnapshot(id = driverId) {
  const { data, error } = await api
    .from("hos_calculations")
    .select("id, current_status, alert_level, drive_remaining_min, violation_count, computed_at, input_hash")
    .eq("driver_id", id)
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

async function addEvent(page: Page, status: RegExp, msAgo: number, code = CODE) {
  await page.getByRole("button", { name: "Add duty status" }).click();
  const dialog = page.getByTestId("duty-event-dialog");
  await expect(dialog).toBeVisible();
  await selectOption(page, "duty-event-status", status);
  await page.locator("#duty-event-started").fill(localInput(msAgo));
  await page.locator("#duty-event-location").fill(`${code} test yard`);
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
  const mk = async (code: string, suffix: string) => {
    const { data, error } = await api
      .from("drivers")
      .insert({
        driver_code: code,
        full_name: `QA HOS Driver ${TAG}${suffix}`,
        cdl_number: `QAHOS${TAG}${suffix}`,
        cdl_state: "TX",
        cdl_expires_on: new Date(Date.now() + 700 * 86_400_000).toISOString().slice(0, 10),
        timezone: TZ,
        dispatcher_id: disp?.id ?? null,
        notes: "QA-HOS e2e driver — events are append-only and remain after the run.",
      })
      .select("id")
      .single();
    if (error) throw error;
    return data.id as string;
  };
  driverId = await mk(CODE, "");
  driverBId = await mk(CODE_B, "B");
});

test.afterAll(async () => {
  if (!hasRoleCredentials || !driverId) return;
  // Duty events / audit rows are append-only: retire the driver instead of deleting it.
  await api
    .from("drivers")
    .update({ employment_status: "terminated", termination_date: new Date().toISOString().slice(0, 10) })
    .in("id", [driverId, driverBId].filter(Boolean));
  await api.auth.signOut({ scope: "local" });
});

test("a log recorded live: driving past 11 h is recorded and notified by the snapshot refresh", async ({ browser }) => {
  const { data: me } = await api.auth.getUser();
  // Recorded as it happened (created_at = started_at), like an ELD feed: the log is settled.
  const at = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();
  const { error } = await api.from("duty_status_events").insert([
    { driver_id: driverId, status: "off_duty", started_at: at(4 * 24 * H), origin: "manual", created_at: at(4 * 24 * H), created_by: me.user!.id },
    { driver_id: driverId, status: "on_duty_not_driving", started_at: at(12 * H), origin: "manual", created_at: at(12 * H), created_by: me.user!.id },
    // 11 h 45 min of driving since, still driving → an ongoing 11-hour violation.
    { driver_id: driverId, status: "driving", started_at: at(11.75 * H), origin: "manual", created_at: at(11.75 * H), created_by: me.user!.id },
  ]);
  if (error) throw error;
  expect(await latestSnapshot()).toBeNull();

  const { context, page } = await signInAs(browser, "admin"); // lands on /dashboard → ensureFreshSnapshots
  await expect(page.getByRole("link", { name: /^HOS warnings: / })).toBeVisible();
  await expect.poll(async () => (await latestSnapshot())?.alert_level, { timeout: 20_000 }).toBe("violation");
  const snap = await latestSnapshot();
  expect(snap?.current_status).toBe("driving");
  expect(snap?.drive_remaining_min).toBe(0);
  const { data: viol } = await api
    .from("violations")
    .select("rule, source, status, details")
    .eq("driver_id", driverId)
    .eq("source", "hos_engine");
  expect(viol?.find((v) => v.rule === "hos_11_hour_driving")).toMatchObject({ status: "open", details: { ongoing: true } });
  const { data: notes } = await api
    .from("notifications")
    .select("type, body")
    .eq("type", "hos_violation")
    .like("title", `%${CODE})%`);
  expect(notes?.length).toBeGreaterThan(0);
  expect(notes?.find((n) => /11-hour/.test(n.body ?? ""))?.body).toMatch(/\d+:\d{2} \(h:mm\)/);

  await page.goto(`/hos/${driverId}`);
  await expect(page.getByTestId("hos-detail")).toBeVisible();
  await expect(page.getByTestId("duty-event-row")).toHaveCount(3);
  await expect(page.getByTestId("explain-headline")).toContainText(/^Violation on record: .*11-hour driving limit/);
  await expect(page.getByTestId("explain-headline")).not.toContainText("DRIVE 11");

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

test("safety back-fills a legal day event by event: no violation is recorded or notified", async ({ browser }) => {
  const { context, page } = await signInAs(browser, "safety");
  await page.goto(`/hos/${driverBId}`);
  await expect(page.getByText("No duty-status events on record")).toBeVisible();
  expect(await latestSnapshot(driverBId)).toBeNull();

  // Yesterday's legal 11-hour driving day, entered in order (each save recomputes the engine
  // with the newest event assumed to run until now: the intermediate logs look illegal).
  const day: [RegExp, number][] = [
    [/^Off duty$/, 4 * 24 * H],
    [/^On duty \(not driving\)$/, 30 * H],
    [/^Driving$/, 29.5 * H],
    [/^Off duty$/, 25 * H],
    [/^Driving$/, 24.5 * H],
    [/^On duty \(not driving\)$/, 18 * H],
    [/^Off duty$/, 17.5 * H],
  ];
  const engineRows = async () =>
    (await api.from("violations").select("id").eq("driver_id", driverBId).eq("source", "hos_engine")).data ?? [];
  const violationNotes = async () =>
    (await api.from("notifications").select("id").eq("type", "hos_violation").like("title", `%${CODE_B})%`)).data ?? [];
  let sawTransient = false;
  for (const [status, ago] of day) {
    await addEvent(page, status, ago, CODE_B);
    const snap = await latestSnapshot(driverBId);
    if (snap?.alert_level === "violation") sawTransient = true;
    expect(await engineRows()).toHaveLength(0);
    expect(await violationNotes()).toHaveLength(0);
  }
  expect(sawTransient).toBe(true);
  const final = await latestSnapshot(driverBId);
  expect(final?.current_status).toBe("off_duty");
  expect(final?.violation_count).toBe(0);
  expect(final?.alert_level).not.toBe("violation");

  await page.reload();
  await expect(page.getByTestId("duty-event-row")).toHaveCount(7);
  await expect(page.getByText("The engine found no HOS violations in the last 8 days of this log.")).toBeVisible();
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

  // Engine result changed: 9 h 45 min of driving → drive time left; the 11-hour violation is
  // closed as resolved (superseded by recalculation) and no longer counts as open.
  const snap = await latestSnapshot();
  expect(snap?.id).not.toBe(before?.id);
  expect(snap!.drive_remaining_min).toBeGreaterThan(0);
  const { data: v11 } = await api
    .from("violations")
    .select("status, details, resolution_note")
    .eq("driver_id", driverId)
    .eq("rule", "hos_11_hour_driving")
    .eq("source", "hos_engine")
    .single();
  expect(v11?.status).toBe("resolved");
  expect(v11?.details).toMatchObject({ superseded_by_recalc: true, resolution: "superseded_by_recalc" });
  expect(v11?.resolution_note).toMatch(/Auto-resolved/);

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

test("fleet corrections queue: counts match the dashboard, safety reviews, dispatcher sees own requests", async ({ browser }) => {
  // The dispatcher requests two voids on driver B: one to be rejected, one to cancel.
  const disp = await signInAs(browser, "dispatcher");
  await disp.page.goto(`/hos/${driverBId}`);
  const request = async (rowText: string, reason: string) => {
    const row = disp.page.getByTestId("duty-event-row").filter({ hasText: rowText }).first();
    await row.getByRole("button", { name: "Event actions" }).click();
    await disp.page.getByRole("menuitem", { name: "Request void" }).click();
    const dialog = disp.page.getByTestId("correction-request-dialog");
    await expect(dialog).toBeVisible();
    await disp.page.locator("#correction-reason").fill(reason);
    await dialog.getByRole("button", { name: "Submit for review" }).click();
    await expect(disp.page.getByText("Correction requested").first()).toBeVisible({ timeout: 20_000 });
    await expect(dialog).toBeHidden();
  };
  await request("Off duty", `QA ${CODE_B}: queue test — duplicate off-duty entry (to reject)`);
  await disp.page.reload();
  await request("Driving", `QA ${CODE_B}: queue test — wrong driving entry (to cancel)`);

  // Dispatcher view: "My requests" by default, both pending; cancel one → cancelled time shown.
  await disp.page.goto("/hos?view=corrections");
  await expect(disp.page.getByTestId("corrections-view")).toBeVisible();
  await expect(disp.page.getByTestId("corrections-scope-requested")).toHaveAttribute("aria-current", "page");
  const mine = disp.page.getByTestId("correction-item").filter({ hasText: `QA ${CODE_B}: queue test` });
  const ours = (what: string) => disp.page.getByTestId("correction-item").filter({ hasText: `QA ${CODE_B}: queue test — ${what}` });
  await expect(mine).toHaveCount(2);
  await expect(mine.first().getByRole("button", { name: "Review" })).toHaveCount(0);
  const toCancel = ours("wrong driving entry (to cancel)");
  await toCancel.getByRole("button", { name: "Cancel request" }).click();
  await disp.page.getByRole("alertdialog").getByRole("button", { name: "Cancel request" }).click();
  await expect(disp.page.getByText("Correction request cancelled", { exact: true })).toBeVisible({ timeout: 20_000 });
  await disp.page.goto("/hos?view=corrections&status=cancelled&scope=requested");
  const cancelled = ours("wrong driving entry (to cancel)");
  await expect(cancelled.getByTestId("correction-cancelled-at")).toContainText("Cancelled by requester ·");
  await expect(cancelled.getByTestId("correction-cancelled-at")).not.toContainText("not recorded");
  await disp.context.close();

  // Safety: the dashboard link opens the queue; its pending count equals get_dashboard_stats.
  const { context, page } = await signInAs(browser, "safety");
  const { data: stats } = await api.rpc("get_dashboard_stats", { p_scope: "all" });
  const pending = (stats as { pending_corrections: number }).pending_corrections;
  await page.getByRole("link", { name: /Pending log corrections/ }).click();
  await page.waitForURL((u) => u.pathname === "/hos" && u.searchParams.get("view") === "corrections");
  await expect(page.getByTestId("corrections-view")).toBeVisible();
  await expect(page.getByTestId("corrections-count-pending")).toHaveText(String(pending));
  const item = page.getByTestId("correction-item").filter({ hasText: `QA ${CODE_B}: queue test — duplicate off-duty entry (to reject)` });
  await expect(item).toContainText(`QA HOS Driver ${TAG}B`); // driver shown in the fleet queue
  await item.getByRole("button", { name: "Review" }).click();
  const dialog = page.getByTestId("correction-review-dialog");
  await expect(dialog).toBeVisible();
  // Rejecting needs a note.
  await dialog.getByRole("button", { name: "Reject" }).click();
  await expect(dialog.getByText("Explain why the correction is rejected")).toBeVisible();
  await dialog.getByLabel("Review note").fill("QA: not a duplicate, the off-duty entry is real");
  await dialog.getByRole("button", { name: "Reject" }).click();
  await expect(page.getByText("Correction rejected", { exact: true })).toBeVisible({ timeout: 20_000 });

  await page.goto("/hos?view=corrections&status=rejected&scope=all");
  await expect(
    page.getByTestId("correction-item").filter({ hasText: `QA ${CODE_B}: queue test — duplicate off-duty entry (to reject)` }),
  ).toContainText("Rejected by");
  await page.goto("/hos?view=corrections");
  const { data: stats2 } = await api.rpc("get_dashboard_stats", { p_scope: "all" });
  await expect(page.getByTestId("corrections-count-pending")).toHaveText(
    String((stats2 as { pending_corrections: number }).pending_corrections),
  );
  await expect(page.getByTestId("hos-tab-corrections")).toBeVisible();

  // Audit: the requests were logged as duty_correction.requested.
  const { data: audit } = await api
    .from("audit_logs")
    .select("record_id")
    .eq("action", "duty_correction.requested")
    .eq("context->>driver_id", driverBId);
  expect(audit?.length).toBe(2);
  await context.close();
});
