"use client";

import { z } from "zod";

/*
 * Zod 4 probes `new Function("")` once to decide whether it may JIT-compile object
 * parsers. Under the app's CSP (no 'unsafe-eval' in production) the probe throws — Zod
 * catches it, but the browser still reports a `securitypolicyviolation` (console noise
 * that would hide real CSP problems). `jitless` skips the probe; parsing is unchanged.
 * Evaluated when the root layout's client chunk loads, before any form parses input.
 */
z.config({ jitless: true });

export function ZodCspConfig() {
  return null;
}
