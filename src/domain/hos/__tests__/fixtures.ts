/**
 * Test-only fixture DSL (ARCHITECTURE_PLAN §5.5):
 *   log('2026-01-05T00:00', 'America/Chicago', ['OFF 34h', 'ON 1h', 'D 5h', 'OFF 0.5h', 'D 4h'])
 * Codes: OFF, SB, D, ON, PC (personal conveyance), YM (yard move), D! (driving, adverse).
 * Durations: '34h', '0.5h', '30m', '1h29m', '9h59m'. `end` is the end of the last item
 * (usually used as `now`).
 */
import { TZDate } from "@date-fns/tz";

import { computeHos } from "../compute";
import { DEFAULT_HOS_CONFIG } from "../constants";
import type { DutyEventInput, HosResult, HosRulesetConfig } from "../types";

export const TZ = "America/Chicago";
export const H = 3_600_000;
export const MIN = 60_000;

export function at(local: string, tz: string = TZ): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) throw new Error(`bad local time ${local}`);
  return new TZDate(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], 0, 0, tz).getTime();
}

export function parseDuration(text: string): number {
  const m = /^(?:(\d+(?:\.\d+)?)h)?(?:(\d+)m)?$/.exec(text);
  if (!m || (!m[1] && !m[2])) throw new Error(`bad duration ${text}`);
  return Math.round((m[1] ? Number(m[1]) * H : 0) + (m[2] ? Number(m[2]) * MIN : 0));
}

const CODES: Record<string, Omit<DutyEventInput, "id" | "startedAt">> = {
  OFF: { status: "off_duty" },
  SB: { status: "sleeper_berth" },
  D: { status: "driving" },
  "D!": { status: "driving", adverseDriving: true },
  ON: { status: "on_duty_not_driving" },
  PC: { status: "off_duty", specialCategory: "personal_conveyance" },
  YM: { status: "on_duty_not_driving", specialCategory: "yard_move" },
};

export interface Log {
  events: DutyEventInput[];
  /** Start instant of each item. */
  marks: number[];
  start: number;
  end: number;
}

export function log(startLocal: string, tz: string, items: string[], idPrefix = "e"): Log {
  const start = at(startLocal, tz);
  let t = start;
  const events: DutyEventInput[] = [];
  const marks: number[] = [];
  items.forEach((item, i) => {
    const [code, dur] = item.trim().split(/\s+/);
    const def = CODES[code];
    if (!def) throw new Error(`bad code ${code}`);
    events.push({ id: `${idPrefix}${String(i).padStart(3, "0")}`, startedAt: t, ...def });
    marks.push(t);
    t += parseDuration(dur);
  });
  return { events, marks, start, end: t };
}

export function cfg(overrides: Partial<HosRulesetConfig> = {}): HosRulesetConfig {
  return { ...DEFAULT_HOS_CONFIG, warnThresholdsMin: { ...DEFAULT_HOS_CONFIG.warnThresholdsMin }, ...overrides };
}

export function run(
  l: Pick<Log, "events" | "end">,
  options: { now?: number; tz?: string; config?: Partial<HosRulesetConfig> } = {},
): HosResult {
  return computeHos({
    events: l.events,
    now: options.now ?? l.end,
    timezone: options.tz ?? TZ,
    config: cfg(options.config),
  });
}

export const iso = (ms: number) => new Date(ms).toISOString();

/** Deterministic Fisher–Yates with a simple LCG. */
export function shuffle<T>(arr: readonly T[], seed: number): T[] {
  const out = [...arr];
  let s = seed >>> 0;
  for (let i = out.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
