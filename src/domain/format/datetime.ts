/**
 * Date/time formatters for a given IANA timezone. Pure: the caller passes the
 * instant (and `now` for relative output); nothing here reads the clock.
 */

export type DateInput = Date | string | number;

export type DateTimeStyle =
  | "date" //          Dec 18, 2026
  | "datetime" //      Dec 18, 2026, 2:05 PM
  | "time" //          2:05 PM
  | "time24" //        14:05
  | "datetime24" //    12/18/2026 14:05
  | "short"; //        Dec 18, 2:05 PM

const STYLE_OPTIONS: Record<DateTimeStyle, Intl.DateTimeFormatOptions> = {
  date: { year: "numeric", month: "short", day: "numeric" },
  datetime: {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  },
  time: { hour: "numeric", minute: "2-digit" },
  time24: { hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
  datetime24: {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  },
  short: { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" },
};

const formatterCache = new Map<string, Intl.DateTimeFormat>();

/** Default BCP 47 locale; callers pass the user's (`src/i18n/format.ts` binds it). */
export const DEFAULT_INTL_LOCALE = "en-US";

function getFormatter(
  timeZone: string,
  options: Intl.DateTimeFormatOptions,
  key: string,
  locale: string = DEFAULT_INTL_LOCALE,
): Intl.DateTimeFormat {
  const cacheKey = `${locale}|${timeZone}|${key}`;
  let fmt = formatterCache.get(cacheKey);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, { ...options, timeZone });
    formatterCache.set(cacheKey, fmt);
  }
  return fmt;
}

export function toDate(input: DateInput): Date {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) {
    throw new RangeError(`Invalid date: ${String(input)}`);
  }
  return d;
}

export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Format an instant in the given IANA timezone. */
export function formatInTz(
  input: DateInput,
  timeZone: string,
  style: DateTimeStyle = "datetime",
  locale: string = DEFAULT_INTL_LOCALE,
): string {
  if (!isValidTimeZone(timeZone)) {
    throw new RangeError(`Invalid IANA timezone: ${timeZone}`);
  }
  return getFormatter(timeZone, STYLE_OPTIONS[style], style, locale).format(
    toDate(input),
  );
}

/**
 * Short timezone abbreviation at that instant, e.g. "CST" / "CDT". Always en-US: the
 * US abbreviations are what dispatch uses, other locales would print "GMT-6".
 */
export function timeZoneAbbreviation(input: DateInput, timeZone: string): string {
  const parts = getFormatter(
    timeZone,
    { timeZoneName: "short" },
    "tzname",
  ).formatToParts(toDate(input));
  return parts.find((p) => p.type === "timeZoneName")?.value ?? timeZone;
}

/**
 * Format a calendar date string (`YYYY-MM-DD`, e.g. a Postgres `date`) without
 * shifting it through any timezone: `"2026-12-18"` → `"Dec 18"` / `"Dec 18, 2026"`.
 */
export function formatCalendarDate(
  isoDate: string,
  style: "short" | "long" | "weekday" = "long",
  locale: string = DEFAULT_INTL_LOCALE,
): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) throw new RangeError(`Invalid calendar date: ${isoDate}`);
  const [, y, m, d] = match;
  const utc = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d), 12));
  const options: Intl.DateTimeFormatOptions =
    style === "short"
      ? { month: "short", day: "numeric" }
      : style === "weekday"
        ? { weekday: "short", month: "short", day: "numeric" }
        : { year: "numeric", month: "short", day: "numeric" };
  return getFormatter("UTC", options, `cal-${style}`, locale).format(utc);
}

const RELATIVE_UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ["year", 365 * 24 * 60 * 60],
  ["month", 30 * 24 * 60 * 60],
  ["week", 7 * 24 * 60 * 60],
  ["day", 24 * 60 * 60],
  ["hour", 60 * 60],
  ["minute", 60],
];

const relativeFormatters = new Map<string, Intl.RelativeTimeFormat>();

function relativeFormatter(locale: string): Intl.RelativeTimeFormat {
  let fmt = relativeFormatters.get(locale);
  if (!fmt) {
    fmt = new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "short" });
    relativeFormatters.set(locale, fmt);
  }
  return fmt;
}

/** "just now" per language (Intl has no such phrase; keyed by primary subtag). */
const JUST_NOW: Record<string, string> = { en: "just now", ro: "chiar acum", ru: "только что" };

/**
 * Relative time from `now`: "just now", "5 min. ago", "in 2 hr.", "yesterday".
 * `now` is required so the function stays pure and testable.
 */
export function formatRelative(
  input: DateInput,
  now: DateInput,
  locale: string = DEFAULT_INTL_LOCALE,
): string {
  const diffSeconds = Math.round(
    (toDate(input).getTime() - toDate(now).getTime()) / 1000,
  );
  const abs = Math.abs(diffSeconds);
  const justNow = JUST_NOW[locale.split("-")[0] ?? "en"] ?? JUST_NOW.en!;
  if (abs < 45) return justNow;
  for (const [unit, seconds] of RELATIVE_UNITS) {
    if (abs >= seconds || unit === "minute") {
      return relativeFormatter(locale).format(Math.round(diffSeconds / seconds), unit);
    }
  }
  return justNow;
}
