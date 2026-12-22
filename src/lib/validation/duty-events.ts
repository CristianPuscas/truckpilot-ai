import { TZDate } from "@date-fns/tz";
import { z } from "zod";

import { optionalText, uuidSchema } from "./common";

/**
 * Duty-status event entry (ARCHITECTURE_PLAN §7 PHASE 3). Isomorphic: the
 * dialog validates on the client, the server action re-validates and converts
 * the driver-local wall-clock time to UTC with `localDateTimeToUtc`.
 */

export const DUTY_STATUSES = ["off_duty", "sleeper_berth", "driving", "on_duty_not_driving"] as const;
export type DutyStatusValue = (typeof DUTY_STATUSES)[number];

export const DUTY_STATUS_LABELS: Record<DutyStatusValue, string> = {
  off_duty: "Off duty",
  sleeper_berth: "Sleeper berth",
  driving: "Driving",
  on_duty_not_driving: "On duty (not driving)",
};

export const DUTY_STATUS_SHORT: Record<DutyStatusValue, string> = {
  off_duty: "OFF",
  sleeper_berth: "SB",
  driving: "D",
  on_duty_not_driving: "ON",
};

export const SPECIAL_CATEGORIES = ["none", "personal_conveyance", "yard_move"] as const;
export type SpecialCategoryValue = (typeof SPECIAL_CATEGORIES)[number];

export const SPECIAL_CATEGORY_LABELS: Record<SpecialCategoryValue, string> = {
  none: "None",
  personal_conveyance: "Personal conveyance (off duty)",
  yard_move: "Yard move (on duty)",
};

/** Max tolerated clock skew for "now" events (mirrors the DB trigger: now() + 5 min). */
export const FUTURE_TOLERANCE_MS = 5 * 60_000;
/** Manual entries further back than this are rejected (use corrections for old logs). */
export const MAX_BACKDATE_DAYS = 366;

const LOCAL_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

export const localDateTimeSchema = z
  .string({ error: "Date and time are required" })
  .trim()
  .regex(LOCAL_DATETIME_RE, "Enter a date and time");

type WallClock = { y: number; mo: number; d: number; h: number; mi: number; s: number };

function wallClockAt(ms: number, timeZone: string): WallClock {
  const t = new TZDate(ms, timeZone);
  return {
    y: t.getFullYear(),
    mo: t.getMonth() + 1,
    d: t.getDate(),
    h: t.getHours(),
    mi: t.getMinutes(),
    s: t.getSeconds(),
  };
}

function sameWallClock(a: WallClock, b: WallClock): boolean {
  return a.y === b.y && a.mo === b.mo && a.d === b.d && a.h === b.h && a.mi === b.mi && a.s === b.s;
}

export type LocalToUtcResult =
  | { ok: true; utc: Date; iso: string; ambiguous: boolean }
  | { ok: false; reason: "invalid" | "invalid_timezone" | "nonexistent"; message: string };

/**
 * Converts a wall-clock time in an IANA timezone ("YYYY-MM-DDTHH:mm[:ss]") to UTC.
 * - A time inside a DST spring-forward gap does not exist → `nonexistent`.
 * - A time repeated by a DST fall-back is `ambiguous`; the EARLIER instant
 *   (daylight time) is returned and the flag is set so the UI can say so.
 */
export function localDateTimeToUtc(local: string, timeZone: string): LocalToUtcResult {
  const m = LOCAL_DATETIME_RE.exec(local.trim());
  if (!m) return { ok: false, reason: "invalid", message: "Enter a valid date and time" };
  const want: WallClock = {
    y: Number(m[1]),
    mo: Number(m[2]),
    d: Number(m[3]),
    h: Number(m[4]),
    mi: Number(m[5]),
    s: Number(m[6] ?? 0),
  };
  if (want.mo < 1 || want.mo > 12 || want.d < 1 || want.h > 23 || want.mi > 59 || want.s > 59) {
    return { ok: false, reason: "invalid", message: "Enter a valid date and time" };
  }
  const daysInMonth = new Date(Date.UTC(want.y, want.mo, 0)).getUTCDate();
  if (want.d > daysInMonth) return { ok: false, reason: "invalid", message: "Enter a valid date" };

  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
  } catch {
    return { ok: false, reason: "invalid_timezone", message: `Unknown timezone ${timeZone}` };
  }

  const guess = new TZDate(want.y, want.mo - 1, want.d, want.h, want.mi, want.s, timeZone).getTime();
  // Every instant within ±3 h whose wall clock matches (handles gaps/overlaps of up to 3 h).
  const matches = new Set<number>();
  for (let delta = -3; delta <= 3; delta++) {
    const candidate = guess + delta * 3_600_000;
    if (sameWallClock(wallClockAt(candidate, timeZone), want)) matches.add(candidate);
  }
  // Half-hour offset zones (e.g. Lord Howe) — check ±30 min too.
  for (const delta of [-1_800_000, 1_800_000]) {
    const candidate = guess + delta;
    if (sameWallClock(wallClockAt(candidate, timeZone), want)) matches.add(candidate);
  }
  if (matches.size === 0) {
    return {
      ok: false,
      reason: "nonexistent",
      message: `This time does not exist in ${timeZone} (the clocks moved forward for daylight saving time). Choose a time outside the skipped hour.`,
    };
  }
  const earliest = Math.min(...matches);
  const utc = new Date(earliest);
  return { ok: true, utc, iso: utc.toISOString(), ambiguous: matches.size > 1 };
}

/** UTC instant → "YYYY-MM-DDTHH:mm" in the timezone (for datetime-local inputs). */
export function utcToLocalInput(input: string | number | Date, timeZone: string): string {
  const ms = input instanceof Date ? input.getTime() : typeof input === "number" ? input : Date.parse(input);
  const w = wallClockAt(ms, timeZone);
  const p = (n: number, l = 2) => String(n).padStart(l, "0");
  return `${p(w.y, 4)}-${p(w.mo)}-${p(w.d)}T${p(w.h)}:${p(w.mi)}`;
}

/**
 * Converts and range-checks a driver-local start time. Returns a field error
 * message or the UTC ISO string. `nowMs` is the server clock.
 */
export function resolveDutyEventTime(
  local: string,
  timeZone: string,
  nowMs: number,
): { ok: true; iso: string; ambiguous: boolean } | { ok: false; message: string } {
  const r = localDateTimeToUtc(local, timeZone);
  if (!r.ok) return { ok: false, message: r.message };
  const ms = r.utc.getTime();
  if (ms > nowMs + FUTURE_TOLERANCE_MS) {
    return { ok: false, message: "Duty status events cannot start in the future" };
  }
  if (ms < nowMs - MAX_BACKDATE_DAYS * 86_400_000) {
    return { ok: false, message: `Events older than ${MAX_BACKDATE_DAYS} days cannot be entered` };
  }
  return { ok: true, iso: r.iso, ambiguous: r.ambiguous };
}

/** Same rules as the DB checks on duty_status_events (special category, adverse flag). */
export function statusFlagIssues(v: {
  status: DutyStatusValue;
  specialCategory: SpecialCategoryValue;
  adverseDriving: boolean;
}): { path: string; message: string }[] {
  const issues: { path: string; message: string }[] = [];
  if (v.specialCategory === "personal_conveyance" && v.status !== "off_duty") {
    issues.push({ path: "specialCategory", message: "Personal conveyance is recorded as off duty" });
  }
  if (v.specialCategory === "yard_move" && v.status !== "on_duty_not_driving") {
    issues.push({ path: "specialCategory", message: "Yard move is recorded as on duty (not driving)" });
  }
  if (v.adverseDriving && v.status !== "driving") {
    issues.push({ path: "adverseDriving", message: "Adverse driving conditions apply to driving only" });
  }
  return issues;
}

export const dutyEventFormSchema = z
  .object({
    driverId: uuidSchema,
    status: z.enum(DUTY_STATUSES, { error: "Choose a duty status" }),
    startedAtLocal: localDateTimeSchema,
    location: optionalText(200, "Location"),
    notes: optionalText(500, "Notes"),
    specialCategory: z.enum(SPECIAL_CATEGORIES).default("none"),
    adverseDriving: z.boolean().default(false),
  })
  .superRefine((v, ctx) => {
    for (const issue of statusFlagIssues(v)) {
      ctx.addIssue({ code: "custom", path: [issue.path], message: issue.message });
    }
  });

export type DutyEventFormInput = z.input<typeof dutyEventFormSchema>;
export type DutyEventFormValues = z.output<typeof dutyEventFormSchema>;

export const DUTY_EVENT_FORM_FIELDS = [
  "status",
  "startedAtLocal",
  "location",
  "notes",
  "specialCategory",
  "adverseDriving",
] as const;
