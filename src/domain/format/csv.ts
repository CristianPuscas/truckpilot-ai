/**
 * CSV writer for report exports (ARCHITECTURE_PLAN §7 PHASE 5). Pure, isomorphic.
 *
 * - RFC 4180: fields are separated by commas, records end with CRLF, a field that
 *   contains a comma, a double quote, CR or LF is wrapped in double quotes and its
 *   quotes are doubled.
 * - Formula injection (CSV injection): a text cell that starts with `=`, `+`, `-`, `@`,
 *   a tab or a carriage return — also after leading whitespace, since spreadsheet
 *   apps may trim it on import (e.g. ` =HYPERLINK(...)`) — is prefixed with a single
 *   quote so Excel / Sheets show it as text instead of evaluating it (OWASP
 *   recommendation). Finite numbers are
 *   written as numbers and are never prefixed, so negative values stay numeric.
 * - `CSV_BOM` (UTF-8 byte order mark) goes first so Excel opens the file as UTF-8.
 */

export type CsvValue = string | number | boolean | null | undefined;

export const CSV_BOM = "\uFEFF";
export const CSV_EOL = "\r\n";

const FORMULA_START = /^[=+\-@\t\r]/;
/** Leading whitespace (incl. NBSP / BOM / line breaks) before a formula trigger. */
const PADDED_FORMULA_START = /^[\s\u00a0\ufeff]+[=+\-@]/;
const NEEDS_QUOTES = /[",\r\n]/;

/** One escaped CSV field. */
export function csvCell(value: CsvValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "boolean") return value ? "true" : "false";
  let s = value;
  if (FORMULA_START.test(s) || PADDED_FORMULA_START.test(s)) s = `'${s}`;
  return NEEDS_QUOTES.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** One CSV record (no line terminator). */
export function csvRow(values: readonly CsvValue[]): string {
  return values.map(csvCell).join(",");
}

export type CsvColumn<Row> = {
  header: string;
  value: (row: Row) => CsvValue;
};

/** Records of a CSV document: the header first, then one per row (no terminators, no BOM). */
export function* csvLines<Row>(columns: readonly CsvColumn<Row>[], rows: Iterable<Row>): Generator<string> {
  yield csvRow(columns.map((c) => c.header));
  for (const row of rows) yield csvRow(columns.map((c) => c.value(row)));
}

/** A whole CSV document: BOM (default on), header, rows, each record ended by CRLF. */
export function toCsv<Row>(
  columns: readonly CsvColumn<Row>[],
  rows: Iterable<Row>,
  options: { bom?: boolean } = {},
): string {
  let out = options.bom === false ? "" : CSV_BOM;
  for (const line of csvLines(columns, rows)) out += line + CSV_EOL;
  return out;
}

/**
 * Parses RFC 4180 text (used by tests and the e2e spec to read exports back).
 * Strips a leading BOM; accepts CRLF or LF; a final line break is optional.
 */
export function parseCsv(text: string): string[][] {
  const src = text.startsWith(CSV_BOM) ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"' && field === "") {
      quoted = true;
      i++;
    } else if (ch === ",") {
      row.push(field);
      field = "";
      i++;
    } else if (ch === "\r" || ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i += ch === "\r" && src[i + 1] === "\n" ? 2 : 1;
    } else {
      field += ch;
      i++;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}
