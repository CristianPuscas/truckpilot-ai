import { describe, expect, it } from "vitest";

import { CSV_BOM, csvCell, csvLines, csvRow, parseCsv, toCsv, type CsvColumn } from "./csv";

describe("csvCell (RFC 4180)", () => {
  it("leaves plain text and numbers alone", () => {
    expect(csvCell("Demo Driver Alpha")).toBe("Demo Driver Alpha");
    expect(csvCell(12.5)).toBe("12.5");
    expect(csvCell(0)).toBe("0");
    expect(csvCell(true)).toBe("true");
  });

  it("writes null, undefined and non-finite numbers as empty fields", () => {
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
    expect(csvCell(Number.NaN)).toBe("");
    expect(csvCell(Number.POSITIVE_INFINITY)).toBe("");
  });

  it("quotes commas, quotes and line breaks and doubles inner quotes", () => {
    expect(csvCell("Dallas, TX")).toBe('"Dallas, TX"');
    expect(csvCell('The "Big" Broker')).toBe('"The ""Big"" Broker"');
    expect(csvCell("line 1\nline 2")).toBe('"line 1\nline 2"');
    expect(csvCell("line 1\r\nline 2")).toBe('"line 1\r\nline 2"');
  });

  it("neutralizes formula injection (= + - @ tab CR)", () => {
    expect(csvCell("=HYPERLINK(\"http://x\")")).toBe('"\'=HYPERLINK(""http://x"")"');
    expect(csvCell("+1+1")).toBe("'+1+1");
    expect(csvCell("-2+3")).toBe("'-2+3");
    expect(csvCell("@SUM(A1:A2)")).toBe("'@SUM(A1:A2)");
    expect(csvCell("\t=1")).toBe("'\t=1");
    expect(csvCell("\r=1")).toBe('"\'\r=1"');
    // only the first non-whitespace character matters
    expect(csvCell("a=b")).toBe("a=b");
    expect(csvCell("Note: =x")).toBe("Note: =x");
  });

  it("neutralizes a formula behind leading whitespace (I-4)", () => {
    expect(csvCell(" =1+1")).toBe("' =1+1");
    expect(csvCell("   +SUM(A1)")).toBe("'   +SUM(A1)");
    expect(csvCell("\u00a0@cmd")).toBe("'\u00a0@cmd");
    expect(csvCell("\n-2")).toBe('"\'\n-2"');
    expect(csvCell("  plain text")).toBe("  plain text");
    expect(csvCell("   ")).toBe("   ");
  });

  it("keeps negative numbers numeric (no prefix)", () => {
    expect(csvCell(-45)).toBe("-45");
    expect(csvCell("-45")).toBe("'-45");
  });
});

describe("toCsv", () => {
  type Row = { name: string; miles: number | null };
  const columns: CsvColumn<Row>[] = [
    { header: "Driver", value: (r) => r.name },
    { header: "Miles", value: (r) => r.miles },
  ];
  const rows: Row[] = [
    { name: "Alpha, Jr.", miles: 120.5 },
    { name: "=cmd|' /C calc'!A0", miles: null },
  ];

  it("starts with a UTF-8 BOM and ends every record with CRLF", () => {
    const csv = toCsv(columns, rows);
    expect(csv.startsWith(CSV_BOM)).toBe(true);
    expect(csv).toBe(`${CSV_BOM}Driver,Miles\r\n"Alpha, Jr.",120.5\r\n'=cmd|' /C calc'!A0,\r\n`);
  });

  it("can omit the BOM", () => {
    expect(toCsv(columns, [], { bom: false })).toBe("Driver,Miles\r\n");
  });

  it("csvLines yields the header then one record per row", () => {
    expect([...csvLines(columns, rows)]).toHaveLength(3);
    expect(csvRow(["a", 1, null])).toBe("a,1,");
  });

  it("round-trips through parseCsv", () => {
    const tricky: Row[] = [
      { name: 'Quote "q", comma', miles: 1 },
      { name: "multi\nline", miles: 2 },
      { name: "", miles: 3 },
    ];
    const parsed = parseCsv(toCsv(columns, tricky));
    expect(parsed).toEqual([
      ["Driver", "Miles"],
      ['Quote "q", comma', "1"],
      ["multi\nline", "2"],
      ["", "3"],
    ]);
  });
});

describe("parseCsv", () => {
  it("accepts LF line endings and a missing final newline", () => {
    expect(parseCsv("a,b\n1,2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });
});
