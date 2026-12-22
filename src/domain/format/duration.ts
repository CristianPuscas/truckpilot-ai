/**
 * Duration formatters. Pure: no I/O, no clock reads.
 * Inputs are whole or fractional minutes; negative values are clamped to 0
 * unless `allowNegative` is set (e.g. "over by" figures).
 */

function toWholeMinutes(minutes: number): number {
  if (!Number.isFinite(minutes)) {
    throw new RangeError(`Invalid duration: ${minutes}`);
  }
  // Round half away from zero so 0.5 min reads as 1 min, -0.5 as -1.
  return Math.sign(minutes) * Math.round(Math.abs(minutes));
}

/** `630` → `"10:30"`, `5` → `"0:05"`, `1500` → `"25:00"` (h:mm, hours unbounded). */
export function formatDurationClock(
  minutes: number,
  options: { allowNegative?: boolean } = {},
): string {
  let total = toWholeMinutes(minutes);
  if (total < 0 && !options.allowNegative) total = 0;
  const sign = total < 0 ? "-" : "";
  const abs = Math.abs(total);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `${sign}${h}:${m.toString().padStart(2, "0")}`;
}

/** Hour/minute unit labels per language (primary subtag). */
const DURATION_UNITS: Record<string, { h: string; m: string; space: string }> = {
  en: { h: "h", m: "m", space: "" },
  ro: { h: "h", m: "min", space: " " },
  ru: { h: "ч", m: "мин", space: " " },
};

function unitsFor(locale: string) {
  return DURATION_UNITS[locale.split("-")[0] ?? "en"] ?? DURATION_UNITS.en!;
}

/**
 * `630` → `"10h 30m"`, `600` → `"10h"`, `45` → `"45m"`, `0` → `"0m"`
 * (ro `"10 h 30 min"`, ru `"10 ч 30 мин"`).
 */
export function formatDuration(
  minutes: number,
  options: { allowNegative?: boolean } = {},
  locale = "en-US",
): string {
  let total = toWholeMinutes(minutes);
  if (total < 0 && !options.allowNegative) total = 0;
  const sign = total < 0 ? "-" : "";
  const abs = Math.abs(total);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  const u = unitsFor(locale);
  if (h === 0) return `${sign}${m}${u.space}${u.m}`;
  if (m === 0) return `${sign}${h}${u.space}${u.h}`;
  return `${sign}${h}${u.space}${u.h} ${m}${u.space}${u.m}`;
}

/** Hours with one decimal: `12.25` → `"12.3 h"` (ro `"12,3 h"`, ru `"12,3 ч"`). */
export function formatHours(hours: number, locale = "en-US"): string {
  if (!Number.isFinite(hours)) throw new RangeError(`Invalid hours: ${hours}`);
  return `${new Intl.NumberFormat(locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(hours)} ${unitsFor(locale).h}`;
}
