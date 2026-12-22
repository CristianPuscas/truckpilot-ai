import { describe, expect, it } from "vitest";

import {
  addMonths,
  findMissingDocuments,
  isCurrentOn,
  isWithinMonths,
  REQUIRED_DOCS_CONFIG,
  type DocumentFact,
  type MissingDocsInput,
} from "./required-docs";

const TODAY = "2026-12-22";
const NOW = Date.parse("2026-12-22T18:00:00Z");
const H = 3_600_000;

let seq = 0;
function doc(over: Partial<DocumentFact>): DocumentFact {
  seq += 1;
  return {
    id: `doc-${seq}`,
    documentType: "other",
    driverId: null,
    loadId: null,
    truckId: null,
    trailerId: null,
    issuedOn: null,
    expiresOn: null,
    uploadedOn: TODAY,
    reviewStatus: "approved",
    archived: false,
    ...over,
  };
}

function input(over: Partial<MissingDocsInput>): MissingDocsInput {
  return { drivers: [], loads: [], trucks: [], documents: [], today: TODAY, now: NOW, ...over };
}

const driver = { id: "drv-1", label: "Driver One", employmentStatus: "active" };
const truck = { id: "trk-1", label: "T-100", status: "active" };
const keys = (items: ReturnType<typeof findMissingDocuments>) => items.map((i) => `${i.subjectId}:${i.documentType}:${i.reason}`);

describe("date helpers", () => {
  it("addMonths clamps to the last day of the month", () => {
    expect(addMonths("2026-12-22", -12)).toBe("2025-12-22");
    expect(addMonths("2026-03-31", -1)).toBe("2026-02-28");
    expect(addMonths("2028-02-29", -12)).toBe("2027-02-28");
    expect(addMonths("2026-01-15", 1)).toBe("2026-02-15");
  });

  it("isWithinMonths includes exactly 12 months ago and excludes the day before", () => {
    expect(isWithinMonths("2025-12-22", TODAY, 12)).toBe(true);
    expect(isWithinMonths("2025-12-21", TODAY, 12)).toBe(false);
  });

  it("isCurrentOn: expiring today is current, yesterday is expired, no expiry is current", () => {
    expect(isCurrentOn({ expiresOn: TODAY }, TODAY)).toBe(true);
    expect(isCurrentOn({ expiresOn: "2026-12-21" }, TODAY)).toBe(false);
    expect(isCurrentOn({ expiresOn: null }, TODAY)).toBe(true);
  });

  it("rejects malformed dates", () => {
    expect(() => findMissingDocuments(input({ today: "12/22/2026" }))).toThrow();
  });
});

describe("drivers: current CDL and medical card", () => {
  it("reports both documents for an active driver with none", () => {
    expect(keys(findMissingDocuments(input({ drivers: [driver] })))).toEqual([
      "drv-1:cdl:missing",
      "drv-1:medical_card:missing",
    ]);
  });

  it("ignores drivers who are not active", () => {
    const others = ["on_leave", "inactive", "terminated"].map((s, i) => ({ id: `d${i}`, label: s, employmentStatus: s }));
    expect(findMissingDocuments(input({ drivers: others }))).toEqual([]);
  });

  it("current vs expired at the today boundary", () => {
    const docs = [
      doc({ documentType: "cdl", driverId: driver.id, expiresOn: TODAY }),
      doc({ documentType: "medical_card", driverId: driver.id, expiresOn: "2026-12-21" }),
    ];
    const items = findMissingDocuments(input({ drivers: [driver], documents: docs }));
    expect(keys(items)).toEqual(["drv-1:medical_card:expired"]);
    expect(items[0]!.detail).toContain("2026-12-21");
  });

  it("archived and rejected documents do not count; pending ones do", () => {
    const docs = [
      doc({ documentType: "cdl", driverId: driver.id, archived: true }),
      doc({ documentType: "cdl", driverId: driver.id, reviewStatus: "rejected" }),
      doc({ documentType: "medical_card", driverId: driver.id, reviewStatus: "pending", expiresOn: "2027-06-01" }),
    ];
    expect(keys(findMissingDocuments(input({ drivers: [driver], documents: docs })))).toEqual(["drv-1:cdl:missing"]);
  });

  it("an older expired document does not hide a newer current one", () => {
    const docs = [
      doc({ documentType: "cdl", driverId: driver.id, expiresOn: "2025-01-01" }),
      doc({ documentType: "cdl", driverId: driver.id, expiresOn: "2030-01-01" }),
      doc({ documentType: "medical_card", driverId: driver.id, expiresOn: "2027-01-01" }),
    ];
    expect(findMissingDocuments(input({ drivers: [driver], documents: docs }))).toEqual([]);
  });

  it("a document of another driver does not count", () => {
    const docs = [
      doc({ documentType: "cdl", driverId: "drv-2" }),
      doc({ documentType: "medical_card", driverId: "drv-2" }),
    ];
    expect(findMissingDocuments(input({ drivers: [driver], documents: docs }))).toHaveLength(2);
  });
});

describe("delivered loads: BOL and POD within 72 h", () => {
  const delivered = (hoursAgo: number, over: Partial<{ status: string }> = {}) => ({
    id: "load-1",
    label: "TP-000001",
    status: "delivered",
    deliveredAt: new Date(NOW - hoursAgo * H).toISOString(),
    ...over,
  });

  it("nothing is missing up to and including the 72nd hour", () => {
    expect(findMissingDocuments(input({ loads: [delivered(71)] }))).toEqual([]);
    expect(findMissingDocuments(input({ loads: [delivered(72)] }))).toEqual([]);
  });

  it("after 72 h both missing documents are reported", () => {
    const items = findMissingDocuments(input({ loads: [delivered(72 + 1 / 60)] }));
    expect(keys(items)).toEqual(["load-1:bol:missing", "load-1:pod:missing"]);
  });

  it("only the absent type is reported", () => {
    const docs = [doc({ documentType: "bol", loadId: "load-1" })];
    expect(keys(findMissingDocuments(input({ loads: [delivered(100)], documents: docs })))).toEqual(["load-1:pod:missing"]);
  });

  it("a rejected POD does not satisfy the rule", () => {
    const docs = [
      doc({ documentType: "bol", loadId: "load-1" }),
      doc({ documentType: "pod", loadId: "load-1", reviewStatus: "rejected" }),
    ];
    expect(keys(findMissingDocuments(input({ loads: [delivered(100)], documents: docs })))).toEqual(["load-1:pod:missing"]);
  });

  it("ignores loads that are not delivered, have no delivery time, or are past the lookback", () => {
    const loads = [
      delivered(100, { status: "in_transit" }),
      { id: "load-2", label: "TP-2", status: "delivered", deliveredAt: null },
      { ...delivered((REQUIRED_DOCS_CONFIG.loadLookbackDays + 1) * 24), id: "load-3" },
    ];
    expect(findMissingDocuments(input({ loads }))).toEqual([]);
  });
});

describe("trucks: registration, insurance, inspection within 12 months", () => {
  const complete = () => [
    doc({ documentType: "registration", truckId: truck.id, expiresOn: "2027-06-30" }),
    doc({ documentType: "insurance", truckId: truck.id, expiresOn: "2027-06-30" }),
    doc({ documentType: "inspection_report", truckId: truck.id, issuedOn: "2026-03-01" }),
  ];

  it("a complete truck has nothing missing; a truck with nothing misses all three", () => {
    expect(findMissingDocuments(input({ trucks: [truck], documents: complete() }))).toEqual([]);
    expect(keys(findMissingDocuments(input({ trucks: [truck] })))).toEqual([
      "trk-1:inspection_report:missing",
      "trk-1:insurance:missing",
      "trk-1:registration:missing",
    ]);
  });

  it("retired trucks are not checked", () => {
    expect(findMissingDocuments(input({ trucks: [{ ...truck, status: "retired" }] }))).toEqual([]);
  });

  it("inspection report: exactly 12 months ago passes, one day older is outdated", () => {
    const base = complete().slice(0, 2);
    const ok = [...base, doc({ documentType: "inspection_report", truckId: truck.id, issuedOn: "2025-12-22" })];
    const old = [...base, doc({ documentType: "inspection_report", truckId: truck.id, issuedOn: "2025-12-21" })];
    expect(findMissingDocuments(input({ trucks: [truck], documents: ok }))).toEqual([]);
    expect(keys(findMissingDocuments(input({ trucks: [truck], documents: old })))).toEqual(["trk-1:inspection_report:outdated"]);
  });

  it("inspection report without an issued date uses the upload date", () => {
    const base = complete().slice(0, 2);
    const docs = [...base, doc({ documentType: "inspection_report", truckId: truck.id, uploadedOn: "2025-11-30" })];
    expect(keys(findMissingDocuments(input({ trucks: [truck], documents: docs })))).toEqual(["trk-1:inspection_report:outdated"]);
  });

  it("registration with an expiry is current until it expires; expired is reported", () => {
    const [, ins, insp] = complete();
    const today = [doc({ documentType: "registration", truckId: truck.id, expiresOn: TODAY, issuedOn: "2020-01-01" }), ins!, insp!];
    const expired = [doc({ documentType: "registration", truckId: truck.id, expiresOn: "2026-12-21" }), ins!, insp!];
    expect(findMissingDocuments(input({ trucks: [truck], documents: today }))).toEqual([]);
    expect(keys(findMissingDocuments(input({ trucks: [truck], documents: expired })))).toEqual(["trk-1:registration:expired"]);
  });

  it("registration without an expiry must be dated within 12 months", () => {
    const [, ins, insp] = complete();
    const recent = [doc({ documentType: "registration", truckId: truck.id, issuedOn: "2025-12-22" }), ins!, insp!];
    const old = [doc({ documentType: "registration", truckId: truck.id, issuedOn: "2025-12-21" }), ins!, insp!];
    expect(findMissingDocuments(input({ trucks: [truck], documents: recent }))).toEqual([]);
    expect(keys(findMissingDocuments(input({ trucks: [truck], documents: old })))).toEqual(["trk-1:registration:outdated"]);
  });

  it("a current company-level insurance document covers every truck (configurable)", () => {
    const [reg, , insp] = complete();
    const company = doc({ documentType: "insurance", expiresOn: "2027-01-06" });
    const docs = [reg!, insp!, company];
    expect(findMissingDocuments(input({ trucks: [truck], documents: docs }))).toEqual([]);
    const strict = { ...REQUIRED_DOCS_CONFIG, companyInsuranceCoversTrucks: false };
    expect(keys(findMissingDocuments(input({ trucks: [truck], documents: docs }), strict))).toEqual(["trk-1:insurance:missing"]);
  });

  it("orders drivers, then trucks, then loads", () => {
    const items = findMissingDocuments(
      input({
        drivers: [driver],
        trucks: [truck],
        loads: [{ id: "load-1", label: "TP-1", status: "delivered", deliveredAt: new Date(NOW - 100 * H).toISOString() }],
      }),
    );
    expect(items.map((i) => i.subjectType)).toEqual(["driver", "driver", "truck", "truck", "truck", "load", "load"]);
  });
});
