"use client";

import { useEffect } from "react";

import {
  ACTIVITY_COOKIE,
  ACTIVITY_WRITE_INTERVAL_S,
  formatActivityCookie,
  parseActivityCookie,
} from "@/lib/auth/security-policy";

const CHECK_EVERY_MS = 30_000;
const INPUT_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart", "mousemove"] as const;

function readStamp() {
  const raw = document.cookie
    .split("; ")
    .find((c) => c.startsWith(`${ACTIVITY_COOKIE}=`))
    ?.slice(ACTIVITY_COOKIE.length + 1);
  return parseActivityCookie(raw ? decodeURIComponent(raw) : null);
}

/**
 * Idle timeout, browser side (Phase 7, docs/SECURITY.md §"Sessions").
 * - Real user input bumps the `tp_activity` cookie (at most once a minute). Background
 *   polling (notifications bell) does not, so an unattended open tab still times out.
 * - When the stamp is older than the timeout, leaves for /auth/signout?reason=idle so the
 *   screen stops showing data. The Proxy enforces the same timeout server-side (closed
 *   tabs, other devices), and writes the cookie's session id; this component never
 *   creates the cookie, it only refreshes the timestamp.
 */
export function IdleTimeout({ timeoutMs }: { timeoutMs: number }) {
  useEffect(() => {
    if (!timeoutMs || timeoutMs <= 0) return;
    let lastWriteS = 0;
    let leaving = false;

    const onActivity = () => {
      const nowS = Math.floor(Date.now() / 1000);
      if (nowS - lastWriteS < ACTIVITY_WRITE_INTERVAL_S) return;
      const stamp = readStamp();
      if (!stamp) return;
      if (nowS - stamp.lastActiveS < ACTIVITY_WRITE_INTERVAL_S) {
        lastWriteS = stamp.lastActiveS;
        return;
      }
      lastWriteS = nowS;
      const secure = window.location.protocol === "https:" ? "; Secure" : "";
      const maxAge = Math.ceil(timeoutMs / 1000) + 86_400;
      document.cookie = `${ACTIVITY_COOKIE}=${formatActivityCookie({ sessionId: stamp.sessionId, lastActiveS: nowS })}; Path=/; Max-Age=${maxAge}; SameSite=Lax${secure}`;
    };

    const check = () => {
      const stamp = readStamp();
      if (!stamp || leaving) return;
      if (Date.now() - stamp.lastActiveS * 1000 > timeoutMs) {
        leaving = true;
        // A full navigation on purpose: /auth/signout is a route handler that clears the
        // auth cookies, and the client router cache must not keep showing data.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign("/auth/signout?reason=idle");
      }
    };

    for (const e of INPUT_EVENTS) window.addEventListener(e, onActivity, { passive: true });
    const id = window.setInterval(check, CHECK_EVERY_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      for (const e of INPUT_EVENTS) window.removeEventListener(e, onActivity);
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", check);
    };
  }, [timeoutMs]);

  return null;
}
