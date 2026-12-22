import { describe, expect, it } from "vitest";

import {
  API_SCHEMAS,
  applicableField,
  EXTRACTION_FIELDS,
  extractionKind,
  isValidIsoDate,
  normalizeExtraction,
  readStoredExtraction,
} from "../document-analysis";
import { DOCUMENT_TYPES } from "../documents";

describe("document analysis schemas", () => {
  it("maps every document type to an extraction schema", () => {
    for (const type of DOCUMENT_TYPES) {
      const kind = extractionKind(type);
      expect(API_SCHEMAS[kind]).toBeDefined();
      expect(EXTRACTION_FIELDS[kind].length).toBeGreaterThan(0);
    }
    expect(extractionKind("bol")).toBe("bol_pod");
    expect(extractionKind("pod")).toBe("bol_pod");
    expect(extractionKind("registration")).toBe("generic");
  });

  it("every field definition exists in its API schema", () => {
    for (const [kind, defs] of Object.entries(EXTRACTION_FIELDS)) {
      const shape = API_SCHEMAS[kind as keyof typeof API_SCHEMAS].shape as Record<string, unknown>;
      for (const def of defs) expect(shape[def.key], `${kind}.${def.key}`).toBeDefined();
    }
  });

  it("BOL/POD: shipper, consignee, BOL number, dates, signatures", () => {
    const r = normalizeExtraction("bol_pod", {
      shipper: "  Example Shipper   Co ",
      consignee: "Sample Receiver (Demo)",
      bol_number: "BOL-123",
      pickup_date: "2026-12-01",
      delivery_date: "12/03/2026",
      shipper_signature_present: true,
      consignee_signature_present: false,
      driver_signature_present: null,
      summary: "A bill of lading.",
    });
    expect(r.fields).toMatchObject({
      shipper: "Example Shipper Co",
      consignee: "Sample Receiver (Demo)",
      bol_number: "BOL-123",
      pickup_date: "2026-12-01",
      delivery_date: null,
      shipper_signature_present: true,
      consignee_signature_present: false,
      driver_signature_present: null,
    });
    expect(r.issues).toEqual([expect.stringContaining("Delivery date")]);
    expect(r.summary).toBe("A bill of lading.");
  });

  it("rate confirmation: broker, rate, pickup/delivery", () => {
    const r = normalizeExtraction("rate_confirmation", {
      broker: "Example Logistics (Demo)",
      load_reference: "RC-9",
      rate_amount: 2450.456,
      pickup_location: "Dallas, TX",
      pickup_date: "2026-12-05",
      delivery_location: "Tulsa, OK",
      delivery_date: "2026-12-06",
      summary: null,
    });
    expect(r.fields.rate_amount).toBe(2450.46);
    expect(r.fields.pickup_location).toBe("Dallas, TX");
    expect(normalizeExtraction("rate_confirmation", { ...emptyOf("rate_confirmation"), rate_amount: -5 }).fields.rate_amount).toBeNull();
  });

  it("CDL / medical card: expiration, class, state; bad values become null with an issue", () => {
    const r = normalizeExtraction("cdl", {
      holder_name: "Demo Driver Alpha",
      license_class: "class a",
      issuing_state: "tx",
      issue_date: "2024-02-30",
      expiration_date: "2028-06-30",
      summary: null,
    });
    expect(r.fields).toMatchObject({ license_class: "A", issuing_state: "TX", issue_date: null, expiration_date: "2028-06-30" });
    expect(r.issues).toHaveLength(1);
    const m = normalizeExtraction("medical_card", { ...emptyOf("medical_card"), issuing_state: "Texas", expiration_date: "2027-01-15" });
    expect(m.fields.issuing_state).toBeNull();
    expect(m.fields.expiration_date).toBe("2027-01-15");
  });

  it("insurance: insurer, policy number, effective and expiry dates", () => {
    const r = normalizeExtraction("insurance", {
      insurer: "Sample Mutual (Demo)",
      policy_number: "POL-1",
      effective_date: "2026-01-01",
      expiry_date: "2027-01-01",
      summary: "Certificate of insurance.",
    });
    expect(r.fields).toEqual({ insurer: "Sample Mutual (Demo)", policy_number: "POL-1", effective_date: "2026-01-01", expiry_date: "2027-01-01" });
  });

  it("rejects a wrong shape (missing keys / wrong types)", () => {
    expect(() => normalizeExtraction("insurance", { insurer: "X" })).toThrow();
    expect(() => normalizeExtraction("cdl", { ...emptyOf("cdl"), expiration_date: 20280630 })).toThrow();
  });

  it("validates ISO dates strictly", () => {
    expect(isValidIsoDate("2028-02-29")).toBe(true);
    expect(isValidIsoDate("2027-02-29")).toBe(false);
    expect(isValidIsoDate("2028-2-1")).toBe(false);
    expect(isValidIsoDate("1900-01-01")).toBe(false);
  });

  it("only dates mapped to issued_on / expires_on are applicable", () => {
    expect(applicableField("cdl", "expiration_date")?.applyTo).toBe("expires_on");
    expect(applicableField("insurance", "effective_date")?.applyTo).toBe("issued_on");
    expect(applicableField("cdl", "license_class")).toBeNull();
    expect(applicableField("bol_pod", "delivery_date")).toBeNull();
    expect(applicableField("cdl", "nope")).toBeNull();
  });

  it("reads stored extractions defensively", () => {
    const n = normalizeExtraction("generic", { document_date: null, expiration_date: "2027-03-01", summary: null });
    expect(readStoredExtraction(JSON.parse(JSON.stringify(n)))).toEqual(n);
    expect(readStoredExtraction({ kind: "bogus" })).toBeNull();
    expect(readStoredExtraction(null)).toBeNull();
  });
});

function emptyOf(kind: keyof typeof API_SCHEMAS): Record<string, null> {
  return Object.fromEntries(Object.keys(API_SCHEMAS[kind].shape).map((k) => [k, null]));
}
