import { z } from "zod";

import type { DocumentType } from "@/lib/validation/documents";

/**
 * AI document analysis (Phase 6): one extraction schema per document type.
 * Isomorphic — the server sends the API schema to Claude (structured outputs),
 * the UI renders the stored, normalized result with these field definitions.
 *
 * The API schemas stay simple (strings / numbers / booleans, nullable): Claude
 * fills what it can read and `null` otherwise. `normalizeExtraction` then
 * applies the app's own rules (ISO dates, trimmed strings, bounded lengths);
 * anything that fails becomes `null` and is reported in `issues`.
 */

const text = () => z.string().nullable();
const date = () => z.string().nullable().describe("Calendar date as YYYY-MM-DD, or null if not printed/legible");
const flag = () => z.boolean().nullable();
const summary = () => z.string().nullable().describe("One or two plain sentences describing the document; no advice");

export const bolPodApiSchema = z.object({
  shipper: text().describe("Shipper / origin company name"),
  consignee: text().describe("Consignee / receiver company name"),
  bol_number: text().describe("Bill of lading number"),
  pickup_date: date(),
  delivery_date: date(),
  shipper_signature_present: flag().describe("True if a shipper signature is visible"),
  consignee_signature_present: flag().describe("True if a consignee / receiver signature is visible"),
  driver_signature_present: flag().describe("True if a driver/carrier signature is visible"),
  summary: summary(),
});

export const rateConfirmationApiSchema = z.object({
  broker: text().describe("Broker company name"),
  load_reference: text().describe("Broker load / reference number"),
  rate_amount: z.number().nullable().describe("Total linehaul rate in US dollars as a number"),
  pickup_location: text().describe("Pickup city, state"),
  pickup_date: date(),
  delivery_location: text().describe("Delivery city, state"),
  delivery_date: date(),
  summary: summary(),
});

export const cdlApiSchema = z.object({
  holder_name: text(),
  license_class: text().describe("CDL class letter: A, B or C"),
  issuing_state: text().describe("Two-letter US state code of the issuing state"),
  issue_date: date(),
  expiration_date: date(),
  summary: summary(),
});

export const medicalCardApiSchema = z.object({
  holder_name: text(),
  examiner_name: text(),
  issuing_state: text().describe("Two-letter US state code on the certificate, if any"),
  issue_date: date().describe("Examination date as YYYY-MM-DD"),
  expiration_date: date(),
  summary: summary(),
});

export const insuranceApiSchema = z.object({
  insurer: text().describe("Insurance company name"),
  policy_number: text(),
  effective_date: date(),
  expiry_date: date(),
  summary: summary(),
});

export const genericApiSchema = z.object({
  document_date: date().describe("Issue / document date as YYYY-MM-DD"),
  expiration_date: date(),
  summary: summary(),
});

export type ExtractionKind = "bol_pod" | "rate_confirmation" | "cdl" | "medical_card" | "insurance" | "generic";

export function extractionKind(type: DocumentType): ExtractionKind {
  switch (type) {
    case "bol":
    case "pod":
      return "bol_pod";
    case "rate_confirmation":
    case "cdl":
    case "medical_card":
    case "insurance":
      return type;
    default:
      return "generic";
  }
}

export const API_SCHEMAS = {
  bol_pod: bolPodApiSchema,
  rate_confirmation: rateConfirmationApiSchema,
  cdl: cdlApiSchema,
  medical_card: medicalCardApiSchema,
  insurance: insuranceApiSchema,
  generic: genericApiSchema,
} as const;

/** Which documents column a field may be applied to (human click → audited server action). */
export type ApplyTarget = "issued_on" | "expires_on";

export type FieldKind = "text" | "date" | "boolean" | "money" | "state" | "cdl_class";

export type FieldDef = { key: string; label: string; kind: FieldKind; applyTo?: ApplyTarget };

export const EXTRACTION_FIELDS: Record<ExtractionKind, readonly FieldDef[]> = {
  bol_pod: [
    { key: "shipper", label: "Shipper", kind: "text" },
    { key: "consignee", label: "Consignee", kind: "text" },
    { key: "bol_number", label: "BOL number", kind: "text" },
    { key: "pickup_date", label: "Pickup date", kind: "date" },
    { key: "delivery_date", label: "Delivery date", kind: "date" },
    { key: "shipper_signature_present", label: "Shipper signature", kind: "boolean" },
    { key: "consignee_signature_present", label: "Consignee signature", kind: "boolean" },
    { key: "driver_signature_present", label: "Driver signature", kind: "boolean" },
  ],
  rate_confirmation: [
    { key: "broker", label: "Broker", kind: "text" },
    { key: "load_reference", label: "Load reference", kind: "text" },
    { key: "rate_amount", label: "Rate", kind: "money" },
    { key: "pickup_location", label: "Pickup", kind: "text" },
    { key: "pickup_date", label: "Pickup date", kind: "date" },
    { key: "delivery_location", label: "Delivery", kind: "text" },
    { key: "delivery_date", label: "Delivery date", kind: "date" },
  ],
  cdl: [
    { key: "holder_name", label: "Holder", kind: "text" },
    { key: "license_class", label: "Class", kind: "cdl_class" },
    { key: "issuing_state", label: "State", kind: "state" },
    { key: "issue_date", label: "Issued", kind: "date", applyTo: "issued_on" },
    { key: "expiration_date", label: "Expires", kind: "date", applyTo: "expires_on" },
  ],
  medical_card: [
    { key: "holder_name", label: "Holder", kind: "text" },
    { key: "examiner_name", label: "Examiner", kind: "text" },
    { key: "issuing_state", label: "State", kind: "state" },
    { key: "issue_date", label: "Examined", kind: "date", applyTo: "issued_on" },
    { key: "expiration_date", label: "Expires", kind: "date", applyTo: "expires_on" },
  ],
  insurance: [
    { key: "insurer", label: "Insurer", kind: "text" },
    { key: "policy_number", label: "Policy number", kind: "text" },
    { key: "effective_date", label: "Effective", kind: "date", applyTo: "issued_on" },
    { key: "expiry_date", label: "Expires", kind: "date", applyTo: "expires_on" },
  ],
  generic: [
    { key: "document_date", label: "Document date", kind: "date", applyTo: "issued_on" },
    { key: "expiration_date", label: "Expires", kind: "date", applyTo: "expires_on" },
  ],
};

export type ExtractionValue = string | number | boolean | null;
export type NormalizedExtraction = {
  kind: ExtractionKind;
  fields: Record<string, ExtractionValue>;
  summary: string | null;
  /** Values Claude returned that failed the app's checks (they are stored as null). */
  issues: string[];
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_TEXT = 200;
const US_STATES = new Set(
  "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(
    " ",
  ),
);

export function isValidIsoDate(v: string): boolean {
  if (!ISO_DATE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return false;
  const year = d.getUTCFullYear();
  return d.toISOString().slice(0, 10) === v && year >= 1950 && year <= 2100;
}

function normalizeValue(def: FieldDef, raw: unknown): { value: ExtractionValue; issue?: string } {
  if (raw === null || raw === undefined) return { value: null };
  switch (def.kind) {
    case "boolean":
      return typeof raw === "boolean" ? { value: raw } : { value: null, issue: `${def.label}: not a yes/no value` };
    case "money": {
      const n = typeof raw === "number" ? raw : Number.NaN;
      if (!Number.isFinite(n) || n < 0 || n > 10_000_000) return { value: null, issue: `${def.label}: not a valid amount` };
      return { value: Math.round(n * 100) / 100 };
    }
    case "date": {
      const s = typeof raw === "string" ? raw.trim() : "";
      if (!s) return { value: null };
      return isValidIsoDate(s) ? { value: s } : { value: null, issue: `${def.label}: "${s.slice(0, 40)}" is not a valid date` };
    }
    case "state": {
      const s = typeof raw === "string" ? raw.trim().toUpperCase() : "";
      if (!s) return { value: null };
      return US_STATES.has(s) ? { value: s } : { value: null, issue: `${def.label}: "${s.slice(0, 20)}" is not a US state code` };
    }
    case "cdl_class": {
      const s = typeof raw === "string" ? raw.trim().toUpperCase().replace(/^CLASS\s+/, "") : "";
      if (!s) return { value: null };
      return ["A", "B", "C"].includes(s) ? { value: s } : { value: null, issue: `${def.label}: "${s.slice(0, 20)}" is not A, B or C` };
    }
    default: {
      const s = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
      if (!s) return { value: null };
      return { value: s.slice(0, MAX_TEXT) };
    }
  }
}

/**
 * Validates Claude's output against the per-type API schema, then applies the
 * app rules. Throws only when the shape is wrong (wrong type / missing keys).
 */
export function normalizeExtraction(kind: ExtractionKind, output: unknown): NormalizedExtraction {
  const parsed = API_SCHEMAS[kind].parse(output) as Record<string, unknown>;
  const fields: Record<string, ExtractionValue> = {};
  const issues: string[] = [];
  for (const def of EXTRACTION_FIELDS[kind]) {
    const { value, issue } = normalizeValue(def, parsed[def.key]);
    fields[def.key] = value;
    if (issue) issues.push(issue);
  }
  const rawSummary = typeof parsed.summary === "string" ? parsed.summary.replace(/\s+/g, " ").trim() : "";
  return { kind, fields, summary: rawSummary ? rawSummary.slice(0, 500) : null, issues };
}

/** Reads a stored `document_analyses.extracted` value back (defensive; null when unusable). */
export const storedExtractionSchema = z.object({
  kind: z.enum(["bol_pod", "rate_confirmation", "cdl", "medical_card", "insurance", "generic"]),
  fields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  summary: z.string().nullable(),
  issues: z.array(z.string()),
});

export function readStoredExtraction(value: unknown): NormalizedExtraction | null {
  const r = storedExtractionSchema.safeParse(value);
  return r.success ? r.data : null;
}

export const analyzeDocumentSchema = z.object({ documentId: z.uuid("Invalid document") });

export const applyAnalysisValueSchema = z.object({
  analysisId: z.uuid("Invalid analysis"),
  field: z.string().min(1).max(60),
});
export type ApplyAnalysisValueInput = z.infer<typeof applyAnalysisValueSchema>;

/** The field definition for `field` when it may be applied to the document, else null. */
export function applicableField(kind: ExtractionKind, field: string): (FieldDef & { applyTo: ApplyTarget }) | null {
  const def = EXTRACTION_FIELDS[kind].find((f) => f.key === field);
  return def?.applyTo ? (def as FieldDef & { applyTo: ApplyTarget }) : null;
}
