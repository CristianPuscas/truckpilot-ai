import { describe, expect, it } from "vitest";

import {
  clientIpFromHeaders,
  decideIdle,
  formatActivityCookie,
  loginThrottleConfig,
  parseActivityCookie,
  sessionIdleTimeoutMs,
} from "../security-policy";

const headers = (h: Record<string, string>) => ({ get: (n: string) => h[n.toLowerCase()] ?? null });
const SID = "4f0c2a8e-1b2c-4d5e-8f90-123456789abc";
const H12 = 12 * 3600 * 1000;
const T0 = Date.UTC(2026, 11, 22, 12, 0, 0);

describe("loginThrottleConfig", () => {
  it("defaults to 5 failures per 15 minutes", () => {
    expect(loginThrottleConfig({})).toEqual({ maxFailures: 5, windowSeconds: 900 });
  });
  it("reads and clamps env values; ignores garbage", () => {
    expect(loginThrottleConfig({ LOGIN_MAX_FAILURES: "10", LOGIN_WINDOW_MINUTES: "30" })).toEqual({
      maxFailures: 10,
      windowSeconds: 1800,
    });
    expect(loginThrottleConfig({ LOGIN_MAX_FAILURES: "0", LOGIN_WINDOW_MINUTES: "abc" })).toEqual({
      maxFailures: 1,
      windowSeconds: 900,
    });
  });
});

describe("sessionIdleTimeoutMs", () => {
  it("defaults to 12 h; 0 disables", () => {
    expect(sessionIdleTimeoutMs({})).toBe(H12);
    expect(sessionIdleTimeoutMs({ SESSION_IDLE_TIMEOUT_MINUTES: "0" })).toBe(0);
    expect(sessionIdleTimeoutMs({ SESSION_IDLE_TIMEOUT_MINUTES: "30" })).toBe(30 * 60_000);
  });
});

describe("clientIpFromHeaders", () => {
  it("takes the first X-Forwarded-For entry, then X-Real-IP", () => {
    expect(clientIpFromHeaders(headers({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }))).toBe("203.0.113.7");
    expect(clientIpFromHeaders(headers({ "x-real-ip": "198.51.100.2" }))).toBe("198.51.100.2");
    expect(clientIpFromHeaders(headers({}))).toBe("unknown");
    expect(clientIpFromHeaders(headers({ "x-forwarded-for": "x".repeat(300) })).length).toBe(100);
  });
});

describe("activity cookie", () => {
  it("round-trips and rejects malformed values", () => {
    const v = formatActivityCookie({ sessionId: SID, lastActiveS: 1_766_400_000 });
    expect(parseActivityCookie(v)).toEqual({ sessionId: SID, lastActiveS: 1_766_400_000 });
    expect(parseActivityCookie("nope")).toBeNull();
    expect(parseActivityCookie(`${SID}.12`)).toBeNull();
    expect(parseActivityCookie(`a;b.1766400000`)).toBeNull();
    expect(parseActivityCookie(undefined)).toBeNull();
  });
});

describe("decideIdle", () => {
  const stamp = (msAgo: number, sid = SID) => formatActivityCookie({ sessionId: sid, lastActiveS: (T0 - msAgo) / 1000 });
  const base = { sessionId: SID, nowMs: T0, timeoutMs: H12, userActivity: false };

  it("starts the clock for a new session (no cookie or another session's cookie)", () => {
    expect(decideIdle({ ...base, cookie: undefined })).toEqual({ action: "write", value: stamp(0) });
    expect(decideIdle({ ...base, cookie: stamp(H12 * 3, "other-session") })).toEqual({ action: "write", value: stamp(0) });
  });

  it("expires after the timeout", () => {
    expect(decideIdle({ ...base, cookie: stamp(H12 + 1000) })).toEqual({ action: "expire" });
    expect(decideIdle({ ...base, cookie: stamp(H12 - 1000) })).toEqual({ action: "keep" });
  });

  it("bumps on user activity at most once a minute; polling never bumps", () => {
    expect(decideIdle({ ...base, cookie: stamp(30_000), userActivity: true })).toEqual({ action: "keep" });
    expect(decideIdle({ ...base, cookie: stamp(120_000), userActivity: true })).toEqual({ action: "write", value: stamp(0) });
    expect(decideIdle({ ...base, cookie: stamp(120_000), userActivity: false })).toEqual({ action: "keep" });
  });

  it("treats a future stamp as now and does nothing when disabled", () => {
    expect(decideIdle({ ...base, cookie: stamp(-H12 * 10) })).toEqual({ action: "keep" });
    expect(decideIdle({ ...base, cookie: stamp(H12 * 10), timeoutMs: 0 })).toEqual({ action: "keep" });
  });
});
