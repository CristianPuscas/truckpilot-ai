import { formatCalendarDate, formatDuration } from "@/domain/format";
import { localDateTime, type ColumnFormat, type ReportCell } from "@/domain/reports/table";

import type { ChartUnit } from "./types";

/** Display text of a report cell (the CSV carries the raw value). Isomorphic. */

const dec2 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const dec1 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const int = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const usd2 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const usd0 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

export function formatCell(value: ReportCell, format: ColumnFormat, timeZone: string): string {
  if (value === null || value === "") return "—";
  if (format === "bool") return value === true ? "Yes" : value === false ? "No" : String(value);
  if (typeof value === "string") {
    if (format === "datetime") return localDateTime(value, timeZone);
    if (format === "date" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return formatCalendarDate(value, "long");
    return value;
  }
  if (typeof value !== "number") return String(value);
  switch (format) {
    case "int":
      return int.format(value);
    case "hours":
      return `${dec2.format(value)} h`;
    case "miles":
      return `${dec2.format(value)} mi`;
    case "usd":
      return usd2.format(value);
    case "percent":
      return `${dec1.format(value)}%`;
    case "minutes":
      return formatDuration(Math.abs(value));
    default:
      return dec2.format(value);
  }
}

export function isNumericFormat(format: ColumnFormat): boolean {
  return ["int", "decimal", "hours", "miles", "usd", "percent", "minutes"].includes(format);
}

/** Axis / tooltip value text for a chart unit. */
export function formatChartValue(value: number, unit: ChartUnit, compact = false): string {
  switch (unit) {
    case "hours":
      return `${compact ? int.format(value) : dec2.format(value)} h`;
    case "miles":
      return `${int.format(value)} mi`;
    case "usd":
      return compact && Math.abs(value) >= 1000 ? `$${dec1.format(value / 1000)}k` : usd0.format(value);
    case "percent":
      return `${dec1.format(value)}%`;
    default:
      return int.format(value);
  }
}
