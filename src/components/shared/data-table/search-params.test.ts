import { describe, expect, it } from "vitest";

import { pageCount, pageRange, parseSort, parseTableParams, serializeSort } from "./search-params";

describe("parseTableParams", () => {
  const config = {
    sortable: ["name", "created_at"],
    defaultSort: { id: "name", desc: false },
    filters: { status: ["active", "inactive"] },
  } as const;

  it("applies defaults", () => {
    expect(parseTableParams({}, config)).toEqual({
      q: "",
      page: 1,
      pageSize: 25,
      sort: { id: "name", desc: false },
      filters: { status: [] },
    });
  });

  it("parses valid values", () => {
    const p = parseTableParams(
      { q: "  alpha ", page: "3", pageSize: "50", sort: "-created_at", status: "active,inactive,bogus" },
      config,
    );
    expect(p).toEqual({
      q: "alpha",
      page: 3,
      pageSize: 50,
      sort: { id: "created_at", desc: true },
      filters: { status: ["active", "inactive"] },
    });
  });

  it("rejects junk", () => {
    const p = parseTableParams({ page: "-4", pageSize: "7", sort: "password" }, config);
    expect(p.page).toBe(1);
    expect(p.pageSize).toBe(25);
    expect(p.sort).toEqual({ id: "name", desc: false });
  });

  it("takes the first value of repeated params and caps q", () => {
    const p = parseTableParams({ q: ["x".repeat(500), "y"], page: ["2", "9"] }, config);
    expect(p.q).toHaveLength(100);
    expect(p.page).toBe(2);
  });
});

describe("sort helpers", () => {
  it("round-trips", () => {
    expect(parseSort("-name", ["name"])).toEqual({ id: "name", desc: true });
    expect(serializeSort({ id: "name", desc: true })).toBe("-name");
    expect(serializeSort(null)).toBeNull();
  });
});

describe("paging helpers", () => {
  it("computes ranges and counts", () => {
    expect(pageRange(1, 25)).toEqual([0, 24]);
    expect(pageRange(3, 25)).toEqual([50, 74]);
    expect(pageCount(0, 25)).toBe(1);
    expect(pageCount(51, 25)).toBe(3);
  });
});
