import { TZDate, tzName, tzOffset } from "@date-fns/tz";
import { describe, expect, it } from "vitest";

import { computeHos } from "../compute";
import { DEFAULT_HOS_CONFIG } from "../constants";
import { addDays, isValidTimeZone, makeCalendar, TIME_CACHE_LIMITS, timeCacheSizes, zoneAt } from "../time";

import { log } from "./fixtures";

/*
 * The (timezone, UTC hour) offset cache and the day-start memo in time.ts must give
 * exactly what uncached @date-fns/tz gives (the pre-cache implementation below), across
 * DST transitions, zones that change at non-hour UTC instants and historical offsets.
 */

const MIN = 60_000;
const H = 60 * MIN;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => n.toString().padStart(2, "0");

/** The uncached reference (time.ts before the cache). */
function reference(timeZone: string, dayStartMinutes: number) {
  const hh = Math.floor(dayStartMinutes / 60);
  const mm = dayStartMinutes % 60;
  const dayStart = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number);
    return new TZDate(y!, m! - 1, d!, hh, mm, 0, 0, timeZone).getTime();
  };
  const localDate = (t: number) => {
    const l = new TZDate(t, timeZone);
    return `${l.getFullYear()}-${pad(l.getMonth() + 1)}-${pad(l.getDate())}`;
  };
  const dayOf = (t: number) => {
    let date = localDate(t);
    while (dayStart(date) > t) date = addDays(date, -1);
    while (dayStart(addDays(date, 1)) <= t) date = addDays(date, 1);
    return date;
  };
  const formatLocal = (t: number) => {
    const l = new TZDate(t, timeZone);
    const abbr = tzName(timeZone, new Date(t), "short");
    return `${WEEKDAYS[l.getDay()]} ${MONTHS[l.getMonth()]} ${l.getDate()}, ${pad(l.getHours())}:${pad(l.getMinutes())} ${abbr}`;
  };
  return { dayStart, dayOf, formatLocal };
}

/** Every 7 minutes over ±36 h around `centerIso` (7 is coprime to 60: every minute-of-hour phase). */
function instantsAround(centerIso: string): number[] {
  const c = Date.parse(centerIso);
  const out: number[] = [];
  for (let t = c - 36 * H; t <= c + 36 * H; t += 7 * MIN) out.push(t);
  return out;
}

const CASES: Array<[zone: string, around: string, dayStartMinutes: number]> = [
  ["America/Chicago", "2026-03-08T08:00:00Z", 0], // spring forward 02:00 CST → 03:00 CDT (23 h day)
  ["America/Chicago", "2026-11-01T07:00:00Z", 0], // fall back 02:00 CDT → 01:00 CST (25 h day)
  ["America/Chicago", "2026-03-08T08:00:00Z", 150], // carrier day starting at 02:30, inside the gap
  ["America/New_York", "2026-11-01T06:00:00Z", 360],
  ["America/Los_Angeles", "2026-03-08T10:00:00Z", 0],
  ["Europe/London", "2026-03-29T01:00:00Z", 0],
  ["Australia/Lord_Howe", "2026-10-03T15:30:00Z", 0], // +10:30 → +11:00 at 15:30 UTC (mid-hour)
  ["Australia/Lord_Howe", "2026-04-04T15:00:00Z", 0],
  ["America/St_Johns", "2026-03-08T05:30:00Z", 0], // −03:30 / −02:30
  ["Asia/Kathmandu", "2026-06-01T00:00:00Z", 0], // +05:45, no DST
  ["UTC", "2026-06-01T00:00:00Z", 0],
  ["America/Chicago", "1883-11-18T18:00:00Z", 0], // LMT −5:50:36 → CST (railway time)
];

describe("time.ts caches", () => {
  it.each(CASES)("%s around %s (day start %i min): same as uncached @date-fns/tz", (zone, around, dayStartMinutes) => {
    const cal = makeCalendar(zone, dayStartMinutes);
    const ref = reference(zone, dayStartMinutes);
    for (const t of instantsAround(around)) {
      expect(cal.formatLocal(t)).toBe(ref.formatLocal(t));
      const day = cal.dayOf(t);
      expect(day).toBe(ref.dayOf(t));
      expect(cal.dayStart(day)).toBe(ref.dayStart(day));
      // second (cached) read is identical
      expect(cal.formatLocal(t)).toBe(ref.formatLocal(t));
      expect(cal.dayOf(t)).toBe(day);
    }
  });

  it("DST day lengths stay 23 h / 25 h", () => {
    const cal = makeCalendar("America/Chicago", 0);
    expect(cal.dayStart("2026-03-09") - cal.dayStart("2026-03-08")).toBe(23 * H);
    expect(cal.dayStart("2026-11-02") - cal.dayStart("2026-11-01")).toBe(25 * H);
  });

  it("an hour with a mid-hour transition is looked up per instant, not cached as one value", () => {
    const zone = "Australia/Lord_Howe";
    const before = Date.parse("2026-10-03T15:29:00Z");
    const after = Date.parse("2026-10-03T15:31:00Z");
    expect(zoneAt(zone, before).offsetMs).toBe(10.5 * H);
    expect(zoneAt(zone, after).offsetMs).toBe(11 * H);
    expect(zoneAt(zone, before).offsetMs).toBe(10.5 * H); // after the hour was seen
    // the hours around it are whole-hour constant and cached
    expect(zoneAt(zone, before - H).offsetMs).toBe(10.5 * H);
    expect(zoneAt(zone, after + H).offsetMs).toBe(11 * H);
  });

  it("offsets equal what TZDate applies (seconds-rounded historical offsets included)", () => {
    for (const [zone, iso] of [
      ["America/Chicago", "1880-01-01T12:00:00Z"],
      ["Europe/Amsterdam", "1930-01-01T12:00:00Z"], // +00:19:32
      ["America/Chicago", "2026-07-01T12:00:00Z"],
    ] as const) {
      const t = Date.parse(iso);
      expect(zoneAt(zone, t).offsetMs).toBe(-Math.round(-tzOffset(zone, new Date(t)) * 60) * 1000);
    }
  });

  it("caches are bounded: a full cache is cleared and results stay correct", () => {
    const zone = "UTC";
    const cal = makeCalendar(zone, 0);
    const start = Date.parse("2000-01-01T00:00:00Z");
    for (let i = 0; i <= TIME_CACHE_LIMITS.zoneHours; i += 1) zoneAt(zone, start + i * H);
    for (let i = 0; i <= TIME_CACHE_LIMITS.dayStarts; i += 1) cal.dayStart(addDays("2000-01-01", i));
    for (let i = 0; i <= TIME_CACHE_LIMITS.timeZones; i += 1) isValidTimeZone(`Not/AZone${i}`);
    const sizes = timeCacheSizes();
    expect(sizes.zoneHours).toBeLessThanOrEqual(TIME_CACHE_LIMITS.zoneHours);
    expect(sizes.dayStarts).toBeLessThanOrEqual(TIME_CACHE_LIMITS.dayStarts);
    expect(sizes.timeZones).toBeLessThanOrEqual(TIME_CACHE_LIMITS.timeZones);
    expect(cal.formatLocal(start)).toBe("Sat Jan 1, 00:00 UTC");
    expect(cal.dayStart("2000-01-02")).toBe(start + 24 * H);
    expect(isValidTimeZone("America/Chicago")).toBe(true);
    expect(isValidTimeZone("America/Chicago")).toBe(true);
    expect(isValidTimeZone("Not/AZone")).toBe(false);
    expect(isValidTimeZone("Not/AZone")).toBe(false);
  });

  it("computeHos is byte-identical with cold and warm caches", () => {
    const l = log("2026-03-06T00:00", "America/Chicago", [
      "OFF 10h", "ON 1h", "D 5h", "OFF 0.5h", "D 4h", "OFF 34h", "ON 1h", "D 6h", "OFF 10h", "D 3h",
    ]);
    const input = { events: l.events, now: l.end, timezone: "America/Chicago", config: DEFAULT_HOS_CONFIG };
    const first = JSON.stringify(computeHos(input));
    // fill the hour cache past its bound so the next run starts from a cleared cache
    for (let i = 0; i <= TIME_CACHE_LIMITS.zoneHours; i += 1) zoneAt("UTC", i * H);
    const cold = JSON.stringify(computeHos(input));
    const warm = JSON.stringify(computeHos(input));
    expect(cold).toBe(first);
    expect(warm).toBe(first);
  });
});
