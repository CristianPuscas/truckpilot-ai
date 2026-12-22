import { formatInTz, formatMiles, formatMoney, timeZoneAbbreviation } from "@/domain/format";

/** "Jan 12, 8:00 AM CST" — a stop time in its own timezone. */
export function formatStopTime(iso: string, timeZone: string, style: "short" | "datetime" = "short"): string {
  try {
    return `${formatInTz(iso, timeZone, style)} ${timeZoneAbbreviation(iso, timeZone)}`;
  } catch {
    return formatInTz(iso, "UTC", style) + " UTC";
  }
}

export function formatRate(cents: number): string {
  return formatMoney(cents);
}

export function formatRpm(ratePerMile: number | null): string | null {
  if (ratePerMile === null || !Number.isFinite(ratePerMile)) return null;
  return `${formatMoney(Math.round(ratePerMile * 100))}/mi`;
}

export function formatLoadMiles(miles: number | null): string | null {
  return miles === null ? null : formatMiles(miles);
}

export function cityState(city: string, state: string): string {
  return `${city}, ${state}`;
}
