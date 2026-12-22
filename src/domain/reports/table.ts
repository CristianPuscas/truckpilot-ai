/**
 * Report table model shared by the report pages and the CSV export, so the
 * export always carries exactly the rows and columns the page shows.
 * Pure and isomorphic.
 */
import type { CsvColumn, CsvValue } from "@/domain/format/csv";

export type ReportCell = string | number | boolean | null;
export type ReportRow = Record<string, ReportCell>;

export type ColumnFormat =
  | "text"
  | "int"
  | "decimal"
  | "hours"
  | "miles"
  | "usd"
  | "percent"
  | "minutes"
  | "date"
  | "datetime"
  | "bool";

export type ReportColumn = {
  key: string;
  label: string;
  format: ColumnFormat;
  /** Summed in the table footer (numeric columns only). */
  total?: boolean;
};

export type ReportTable = {
  id: string;
  title: string;
  description?: string;
  columns: ReportColumn[];
  rows: ReportRow[];
  emptyText: string;
};

/** Units shown in CSV headers so plain numbers stay self-describing. */
const CSV_UNIT: Partial<Record<ColumnFormat, string>> = {
  hours: "h",
  miles: "mi",
  usd: "USD",
  percent: "%",
  minutes: "min",
};

/** Rounds to 2 decimals (sums of 2-decimal values without float noise). */
export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** Footer totals: the sum of every `total` column over all rows (non-numbers skipped). */
export function tableTotals(table: Pick<ReportTable, "columns" | "rows">): Record<string, number> {
  const out: Record<string, number> = {};
  for (const col of table.columns) {
    if (!col.total) continue;
    let sum = 0;
    for (const row of table.rows) {
      const v = row[col.key];
      if (typeof v === "number" && Number.isFinite(v)) sum += v;
    }
    out[col.key] = round2(sum);
  }
  return out;
}

const dtFormatters = new Map<string, Intl.DateTimeFormat>();

/** ISO instant → `YYYY-MM-DD HH:mm` in `timeZone` (24 h; Excel parses it as a date-time). */
export function localDateTime(iso: string, timeZone: string): string {
  let f = dtFormatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    dtFormatters.set(timeZone, f);
  }
  const parts = Object.fromEntries(f.formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

/** CSV value of one cell: raw numbers, local date-times, Yes/No. */
export function csvValue(value: ReportCell, format: ColumnFormat, timeZone: string): CsvValue {
  if (value === null) return null;
  if (format === "bool") return value === true ? "Yes" : value === false ? "No" : String(value);
  if (format === "datetime" && typeof value === "string") return localDateTime(value, timeZone);
  return value;
}

/** CSV columns of a report table: header with unit, values as `csvValue`. */
export function csvColumns(table: Pick<ReportTable, "columns">, timeZone: string): CsvColumn<ReportRow>[] {
  return table.columns.map((col) => {
    const unit = CSV_UNIT[col.format];
    return {
      header: unit ? `${col.label} (${unit})` : col.label,
      value: (row: ReportRow) => csvValue(row[col.key] ?? null, col.format, timeZone),
    };
  });
}
