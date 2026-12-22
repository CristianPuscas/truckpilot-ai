/**
 * Dashboard inline HOS refresh (Phase 7 perf): at most DASHBOARD_HOS_INLINE_RECOMPUTE_LIMIT
 * stale drivers are recomputed per request, once per request, before HOS numbers are read.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const ensureFreshSnapshots = vi.fn(async () => ({ stale: 0, computed: 0, failed: [] }));

vi.mock("server-only", () => ({}));
vi.mock("@/server/services/hos", () => ({ ensureFreshSnapshots }));
vi.mock("@/server/queries/settings", () => ({ getCompanySettings: vi.fn(async () => null) }));
vi.mock("@/lib/auth/session", () => ({
  requireStaff: vi.fn(async () => ({ userId: "u-admin", role: "admin" })),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    rpc: async () => ({
      data: {
        total_drivers: 3,
        active_drivers: 3,
        available_drivers: 1,
        drivers_on_duty: 1,
        drivers_sleeper: 0,
        drivers_on_break: 0,
        hos_warnings: 0,
        hos_engine_active: true,
        active_loads: 0,
        pending_deliveries: 0,
        completed_loads_30d: 0,
        completed_since: "2026-11-23",
        open_violations: 0,
        pending_corrections: 0,
        expiring_items: 0,
        generated_at: "2026-12-22T00:00:00Z",
      },
      error: null,
    }),
  })),
}));

const { DASHBOARD_HOS_INLINE_RECOMPUTE_LIMIT, DASHBOARD_HOS_MAX_AGE_MINUTES, getDashboardStats } = await import("./dashboard");

beforeEach(() => ensureFreshSnapshots.mockClear());

describe("dashboard inline HOS refresh", () => {
  it("recomputes at most 20 stale drivers (oldest first, in hos_stale_drivers) before reading", async () => {
    expect(DASHBOARD_HOS_INLINE_RECOMPUTE_LIMIT).toBe(20);
    const { stats } = await getDashboardStats("all");
    expect(stats.total_drivers).toBe(3);
    expect(ensureFreshSnapshots).toHaveBeenCalledTimes(1);
    expect(ensureFreshSnapshots).toHaveBeenCalledWith({ maxAgeMinutes: DASHBOARD_HOS_MAX_AGE_MINUTES, limit: 20 });
  });
});
