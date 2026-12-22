import { expect, test, type APIResponse } from "@playwright/test";

import { hasRoleCredentials, signIn, SKIP_REASON } from "./support/session";

/**
 * Phase 6 — AI assistant API against a running `next start` WITHOUT an Anthropic key
 * (ANTHROPIC_API_KEY empty): no model request is ever made and nothing is billed.
 *  1. anonymous POST /api/assistant → 403 with a FORBIDDEN error event (no redirect);
 *  2. every staff role → 200 text/event-stream whose only event is NOT_CONFIGURED;
 *  3. a malformed body → 400;
 *  4. Settings → Company shows the admin's "AI assistant" switch.
 * Read-only: NOT_CONFIGURED is answered before any conversation or rate-limit row is written.
 */

async function sseEvents(res: APIResponse): Promise<Record<string, unknown>[]> {
  const raw = await res.text();
  return raw
    .split("\n\n")
    .filter((c) => c.startsWith("data: "))
    .map((c) => JSON.parse(c.slice(6)) as Record<string, unknown>);
}

test("anonymous request gets 403 and a FORBIDDEN event", async ({ request }) => {
  const res = await request.post("/api/assistant", { data: { message: "Can anyone drive?" }, maxRedirects: 0 });
  expect(res.status()).toBe(403);
  expect(res.headers()["content-type"]).toContain("text/event-stream");
  expect(await sseEvents(res)).toEqual([expect.objectContaining({ type: "error", code: "FORBIDDEN" })]);
});

test.describe("signed in", () => {
  test.skip(!hasRoleCredentials, SKIP_REASON);
  test.describe.configure({ mode: "serial" });

  for (const role of ["admin", "dispatcher", "safety"] as const) {
    test(`${role}: NOT_CONFIGURED event without an API key`, async ({ browser }) => {
      const { context, page } = await signIn(browser, role);
      const res = await page.request.post("/api/assistant", { data: { message: "Can Maria drive right now?" } });
      expect(res.status()).toBe(200);
      expect(res.headers()["content-type"]).toContain("text/event-stream");
      expect(await sseEvents(res)).toEqual([
        { type: "error", code: "NOT_CONFIGURED", message: "AI assistant not configured (set ANTHROPIC_API_KEY on the server)." },
      ]);
      await context.close();
    });
  }

  test("malformed body → 400", async ({ browser }) => {
    const { context, page } = await signIn(browser, "dispatcher");
    const res = await page.request.post("/api/assistant", { headers: { "content-type": "application/json" }, data: "{nope" });
    expect(res.status()).toBe(400);
    expect((await sseEvents(res))[0]).toMatchObject({ type: "error", code: "INVALID_REQUEST" });
    await context.close();
  });

  test("admin sees the AI assistant switch in Settings → Company", async ({ browser }) => {
    const { context, page } = await signIn(browser, "admin");
    await page.goto("/settings/company");
    await expect(page.getByText("AI assistant", { exact: true })).toBeVisible();
    await context.close();
  });
});
