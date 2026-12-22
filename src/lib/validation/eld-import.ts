import type { DutyStatusValue } from "./duty-events";
import { FUTURE_TOLERANCE_MS, MAX_BACKDATE_DAYS } from "./duty-events";

/**
 * ELD CSV import (ARCHITECTURE_PLAN §7 PHASE 3). Pure and isomorphic: the
 * server action parses the uploaded text, resolves driver codes and existing
 * source_refs, and commits only when every row is valid.
 *
 * Columns (header row required, any order, case-insensitive):
 *   driver_code,status,started_at_iso,location,source_ref
 */

export const ELD_CSV_COLUMNS = ["driver_code", "status", "started_at_iso", "location", "source_ref"] as const;
export type EldCsvColumn = (typeof ELD_CSV_COLUMNS)[number];

export const ELD_IMPORT_LIMITS = {
  /** Max file size in bytes (UTF-8). */
  maxBytes: 512 * 1024,
  /** Max data rows per file (the DB RPC accepts at most 2000). */
  maxRows: 2000,
} as const;

/** A small example file (times relative to `nowMs`, rounded to the minute). */
export function eldCsvTemplate(nowMs: number, driverCode = "DEMO-001"): string {
  const base = Math.floor(nowMs / 60_000) * 60_000 - 3 * 3_600_000;
  const iso = (offsetMin: number) => new Date(base + offsetMin * 60_000).toISOString().replace(".000Z", "Z");
  return (
    "driver_code,status,started_at_iso,location,source_ref\n" +
    `${driverCode},on_duty_not_driving,${iso(0)},"Demo Yard, Dallas, TX",ELD-${base / 60_000}-1\n` +
    `${driverCode},driving,${iso(30)},,ELD-${base / 60_000}-2\n`
  );
}

const STATUS_ALIASES: Record<string, DutyStatusValue> = {
  off_duty: "off_duty",
  off: "off_duty",
  sleeper_berth: "sleeper_berth",
  sleeper: "sleeper_berth",
  sb: "sleeper_berth",
  driving: "driving",
  d: "driving",
  dr: "driving",
  on_duty_not_driving: "on_duty_not_driving",
  on_duty: "on_duty_not_driving",
  on: "on_duty_not_driving",
};

const ISO_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?(Z|[+-]\d{2}:?\d{2})$/i;
const SOURCE_REF_RE = /^[A-Za-z0-9._:#/\-]+$/;
const DRIVER_CODE_RE = /^[A-Z0-9][A-Z0-9._\-]*$/;

export type EldRowError = { line: number; field: EldCsvColumn | "row"; message: string };

export type EldParsedRow = {
  /** 1-based line number in the file (the header is line 1). */
  line: number;
  driverCode: string;
  status: DutyStatusValue;
  /** UTC ISO-8601. */
  startedAt: string;
  location: string | null;
  sourceRef: string;
};

export type EldParseResult = {
  /** Problems with the file as a whole (size, header, row count). No rows are usable. */
  fileErrors: string[];
  /** Data rows seen (excluding blank lines). */
  totalRows: number;
  /** Rows that passed every row-level check. */
  rows: EldParsedRow[];
  /** Row-level errors (a row can have several). */
  errors: EldRowError[];
  /** Raw driver code / source_ref of every row with errors (for the preview table). */
  invalidRows: { line: number; driverCode: string; sourceRef: string }[];
};

/**
 * Minimal RFC 4180 CSV reader: commas, CRLF/LF, double-quoted fields with "" escapes.
 * Returns rows of raw cells with their starting line numbers.
 */
export function parseCsv(text: string): { line: number; cells: string[] }[] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const out: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = "";
  let inQuotes = false;
  let line = 1;
  let rowLine = 1;
  let i = 0;
  const endRow = () => {
    cells.push(cell);
    out.push({ line: rowLine, cells });
    cells = [];
    cell = "";
  };
  while (i < src.length) {
    const ch = src[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      if (ch === "\n") line++;
      cell += ch;
      i++;
      continue;
    }
    if (ch === '"' && cell === "") {
      inQuotes = true;
      i++;
      continue;
    }
    if (ch === ",") {
      cells.push(cell);
      cell = "";
      i++;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      endRow();
      if (ch === "\r" && src[i + 1] === "\n") i++;
      i++;
      line++;
      rowLine = line;
      continue;
    }
    cell += ch;
    i++;
  }
  if (cell !== "" || cells.length > 0) endRow();
  return out;
}

function isBlank(cells: string[]): boolean {
  return cells.every((c) => c.trim() === "");
}

/** Parses an ISO-8601 timestamp WITH an explicit offset or Z; validates the calendar date. */
export function parseIsoInstant(value: string): number | null {
  const m = ISO_RE.exec(value.trim());
  if (!m) return null;
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? "0"].map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  if (mo < 1 || mo > 12 || d < 1 || h > 23 || mi > 59 || s > 59) return null;
  if (d > new Date(Date.UTC(y, mo, 0)).getUTCDate()) return null;
  const ms = Date.parse(value.trim());
  return Number.isFinite(ms) ? ms : null;
}

export function normalizeEldStatus(value: string): DutyStatusValue | null {
  const key = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return STATUS_ALIASES[key] ?? null;
}

/**
 * Parses and validates an ELD CSV. `nowMs` is the server clock (future events are
 * rejected with the same 5-minute tolerance as the DB trigger).
 */
export function parseEldCsv(text: string, { nowMs }: { nowMs: number }): EldParseResult {
  const result: EldParseResult = { fileErrors: [], totalRows: 0, rows: [], errors: [], invalidRows: [] };
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > ELD_IMPORT_LIMITS.maxBytes) {
    result.fileErrors.push(
      `The file is ${Math.ceil(bytes / 1024)} KB; the limit is ${ELD_IMPORT_LIMITS.maxBytes / 1024} KB. Split it into smaller files.`,
    );
    return result;
  }
  const records = parseCsv(text).filter((r) => !isBlank(r.cells));
  if (records.length === 0) {
    result.fileErrors.push("The file is empty.");
    return result;
  }

  const header = records[0]!.cells.map((c) => c.trim().toLowerCase());
  const index = new Map<string, number>();
  header.forEach((h, i) => index.set(h, i));
  const missing = ELD_CSV_COLUMNS.filter((c) => !index.has(c));
  const unknown = header.filter((h) => !(ELD_CSV_COLUMNS as readonly string[]).includes(h));
  const dupes = header.filter((h, i) => header.indexOf(h) !== i);
  if (missing.length || unknown.length || dupes.length) {
    if (missing.length) result.fileErrors.push(`Missing column(s): ${missing.join(", ")}.`);
    if (unknown.length) result.fileErrors.push(`Unknown column(s): ${unknown.join(", ")}.`);
    if (dupes.length) result.fileErrors.push(`Duplicate column(s): ${[...new Set(dupes)].join(", ")}.`);
    result.fileErrors.push(`Expected header: ${ELD_CSV_COLUMNS.join(",")}`);
    return result;
  }

  const data = records.slice(1);
  result.totalRows = data.length;
  if (data.length === 0) {
    result.fileErrors.push("The file has a header but no data rows.");
    return result;
  }
  if (data.length > ELD_IMPORT_LIMITS.maxRows) {
    result.fileErrors.push(
      `The file has ${data.length} rows; the limit is ${ELD_IMPORT_LIMITS.maxRows}. Split it into smaller files.`,
    );
    return result;
  }

  const seenRefs = new Map<string, number>();
  for (const { line, cells } of data) {
    const errs: EldRowError[] = [];
    const get = (c: EldCsvColumn) => (cells[index.get(c)!] ?? "").trim();
    if (cells.length !== header.length) {
      errs.push({
        line,
        field: "row",
        message: `Expected ${header.length} columns, found ${cells.length}. Quote values that contain commas.`,
      });
      result.errors.push(...errs);
      result.invalidRows.push({ line, driverCode: get("driver_code").toUpperCase().slice(0, 40), sourceRef: get("source_ref").slice(0, 100) });
      continue;
    }

    const driverCode = get("driver_code").toUpperCase();
    if (!driverCode) errs.push({ line, field: "driver_code", message: "Driver code is required" });
    else if (driverCode.length > 40 || !DRIVER_CODE_RE.test(driverCode)) {
      errs.push({ line, field: "driver_code", message: `Invalid driver code "${driverCode.slice(0, 40)}"` });
    }

    const rawStatus = get("status");
    const status = normalizeEldStatus(rawStatus);
    if (!rawStatus) errs.push({ line, field: "status", message: "Status is required" });
    else if (!status) {
      errs.push({
        line,
        field: "status",
        message: `Unknown status "${rawStatus.slice(0, 40)}" (use off_duty, sleeper_berth, driving or on_duty_not_driving)`,
      });
    }

    const rawAt = get("started_at_iso");
    const at = rawAt ? parseIsoInstant(rawAt) : null;
    if (!rawAt) errs.push({ line, field: "started_at_iso", message: "Start time is required" });
    else if (at === null) {
      errs.push({
        line,
        field: "started_at_iso",
        message: `"${rawAt.slice(0, 40)}" is not an ISO-8601 time with a timezone (e.g. 2026-12-20T13:00:00Z)`,
      });
    } else if (at > nowMs + FUTURE_TOLERANCE_MS) {
      errs.push({ line, field: "started_at_iso", message: "Start time is in the future" });
    } else if (at < nowMs - MAX_BACKDATE_DAYS * 86_400_000) {
      errs.push({ line, field: "started_at_iso", message: `Start time is more than ${MAX_BACKDATE_DAYS} days ago` });
    }

    const location = get("location");
    if (location.length > 200) errs.push({ line, field: "location", message: "Location must be at most 200 characters" });

    const sourceRef = get("source_ref");
    if (!sourceRef) errs.push({ line, field: "source_ref", message: "source_ref is required (ELD record id)" });
    else if (sourceRef.length > 100 || !SOURCE_REF_RE.test(sourceRef)) {
      errs.push({
        line,
        field: "source_ref",
        message: "source_ref must be at most 100 characters of letters, digits and . _ : # / -",
      });
    } else if (driverCode) {
      const key = `${driverCode}\u0000${sourceRef}`;
      const first = seenRefs.get(key);
      if (first !== undefined) {
        errs.push({ line, field: "source_ref", message: `Duplicate source_ref ${sourceRef} (also on line ${first})` });
      } else {
        seenRefs.set(key, line);
      }
    }

    if (errs.length) {
      result.errors.push(...errs);
      result.invalidRows.push({ line, driverCode: driverCode.slice(0, 40), sourceRef: sourceRef.slice(0, 100) });
      continue;
    }
    result.rows.push({
      line,
      driverCode,
      status: status!,
      startedAt: new Date(at!).toISOString(),
      location: location || null,
      sourceRef,
    });
  }
  return result;
}
