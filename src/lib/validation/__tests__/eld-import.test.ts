import { describe, expect, it } from "vitest";

import { ELD_IMPORT_LIMITS, eldCsvTemplate, normalizeEldStatus, parseCsv, parseEldCsv, parseIsoInstant } from "../eld-import";

const NOW = Date.parse("2026-12-21T20:00:00Z");
const HEADER = "driver_code,status,started_at_iso,location,source_ref";

describe("parseCsv", () => {
  it("handles quotes, escaped quotes, commas, CRLF and a BOM", () => {
    const rows = parseCsv('\ufeffa,b,c\r\n"x, y","say ""hi""",\r\n1,2,3');
    expect(rows).toEqual([
      { line: 1, cells: ["a", "b", "c"] },
      { line: 2, cells: ["x, y", 'say "hi"', ""] },
      { line: 3, cells: ["1", "2", "3"] },
    ]);
  });

  it("keeps line numbers across quoted newlines", () => {
    const rows = parseCsv('a,b\n"multi\nline",2\nlast,3\n');
    expect(rows.map((r) => r.line)).toEqual([1, 2, 4]);
    expect(rows[1]!.cells[0]).toBe("multi\nline");
  });
});

describe("parseIsoInstant / normalizeEldStatus", () => {
  it("requires an explicit offset or Z and a real calendar date", () => {
    expect(parseIsoInstant("2026-12-20T13:00:00Z")).toBe(Date.parse("2026-12-20T13:00:00Z"));
    expect(parseIsoInstant("2026-12-20T07:00:00-06:00")).toBe(Date.parse("2026-12-20T13:00:00Z"));
    expect(parseIsoInstant("2026-12-20T07:00-0600")).toBe(Date.parse("2026-12-20T13:00:00Z"));
    expect(parseIsoInstant("2026-12-20T13:00:00.250Z")).toBe(Date.parse("2026-12-20T13:00:00.250Z"));
    expect(parseIsoInstant("2026-12-20T13:00:00")).toBeNull(); // no timezone
    expect(parseIsoInstant("2026-02-30T13:00:00Z")).toBeNull();
    expect(parseIsoInstant("12/20/2026 1:00 PM")).toBeNull();
  });

  it("accepts enum values and common ELD abbreviations", () => {
    expect(normalizeEldStatus("driving")).toBe("driving");
    expect(normalizeEldStatus(" D ")).toBe("driving");
    expect(normalizeEldStatus("OFF")).toBe("off_duty");
    expect(normalizeEldStatus("SB")).toBe("sleeper_berth");
    expect(normalizeEldStatus("On Duty")).toBe("on_duty_not_driving");
    expect(normalizeEldStatus("ON")).toBe("on_duty_not_driving");
    expect(normalizeEldStatus("lunch")).toBeNull();
  });
});

describe("parseEldCsv", () => {
  it("parses a valid file (any column order, case-insensitive header)", () => {
    const csv = [
      "SOURCE_REF,Driver_Code,status,started_at_iso,location",
      'ELD-1,demo-001,ON,2026-12-20T13:00:00Z,"Demo Yard, Dallas, TX"',
      "ELD-2,DEMO-001,driving,2026-12-20T07:30:00-06:00,",
    ].join("\n");
    const r = parseEldCsv(csv, { nowMs: NOW });
    expect(r.fileErrors).toEqual([]);
    expect(r.errors).toEqual([]);
    expect(r.totalRows).toBe(2);
    expect(r.rows).toEqual([
      {
        line: 2,
        driverCode: "DEMO-001",
        status: "on_duty_not_driving",
        startedAt: "2026-12-20T13:00:00.000Z",
        location: "Demo Yard, Dallas, TX",
        sourceRef: "ELD-1",
      },
      {
        line: 3,
        driverCode: "DEMO-001",
        status: "driving",
        startedAt: "2026-12-20T13:30:00.000Z",
        location: null,
        sourceRef: "ELD-2",
      },
    ]);
  });

  it("reports row-level errors with line numbers and keeps the good rows", () => {
    const csv = [
      HEADER,
      "DEMO-001,driving,2026-12-20T13:00:00Z,,OK-1",
      ",napping,2026-12-20T13:00:00,,", // line 3: 4 problems
      "DEMO-001,off,2026-12-22T13:00:00Z,,FUT-1", // line 4: future
      "DEMO-001,off,2026-12-20T14:00:00Z,,OK-1", // line 5: duplicate source_ref
      "DEMO-001,off,2026-12-20T14:00:00Z", // line 6: wrong column count
      "DEMO-001,sb,2026-12-20T15:00:00Z," + "x".repeat(201) + ",LOC-1", // line 7: location too long
      "DEMO 001,sb,2026-12-20T15:00:00Z,,BAD REF", // line 8: bad code + bad ref
      "",
    ].join("\n");
    const r = parseEldCsv(csv, { nowMs: NOW });
    expect(r.fileErrors).toEqual([]);
    expect(r.totalRows).toBe(7);
    expect(r.rows.map((x) => x.line)).toEqual([2]);
    const byLine = (l: number) => r.errors.filter((e) => e.line === l).map((e) => e.field);
    expect(byLine(3)).toEqual(["driver_code", "status", "started_at_iso", "source_ref"]);
    expect(byLine(4)).toEqual(["started_at_iso"]);
    expect(r.errors.find((e) => e.line === 5)?.message).toMatch(/Duplicate source_ref OK-1 \(also on line 2\)/);
    expect(byLine(6)).toEqual(["row"]);
    expect(byLine(7)).toEqual(["location"]);
    expect(byLine(8)).toEqual(["driver_code", "source_ref"]);
  });

  it("rejects bad headers, empty files and oversize files as a whole", () => {
    expect(parseEldCsv("", { nowMs: NOW }).fileErrors).toEqual(["The file is empty."]);
    expect(parseEldCsv(HEADER + "\n", { nowMs: NOW }).fileErrors[0]).toMatch(/no data rows/);
    const missing = parseEldCsv("driver_code,status,started_at\nA,B,C", { nowMs: NOW });
    expect(missing.fileErrors.join(" ")).toMatch(/Missing column\(s\): started_at_iso, location, source_ref/);
    expect(missing.fileErrors.join(" ")).toMatch(/Unknown column\(s\): started_at/);
    expect(missing.rows).toEqual([]);
    const big = HEADER + "\n" + "x".repeat(ELD_IMPORT_LIMITS.maxBytes);
    expect(parseEldCsv(big, { nowMs: NOW }).fileErrors[0]).toMatch(/limit is 512 KB/);
  });

  it("enforces the row limit", () => {
    const lines = [HEADER];
    for (let i = 0; i <= ELD_IMPORT_LIMITS.maxRows; i++) lines.push(`D-1,off,2026-12-20T13:00:00Z,,R-${i}`);
    const r = parseEldCsv(lines.join("\n"), { nowMs: NOW });
    expect(r.fileErrors[0]).toMatch(/limit is 2000/);
    expect(r.rows).toEqual([]);
  });

  it("the downloadable template parses cleanly", () => {
    const r = parseEldCsv(eldCsvTemplate(NOW), { nowMs: NOW });
    expect(r.errors).toEqual([]);
    expect(r.rows).toHaveLength(2);
  });

  it("keeps the raw driver code and source_ref of rows with errors", () => {
    const csv = [HEADER, "d-7,bogus,2026-12-20T13:00:00Z,,REF-1", "D-8,off", "D-9,off,2026-12-20T13:00:00Z,,REF-3"].join("\n");
    const r = parseEldCsv(csv, { nowMs: NOW });
    expect(r.rows.map((x) => x.line)).toEqual([4]);
    expect(r.invalidRows).toEqual([
      { line: 2, driverCode: "D-7", sourceRef: "REF-1" },
      { line: 3, driverCode: "D-8", sourceRef: "" },
    ]);
  });
});
