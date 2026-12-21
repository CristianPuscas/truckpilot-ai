/**
 * Deterministic input identity for snapshot de-duplication (`hos_calculations.input_hash`).
 * Order-independent over events. Excludes `now` (stored separately as `as_of`).
 * Not a security primitive: the service may SHA-256 `canonicalHosInput()` instead.
 */
import { HOS_RULESET_VERSION } from "./constants";
import { cleanEvents } from "./normalize";
import type { HosInput } from "./types";

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = sortKeys(v);
    }
    return out;
  }
  return value;
}

/** Canonical JSON of the calculation input (without `now`). */
export function canonicalHosInput(input: Pick<HosInput, "events" | "timezone" | "config">): string {
  const { events } = cleanEvents(input.events ?? []);
  return JSON.stringify(
    sortKeys({
      v: HOS_RULESET_VERSION,
      tz: input.timezone,
      config: input.config,
      events: events.map((e) => [e.id, e.status, e.startedAt, e.special, e.adverse]),
    }),
  );
}

/** cyrb53 (public-domain 53-bit string hash). */
function cyrb53(str: string, seed: number): number {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

export function hashHosInput(input: Pick<HosInput, "events" | "timezone" | "config">): string {
  const canonical = canonicalHosInput(input);
  const a = cyrb53(canonical, 1).toString(16).padStart(14, "0");
  const b = cyrb53(canonical, 2).toString(16).padStart(14, "0");
  return `hos1-${a}${b}`;
}
