/**
 * Home-terminal day boundaries (carrier 24-hour periods) via @date-fns/tz.
 * Pure: no clock reads. DST-aware: a period can be 23 or 25 hours long.
 *
 * Performance: every @date-fns/tz lookup goes through `Intl.DateTimeFormat` (tzName
 * even builds a new formatter per call), which dominated the engine's CPU time (~2 ms
 * per driver). The lookups are memoized in bounded module-level caches below. They
 * only memoize deterministic functions of their key (no clock, no I/O), so results are
 * byte-identical with or without them and independent of call order; a full cache is
 * simply dropped.
 */
import { TZDate, tzName, tzOffset } from "@date-fns/tz";

import { MS_PER_MIN } from "./constants";

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_START = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;
const HOUR_MS = 3_600_000;

/** Upper bounds of the memo caches (entries); a full cache is cleared and refilled. */
export const TIME_CACHE_LIMITS = { zoneHours: 8192, dayStarts: 8192, timeZones: 256 } as const;

const validTimeZones = new Map<string, boolean>();

export function isValidTimeZone(timeZone: string): boolean {
  if (typeof timeZone !== "string" || timeZone.length === 0) return false;
  const known = validTimeZones.get(timeZone);
  if (known !== undefined) return known;
  let valid = true;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
  } catch {
    valid = false;
  }
  if (validTimeZones.size >= TIME_CACHE_LIMITS.timeZones) validTimeZones.clear();
  validTimeZones.set(timeZone, valid);
  return valid;
}

/** Wall-clock offset (ms to add to UTC) and short zone name in effect at an instant. */
export interface ZoneAt {
  readonly offsetMs: number;
  readonly abbr: string;
}

/**
 * Uncached lookup. `offsetMs` is exactly the shift TZDate applies to its wall-clock fields
 * (seconds-rounded, so historical LMT offsets match too).
 */
function lookupZone(timeZone: string, t: number): ZoneAt {
  const date = new Date(t);
  return { offsetMs: -Math.round(-tzOffset(timeZone, date) * 60) * 1000, abbr: tzName(timeZone, date, "short") };
}

/** (timezone|UTC hour) → the zone for that whole hour, or null when it changes inside it. */
const zoneHours = new Map<string, ZoneAt | null>();

/**
 * Offset and abbreviation at instant `t` in `timeZone`, cached per (timezone, UTC hour).
 * An hour is cached only when the offset and the abbreviation are the same at its first
 * and last millisecond; an hour containing a transition (DST, or a zone that changes at
 * a non-hour UTC instant such as Australia/Lord_Howe's 30-minute shift) is never cached
 * and is looked up per instant. tzdb never changes a zone twice within one hour.
 */
export function zoneAt(timeZone: string, t: number): ZoneAt {
  const hour = Math.floor(t / HOUR_MS);
  const key = `${timeZone}|${hour}`;
  let entry = zoneHours.get(key);
  if (entry === undefined) {
    const first = lookupZone(timeZone, hour * HOUR_MS);
    const last = lookupZone(timeZone, hour * HOUR_MS + HOUR_MS - 1);
    entry = first.offsetMs === last.offsetMs && first.abbr === last.abbr ? first : null;
    if (zoneHours.size >= TIME_CACHE_LIMITS.zoneHours) zoneHours.clear();
    zoneHours.set(key, entry);
  }
  return entry ?? lookupZone(timeZone, t);
}

/** Exact epoch ms of a local wall-clock time (TZDate semantics, incl. DST gaps), memoized. */
const dayStarts = new Map<string, number>();

function localWallToEpoch(timeZone: string, isoDate: string, hh: number, mm: number): number {
  const key = `${timeZone}|${hh}:${mm}|${isoDate}`;
  const cached = dayStarts.get(key);
  if (cached !== undefined) return cached;
  const match = ISO_DATE.exec(isoDate);
  /* v8 ignore next */
  if (!match) throw new RangeError(`Invalid date ${isoDate}`);
  const ms = new TZDate(Number(match[1]), Number(match[2]) - 1, Number(match[3]), hh, mm, 0, 0, timeZone).getTime();
  if (dayStarts.size >= TIME_CACHE_LIMITS.dayStarts) dayStarts.clear();
  dayStarts.set(key, ms);
  return ms;
}

/** Test-only introspection of the memo caches. */
export function timeCacheSizes(): { zoneHours: number; dayStarts: number; timeZones: number } {
  return { zoneHours: zoneHours.size, dayStarts: dayStarts.size, timeZones: validTimeZones.size };
}

/** 'HH:mm' or 'HH:mm:ss' → minutes after local midnight; null when invalid. */
export function parseDayStart(value: string): number | null {
  const match = typeof value === "string" ? DAY_START.exec(value) : null;
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function dayNumber(isoDate: string): number {
  const match = ISO_DATE.exec(isoDate);
  /* v8 ignore next */
  if (!match) throw new RangeError(`Invalid date ${isoDate}`);
  return Math.round(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86_400_000);
}

export function addDays(isoDate: string, days: number): string {
  return new Date((dayNumber(isoDate) + days) * 86_400_000).toISOString().slice(0, 10);
}

export function toIso(ms: number): string {
  return new Date(ms).toISOString();
}

export function floorMin(ms: number): number {
  return ms <= 0 ? 0 : Math.floor(ms / MS_PER_MIN);
}

export function ceilMin(ms: number): number {
  return ms <= 0 ? 0 : Math.ceil(ms / MS_PER_MIN);
}

export interface DayCalendar {
  readonly timeZone: string;
  /** Epoch ms at which the carrier 24-hour period labelled `isoDate` starts. */
  dayStart(isoDate: string): number;
  /** Label (YYYY-MM-DD) of the carrier period containing instant `t`. */
  dayOf(t: number): string;
  /** Local wall-clock text, e.g. 'Mon Mar 9, 14:30 CDT'. */
  formatLocal(t: number): string;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const pad = (n: number) => n.toString().padStart(2, "0");

/** UTC fields of this Date are the wall-clock fields of `t` in `timeZone` (as TZDate's getters). */
function wallClock(timeZone: string, t: number): { wall: Date; abbr: string } {
  const zone = zoneAt(timeZone, t);
  return { wall: new Date(t + zone.offsetMs), abbr: zone.abbr };
}

export function makeCalendar(timeZone: string, dayStartMinutes: number): DayCalendar {
  const hh = Math.floor(dayStartMinutes / 60);
  const mm = dayStartMinutes % 60;

  const dayStart = (isoDate: string): number => localWallToEpoch(timeZone, isoDate, hh, mm);

  const localDate = (t: number): string => {
    const { wall } = wallClock(timeZone, t);
    return `${wall.getUTCFullYear()}-${pad(wall.getUTCMonth() + 1)}-${pad(wall.getUTCDate())}`;
  };

  const dayOf = (t: number): string => {
    let date = localDate(t);
    // Walk at most a couple of steps: the label is the local date of the period start.
    while (dayStart(date) > t) date = addDays(date, -1);
    while (dayStart(addDays(date, 1)) <= t) date = addDays(date, 1);
    return date;
  };

  const formatLocal = (t: number): string => {
    const { wall, abbr } = wallClock(timeZone, t);
    return `${WEEKDAYS[wall.getUTCDay()]} ${MONTHS[wall.getUTCMonth()]} ${wall.getUTCDate()}, ${pad(wall.getUTCHours())}:${pad(wall.getUTCMinutes())} ${abbr}`;
  };

  return { timeZone, dayStart, dayOf, formatLocal };
}
