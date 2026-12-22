import { z } from "zod";

import { addDays, daysBetween, isCalendarDate } from "@/domain/compliance/expiry";
import { DEFAULT_REPORT_DAYS } from "@/domain/reports/catalog";

/**
 * Report date filters (ARCHITECTURE_PLAN §7 PHASE 5): `from` / `to` are local
 * calendar dates (`YYYY-MM-DD`) in the company timezone, inclusive. Isomorphic.
 */

export type ReportRange = { from: string; to: string };

export const reportDateSchema = z
  .string({ error: "Enter a date" })
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use the YYYY-MM-DD format")
  .refine(isCalendarDate, "Enter a real calendar date");

// Object refinements also run when a field failed: only compare two real dates.
const bothDates = (r: { from: string; to: string }) => isCalendarDate(r.from) && isCalendarDate(r.to);

export function reportRangeSchema(maxDays: number) {
  return z
    .object({ from: reportDateSchema, to: reportDateSchema })
    .refine((r) => !bothDates(r) || r.from <= r.to, {
      message: "The start date must be on or before the end date",
      path: ["to"],
    })
    .refine((r) => !bothDates(r) || r.from > r.to || daysBetween(r.from, r.to) + 1 <= maxDays, {
      message: `Choose a range of at most ${maxDays} days`,
      path: ["to"],
    });
}

/** The last `DEFAULT_REPORT_DAYS` local days including `today`. */
export function defaultReportRange(today: string): ReportRange {
  return { from: addDays(today, -(DEFAULT_REPORT_DAYS - 1)), to: today };
}

const first = (v: unknown) => (Array.isArray(v) ? v[0] : v);

/**
 * Range for a report page from its search params. Missing params → the default
 * range; an invalid range → the default range plus the validation message.
 */
export function resolveReportRange(
  raw: { from?: unknown; to?: unknown },
  today: string,
  maxDays: number,
): { range: ReportRange; error: string | null } {
  const from = first(raw.from);
  const to = first(raw.to);
  if ((from === undefined || from === "") && (to === undefined || to === "")) {
    return { range: defaultReportRange(today), error: null };
  }
  const parsed = reportRangeSchema(maxDays).safeParse({ from, to });
  if (!parsed.success) {
    return { range: defaultReportRange(today), error: parsed.error.issues[0]?.message ?? "Invalid date range" };
  }
  return { range: parsed.data, error: null };
}

/** Days in an inclusive range. */
export function rangeDays(range: ReportRange): number {
  return daysBetween(range.from, range.to) + 1;
}
