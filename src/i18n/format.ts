import {
  formatCalendarDate,
  formatDecimal,
  formatDuration,
  formatDurationClock,
  formatHours,
  formatInTz,
  formatMiles,
  formatMoney,
  formatNumber,
  formatPercent,
  formatRatePerMile,
  formatRelative,
  timeZoneAbbreviation,
  type DateInput,
  type DateTimeStyle,
} from "@/domain/format";

import { INTL_LOCALE, type Locale } from "./config";

/**
 * Locale-bound formatters (server: `getFormatter()`, client: `useFormatter()`).
 * Thin wrappers over the pure `src/domain/format` helpers, which keep taking the
 * timezone explicitly: dates/times are ALWAYS shown in the home-terminal timezone
 * the caller passes (never the browser's), only the language/number style changes.
 *
 * Durations shown as h:mm (`durationClock`, HOS clocks) stay numeric in every locale.
 */
export type Formatter = ReturnType<typeof createFormatter>;

export function createFormatter(locale: Locale) {
  const intl = INTL_LOCALE[locale];
  return {
    locale,
    intlLocale: intl,
    /** Instant in an IANA timezone: `"Dec 18, 2026, 2:05 PM"` / `"18 dec. 2026, 14:05"`. */
    dateTime: (input: DateInput, timeZone: string, style: DateTimeStyle = "datetime") =>
      formatInTz(input, timeZone, style, intl),
    /** `YYYY-MM-DD` calendar date, no timezone shift. */
    calendarDate: (isoDate: string, style: "short" | "long" | "weekday" = "long") =>
      formatCalendarDate(isoDate, style, intl),
    /** "just now", "5 min. ago" / "acum 5 min." / "5 мин. назад". */
    relative: (input: DateInput, now: DateInput) => formatRelative(input, now, intl),
    /** US zone abbreviation ("CST"), identical in every locale. */
    tzAbbreviation: (input: DateInput, timeZone: string) => timeZoneAbbreviation(input, timeZone),
    number: (value: number) => formatNumber(value, intl),
    decimal: (value: number, maxFractionDigits = 1) => formatDecimal(value, maxFractionDigits, intl),
    /** Integer cents → USD: `"$1,234.56"` / `"1.234,56 $"` / `"1 234,56 $"`. */
    money: (cents: number | bigint, options: { whole?: boolean } = {}) => formatMoney(cents, options, intl),
    miles: (miles: number | string, options: { unit?: boolean } = {}) => formatMiles(miles, options, intl),
    ratePerMile: (cents: number, miles: number) => formatRatePerMile(cents, miles, intl),
    percent: (ratio: number, fractionDigits = 1) => formatPercent(ratio, fractionDigits, intl),
    hours: (hours: number) => formatHours(hours, intl),
    /** `"10h 30m"` / `"10 h 30 min"` / `"10 ч 30 мин"`. */
    duration: (minutes: number, options: { allowNegative?: boolean } = {}) =>
      formatDuration(minutes, options, intl),
    /** `"10:30"` in every locale (HOS clocks). */
    durationClock: (minutes: number, options: { allowNegative?: boolean } = {}) =>
      formatDurationClock(minutes, options),
  };
}
