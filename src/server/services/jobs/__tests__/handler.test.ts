import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const createAdminClient = vi.fn(() => ({ fake: "admin-client" }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => createAdminClient() }));

const runSchedule = vi.fn();
vi.mock("../runner", () => ({ runSchedule: (...a: unknown[]) => runSchedule(...a) }));

import { handleCronRequest } from "..";

// Obviously fake test value.
const SECRET = "fake-cron-secret-for-handler-tests-".padEnd(64, "0");

function req(headers: Record<string, string> = {}) {
  return new Request("http://localhost/api/cron/daily", { headers });
}

beforeEach(() => {
  process.env.CRON_SECRET = SECRET;
  createAdminClient.mockClear();
  runSchedule.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  delete process.env.CRON_SECRET;
  vi.restoreAllMocks();
});

describe("handleCronRequest", () => {
  it("401 without an Authorization header, never touching the database", async () => {
    const res = await handleCronRequest(req(), "daily");
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "UNAUTHORIZED" });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(runSchedule).not.toHaveBeenCalled();
  });

  it("401 for a browser session cookie alone", async () => {
    const res = await handleCronRequest(req({ cookie: "sb-127-auth-token=base64-fake-session" }), "daily");
    expect(res.status).toBe(401);
    expect(runSchedule).not.toHaveBeenCalled();
  });

  it("401 for a wrong secret", async () => {
    const res = await handleCronRequest(req({ authorization: `Bearer ${SECRET.slice(0, -1)}1` }), "daily");
    expect(res.status).toBe(401);
  });

  it("401 when CRON_SECRET is not configured, even for 'Bearer '", async () => {
    delete process.env.CRON_SECRET;
    const res = await handleCronRequest(req({ authorization: "Bearer " }), "daily");
    expect(res.status).toBe(401);
    expect(runSchedule).not.toHaveBeenCalled();
  });

  it("runs the schedule with the right secret", async () => {
    runSchedule.mockResolvedValue({ schedule: "hourly", runId: 1, status: "ok", durationMs: 5, jobs: {} });
    const res = await handleCronRequest(req({ authorization: `Bearer ${SECRET}` }), "hourly");
    expect(res.status).toBe(200);
    expect(runSchedule).toHaveBeenCalledWith({ fake: "admin-client" }, "hourly");
    expect(await res.json()).toMatchObject({ status: "ok" });
  });

  it("answers 200 for a skipped (already claimed) run and 500 for a partial one", async () => {
    runSchedule.mockResolvedValueOnce({ schedule: "daily", runId: 2, status: "skipped", durationMs: 1, jobs: {} });
    expect((await handleCronRequest(req({ authorization: `Bearer ${SECRET}` }), "daily")).status).toBe(200);
    runSchedule.mockResolvedValueOnce({ schedule: "daily", runId: 3, status: "partial", durationMs: 1, jobs: {} });
    expect((await handleCronRequest(req({ authorization: `Bearer ${SECRET}` }), "daily")).status).toBe(500);
  });

  it("500 without details when the runner crashes", async () => {
    runSchedule.mockRejectedValue(new Error("Missing environment variable SUPABASE_SECRET_KEY"));
    const res = await handleCronRequest(req({ authorization: `Bearer ${SECRET}` }), "daily");
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ schedule: "daily", status: "failed" });
  });
});
