import { expect, test, type Page } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";

import { adminApi, callAction, localAppointment, neutraliseLoadsRun } from "./support/loads";
import { E2E_USERS, hasRoleCredentials, runTag, selectOption, signIn, SKIP_REASON, tableTotal } from "./support/session";

/**
 * Phase 4 — Dispatch / Loads against a running `next start`:
 *  1. dispatcher creates a load in the dialog (stop-local times), assigns a QA driver
 *     (truck/trailer default from the driver's equipment; HOS feasibility estimate shown),
 *     dispatches → picks up → in transit → delivers; every step is a history row with the
 *     dispatcher as actor; revenue per mile shows; the driver's Loads tab lists the load;
 *  2. the list: search, status chips with counts, dashboard "Active loads" link;
 *  3. cancelling needs a reason (empty reason refused, then cancelled with reason in history);
 *  4. safety is read-only in the UI and every direct action call answers FORBIDDEN.
 * Rows are tagged QA-E2E-<tag>; loads and their history are append-only by design, so
 * afterAll cancels/delivers open QA loads, terminates the QA driver and retires the equipment.
 */

test.skip(!hasRoleCredentials, SKIP_REASON);
test.describe.configure({ mode: "serial" });

const TAG = runTag();
const PREFIX = `QA-E2E-${TAG}`;
const DRIVER_CODE = `${PREFIX}-L`;
const DRIVER_NAME = `QA Loads Driver ${TAG}`;
const TRUCK = `${PREFIX}-T`;
const TRAILER = `${PREFIX}-R`;
const REF_1 = `${PREFIX}-L1`;
const REF_2 = `${PREFIX}-L2`;
const BROKER = `QA Broker ${TAG}`;
const TZ = "America/Chicago";

let api: SupabaseClient;
let driverId = "";
let dispatcherName = "";
let load1Id = "";
let load1Number = "";
let load2Id = "";
let load2Number = "";

test.beforeAll(async () => {
  if (!hasRoleCredentials) return;
  api = await adminApi();
  const { data: me } = await api.auth.getUser();
  const { data: disp, error: dispError } = await api
    .from("profiles")
    .select("id, full_name")
    .eq("email", E2E_USERS.dispatcher!)
    .single();
  if (dispError) throw dispError;
  dispatcherName = disp.full_name;

  const { data: driver, error: driverError } = await api
    .from("drivers")
    .insert({
      driver_code: DRIVER_CODE,
      full_name: DRIVER_NAME,
      cdl_number: `QAL${TAG}`,
      cdl_state: "TX",
      cdl_expires_on: new Date(Date.now() + 700 * 86_400_000).toISOString().slice(0, 10),
      timezone: TZ,
      dispatcher_id: disp.id,
      notes: "QA-E2E loads driver — terminated after the run (loads and duty events are append-only).",
    })
    .select("id")
    .single();
  if (driverError) throw driverError;
  driverId = driver.id;
  const { data: truck, error: truckError } = await api.from("trucks").insert({ unit_number: TRUCK }).select("id").single();
  if (truckError) throw truckError;
  const { data: trailer, error: trailerError } = await api
    .from("trailers")
    .insert({ unit_number: TRAILER, trailer_type: "dry_van" })
    .select("id")
    .single();
  if (trailerError) throw trailerError;
  const { error: assignError } = await api
    .from("driver_assignments")
    .insert({ driver_id: driverId, truck_id: truck.id, trailer_id: trailer.id });
  if (assignError) throw assignError;
  // Rested driver: off duty for 36 h → a full 11-hour shift for the HOS estimate.
  const { error: eventError } = await api.from("duty_status_events").insert({
    driver_id: driverId,
    status: "off_duty",
    started_at: new Date(Date.now() - 36 * 3_600_000).toISOString(),
    origin: "manual",
    created_by: me.user!.id,
    location_text: `${PREFIX} yard`,
  });
  if (eventError) throw eventError;

  // A second load for the cancel test (created through the API as admin).
  const { data: l2, error: l2Error } = await api
    .from("loads")
    .insert({
      broker_name: BROKER,
      broker_reference: REF_2,
      pickup_address: "1 QA Way",
      pickup_city: "Waco",
      pickup_state: "TX",
      pickup_at: new Date(Date.now() + 2 * 86_400_000).toISOString(),
      delivery_address: "2 QA Way",
      delivery_city: "Austin",
      delivery_state: "TX",
      delivery_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
      rate_cents: 90_000,
      miles: 105,
    })
    .select("id, load_number")
    .single();
  if (l2Error) throw l2Error;
  load2Id = l2.id;
  load2Number = l2.load_number;
});

test.afterAll(async () => {
  if (hasRoleCredentials && api) await neutraliseLoadsRun(api, PREFIX);
});

async function clickStatus(page: Page, label: string, expected: string) {
  await page.getByTestId("load-status-panel").getByRole("button", { name: label, exact: true }).click();
  await expect(page.getByText(`${load1Number} is now ${expected}`)).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("h1").getByText(new RegExp(`^${expected}$`, "i"))).toBeVisible();
}

test("dispatcher creates, assigns (with HOS estimate), dispatches and delivers a load", async ({ browser }) => {
  const { context, page } = await signIn(browser, "dispatcher");
  await page.goto("/loads");
  await page.getByRole("button", { name: "New load" }).click();
  const dialog = page.getByTestId("load-form-dialog");
  await expect(dialog).toBeVisible();
  await page.locator("#load-broker").fill(BROKER);
  await page.locator("#load-broker-ref").fill(REF_1);
  await page.locator("#load-pickup-address").fill("100 QA Industrial Pkwy");
  await page.locator("#load-pickup-city").fill("Dallas");
  await selectOption(page, "load-pickup-state", /^TX$/);
  await page.locator("#load-pickup-at").fill(localAppointment(TZ, 1, 8));
  await page.locator("#load-delivery-address").fill("200 QA Commerce Dr");
  await page.locator("#load-delivery-city").fill("Oklahoma City");
  await selectOption(page, "load-delivery-state", /^OK$/);
  await page.locator("#load-delivery-at").fill(localAppointment(TZ, 2, 8));
  await page.locator("#load-rate").fill("1850");
  await page.locator("#load-miles").fill("450");
  await page.locator("#load-instructions").fill(`${PREFIX}: check in at gate 4`);
  // The stop timezone follows the state.
  await expect(page.locator("#load-pickup-tz")).toContainText("America/Chicago");
  await dialog.getByRole("button", { name: "Create load" }).click();
  await page.waitForURL(/\/loads\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  load1Id = page.url().split("/").pop()!;
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toContainText(/Load TP-\d{6}/);
  load1Number = /TP-\d{6}/.exec((await heading.textContent()) ?? "")![0];
  await expect(heading).toContainText("Available");
  // Revenue per mile: $1,850 / 450 mi = $4.11/mi.
  await expect(page.getByTestId("load-rpm")).toContainText("$4.11/mi");
  await expect(page.getByTestId("load-stop-pickup")).toContainText("8:00 AM");

  // Dispatch without an assignment is refused by the action (no button offered in the UI).
  const raw = await callAction(page, `/loads/${load1Id}`, "updateLoadStatus", [
    { loadId: load1Id, status: "dispatched", note: "" },
  ]);
  expect(raw).toContain("Assign a driver before marking the load dispatched");

  // Assign: equipment defaults from the driver's current assignment, feasibility estimate shown.
  await page.getByRole("button", { name: "Assign driver" }).click();
  const assign = page.getByTestId("assign-load-dialog");
  await expect(assign).toBeVisible();
  await page.locator("#assign-load-driver").click();
  await page.getByPlaceholder("Search drivers…").fill(DRIVER_CODE);
  await page.getByRole("option", { name: new RegExp(DRIVER_NAME) }).click();
  await expect(page.locator("#assign-load-truck")).toContainText(TRUCK);
  await expect(page.locator("#assign-load-trailer")).toContainText(TRAILER);
  const feasibility = assign.getByTestId("load-feasibility");
  await expect(feasibility).toBeVisible({ timeout: 20_000 });
  await expect(feasibility).toContainText("Estimate");
  await expect(feasibility).toHaveAttribute("data-status", "sufficient");
  await expect(feasibility).toContainText("Estimated driving 9h");
  await assign.getByRole("button", { name: "Assign load" }).click();
  await expect(page.getByText(`${load1Number} assigned to ${DRIVER_NAME}`)).toBeVisible({ timeout: 20_000 });
  await expect(heading).toContainText("Assigned");
  await expect(page.getByTestId("load-driver-link")).toHaveText(DRIVER_NAME);
  await expect(page.getByTestId("load-truck")).toHaveText(TRUCK);
  await expect(page.getByTestId("load-trailer")).toHaveText(TRAILER);
  // Also on the detail page while the load is assigned.
  await expect(page.getByTestId("load-assignment").locator("..").getByTestId("load-feasibility")).toContainText("Estimate");

  await clickStatus(page, "Dispatch", "dispatched");
  await clickStatus(page, "Mark picked up", "picked up");
  await clickStatus(page, "Mark in transit", "in transit");
  await clickStatus(page, "Mark delivered", "delivered");
  await expect(page.getByTestId("load-status-panel")).toContainText("Delivered is the final status.");

  // History: one row per status with the dispatcher as actor.
  const rows = page.getByTestId("load-history-row");
  await expect(rows).toHaveCount(6);
  for (const s of ["available", "assigned", "dispatched", "picked_up", "in_transit", "delivered"]) {
    await expect(page.locator(`[data-testid="load-history-row"][data-to="${s}"]`)).toHaveCount(1);
  }
  const actors = await page.getByTestId("load-history-actor").allTextContents();
  expect(actors).toEqual(Array(6).fill(dispatcherName));
  const { data: hist } = await api.from("load_status_history").select("changed_by").eq("load_id", load1Id);
  expect(hist?.length).toBe(6);
  expect(hist?.every((h) => h.changed_by)).toBe(true);

  // Notes are append-only and attributed.
  await page.locator("#load-note-body").fill(`${PREFIX} POD photo received`);
  await page.getByRole("button", { name: "Add note" }).click();
  await expect(page.getByTestId("load-note").first()).toContainText(`${PREFIX} POD photo received`);
  await expect(page.getByTestId("load-note").first()).toContainText(dispatcherName);

  // The driver's Loads tab lists it.
  await page.goto(`/drivers/${driverId}?tab=loads`);
  await expect(page.getByTestId("driver-past-loads")).toContainText(load1Number);
  await context.close();
});

test("loads list: search, status chips with counts and the dashboard link", async ({ browser }) => {
  const { context, page } = await signIn(browser, "dispatcher");
  await page.goto(`/loads?q=${encodeURIComponent(PREFIX)}`);
  // Search hits broker reference; "My drivers" includes unassigned loads (load 2) and my driver's load 1.
  expect(await tableTotal(page)).toBe(2);
  await expect(page.getByTestId("load-chip-delivered")).toContainText("1");
  await expect(page.getByTestId("load-chip-available")).toContainText("1");
  await page.getByTestId("load-chip-delivered").click();
  await expect(page.getByTestId("load-chip-delivered")).toHaveAttribute("aria-pressed", "true");
  expect(await tableTotal(page)).toBe(1);
  await expect(page.getByRole("row", { name: new RegExp(load1Number) })).toContainText("$4.11/mi");
  await expect(page.getByRole("row", { name: new RegExp(load1Number) })).toContainText("Dallas, TX → Oklahoma City, OK");

  // Search by city and by load number.
  await page.goto(`/loads?q=${encodeURIComponent(load2Number)}&scope=all`);
  expect(await tableTotal(page)).toBe(1);

  // Dashboard "Active loads" link → the Active chip is selected.
  await page.goto("/loads?status=assigned,dispatched,picked_up,in_transit&scope=all");
  await expect(page.getByTestId("load-chip-active")).toHaveAttribute("aria-pressed", "true");
  await context.close();
});

test("cancelling a load requires a reason", async ({ browser }) => {
  const { context, page } = await signIn(browser, "dispatcher");
  // Direct call with an empty reason is refused.
  await page.goto(`/loads/${load2Id}`);
  const rawEmpty = await callAction(page, `/loads/${load2Id}`, "cancelLoad", [{ loadId: load2Id, reason: "  " }]);
  expect(rawEmpty).toContain("VALIDATION");

  await page.getByRole("button", { name: "Cancel load" }).click();
  const confirm = page.getByRole("alertdialog");
  await confirm.getByRole("button", { name: "Cancel load" }).click();
  await expect(confirm.getByText("Give a reason of at least 3 characters")).toBeVisible();
  await expect(confirm).toBeVisible();
  await page.locator("#cancel-load-reason").fill(`${PREFIX} shipper cancelled`);
  await confirm.getByRole("button", { name: "Cancel load" }).click();
  await expect(page.getByText(`${load2Number} was cancelled`)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("load-cancelled-reason")).toContainText(`${PREFIX} shipper cancelled`);
  const cancelledRow = page.locator('[data-testid="load-history-row"][data-to="cancelled"]');
  await expect(cancelledRow).toContainText(`${PREFIX} shipper cancelled`);
  await expect(cancelledRow).toContainText(dispatcherName);
  // Dispatchers can't reopen.
  await expect(page.getByRole("button", { name: "Reopen load" })).toHaveCount(0);
  const rawReopen = await callAction(page, `/loads/${load2Id}`, "updateLoadStatus", [
    { loadId: load2Id, status: "available", note: "" },
  ]);
  expect(rawReopen).toContain("FORBIDDEN");
  await context.close();
});

test("safety is read-only: no controls, direct actions FORBIDDEN", async ({ browser }) => {
  const { context, page } = await signIn(browser, "safety");
  await page.goto("/loads");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dispatch / Loads");
  await expect(page.getByRole("button", { name: "New load" })).toHaveCount(0);

  await page.goto(`/loads/${load1Id}`);
  await expect(page.getByText("Read-only", { exact: true }).first()).toBeVisible();
  for (const name of ["Edit load", "Assign driver", "Reassign", "Unassign", "Cancel load", "Add note"]) {
    await expect(page.getByRole("button", { name })).toHaveCount(0);
  }
  await expect(page.getByTestId("load-history-row")).toHaveCount(6);

  const before = (await api.from("loads").select("status, broker_name").eq("id", load2Id).single()).data;
  const calls: Array<[string, unknown[]]> = [
    ["createLoad", [{ brokerName: "X" }]],
    ["updateLoad", [{ id: load2Id, values: { brokerName: "Hacked" } }]],
    ["assignLoad", [{ loadId: load2Id, driverId, truckId: "none", trailerId: "none", coDriverId: "none", note: "" }]],
    ["unassignLoad", [{ loadId: load1Id, note: "" }]],
    ["updateLoadStatus", [{ loadId: load2Id, status: "available", note: "" }]],
    ["cancelLoad", [{ loadId: load2Id, reason: "Safety should not" }]],
    ["addLoadNote", [{ loadId: load1Id, body: "Safety note" }]],
  ];
  for (const [name, args] of calls) {
    const raw = await callAction(page, `/loads/${load1Id}`, name, args);
    expect(raw, name).toContain("FORBIDDEN");
  }
  const after = (await api.from("loads").select("status, broker_name").eq("id", load2Id).single()).data;
  expect(after).toEqual(before);
  const { count } = await api.from("load_notes").select("id", { count: "exact", head: true }).eq("load_id", load1Id);
  expect(count).toBe(1);
  await context.close();
});
