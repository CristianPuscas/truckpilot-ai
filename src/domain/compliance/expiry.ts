/**
 * Compliance expiry rules (ARCHITECTURE_PLAN §7 PHASE 2). Pure: callers pass
 * "today" (a calendar date in the company's home-terminal timezone) and the
 * threshold; nothing here reads the clock.
 *
 * Mirrors the SQL in `v_compliance_expirations` / `v_drivers_list`:
 *   expired  : expires_on <  today
 *   expiring : expires_on - today <= thresholdDays
 *   valid    : otherwise
 * The day an item expires is still "expiring" (0 days left), not "expired".
 */

export type ExpiryState = "valid" | "expiring" | "expired";

export type ExpiryInfo = {
  state: ExpiryState;
  /** Whole calendar days from today to the expiry date (negative once expired). */
  daysRemaining: number;
};

/** Default thresholds (company_settings defaults). */
export const DEFAULT_CDL_EXPIRY_ALERT_DAYS = 60;
export const DEFAULT_DOC_EXPIRY_ALERT_DAYS = 30;

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Parses `YYYY-MM-DD` into a UTC day number; throws on invalid calendar dates. */
export function calendarDayNumber(isoDate: string): number {
  const match = ISO_DATE.exec(isoDate);
  if (!match) throw new RangeError(`Invalid calendar date: ${isoDate}`);
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const ms = Date.UTC(y, m - 1, d);
  const check = new Date(ms);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) {
    throw new RangeError(`Invalid calendar date: ${isoDate}`);
  }
  return Math.round(ms / 86_400_000);
}

/** True for a real `YYYY-MM-DD` calendar date. */
export function isCalendarDate(value: string): boolean {
  try {
    calendarDayNumber(value);
    return true;
  } catch {
    return false;
  }
}

/** Calendar days from `from` to `to` (both `YYYY-MM-DD`). */
export function daysBetween(from: string, to: string): number {
  return calendarDayNumber(to) - calendarDayNumber(from);
}

/** Adds whole days to a `YYYY-MM-DD` date. */
export function addDays(isoDate: string, days: number): string {
  const n = calendarDayNumber(isoDate) + days;
  return new Date(n * 86_400_000).toISOString().slice(0, 10);
}

/**
 * The calendar date (`YYYY-MM-DD`) of instant `now` in IANA `timeZone`.
 * Pure: `now` is passed in.
 */
export function calendarDateInTimeZone(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/**
 * Expiry state of a date. Returns `null` when there is no date (nothing to
 * track, e.g. a driver without a medical card on file).
 */
export function expiryState(
  expiresOn: string | null | undefined,
  today: string,
  thresholdDays: number,
): ExpiryInfo | null {
  if (!expiresOn) return null;
  if (!Number.isFinite(thresholdDays) || thresholdDays < 0) {
    throw new RangeError(`Invalid threshold: ${thresholdDays}`);
  }
  const daysRemaining = daysBetween(today, expiresOn);
  const state: ExpiryState =
    daysRemaining < 0 ? "expired" : daysRemaining <= thresholdDays ? "expiring" : "valid";
  return { state, daysRemaining };
}

/** Human summary: "Expired 3 days ago", "Expires today", "Expires in 12 days". */
export function describeExpiry(info: ExpiryInfo): string {
  const d = info.daysRemaining;
  if (d < 0) {
    const ago = -d;
    return ago === 1 ? "Expired yesterday" : `Expired ${ago} days ago`;
  }
  if (d === 0) return "Expires today";
  if (d === 1) return "Expires tomorrow";
  return `Expires in ${d} days`;
}

/** Short form for table cells: "-3d", "today", "12d". */
export function shortExpiry(info: ExpiryInfo): string {
  const d = info.daysRemaining;
  if (d === 0) return "today";
  return d < 0 ? `${-d}d ago` : `${d}d`;
}
