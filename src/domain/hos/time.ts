/**
 * Home-terminal day boundaries (carrier 24-hour periods) via @date-fns/tz.
 * Pure: no clock reads. DST-aware: a period can be 23 or 25 hours long.
 */
import { TZDate, tzName } from "@date-fns/tz";

import { MS_PER_MIN } from "./constants";

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_START = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;

export function isValidTimeZone(timeZone: string): boolean {
  if (typeof timeZone !== "string" || timeZone.length === 0) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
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

export function makeCalendar(timeZone: string, dayStartMinutes: number): DayCalendar {
  const startCache = new Map<string, number>();
  const hh = Math.floor(dayStartMinutes / 60);
  const mm = dayStartMinutes % 60;

  const dayStart = (isoDate: string): number => {
    const cached = startCache.get(isoDate);
    if (cached !== undefined) return cached;
    const match = ISO_DATE.exec(isoDate);
    /* v8 ignore next */
    if (!match) throw new RangeError(`Invalid date ${isoDate}`);
    const ms = new TZDate(Number(match[1]), Number(match[2]) - 1, Number(match[3]), hh, mm, 0, 0, timeZone).getTime();
    startCache.set(isoDate, ms);
    return ms;
  };

  const localDate = (t: number): string => {
    const local = new TZDate(t, timeZone);
    return `${local.getFullYear()}-${pad(local.getMonth() + 1)}-${pad(local.getDate())}`;
  };

  const dayOf = (t: number): string => {
    let date = localDate(t);
    // Walk at most a couple of steps: the label is the local date of the period start.
    while (dayStart(date) > t) date = addDays(date, -1);
    while (dayStart(addDays(date, 1)) <= t) date = addDays(date, 1);
    return date;
  };

  const formatLocal = (t: number): string => {
    const local = new TZDate(t, timeZone);
    const abbr = tzName(timeZone, new Date(t), "short");
    return `${WEEKDAYS[local.getDay()]} ${MONTHS[local.getMonth()]} ${local.getDate()}, ${pad(local.getHours())}:${pad(local.getMinutes())} ${abbr}`;
  };

  return { timeZone, dayStart, dayOf, formatLocal };
}
