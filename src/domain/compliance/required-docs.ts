/**
 * Required-document rules for the Safety module's "Missing documents" list
 * (ARCHITECTURE_PLAN §7 PHASE 5). Pure and deterministic: no I/O, no clock —
 * the caller passes `today` (company-timezone calendar date) and `now`.
 *
 * VERIFY WITH SAFETY: the rules and constants below are a configurable starting
 * point, not a regulatory determination. Change REQUIRED_DOCS_CONFIG after the
 * company's Safety department confirms its policy.
 *
 *  - Each ACTIVE driver must have a current `cdl` and a current `medical_card`
 *    document (not archived, not rejected, and not expired: no expiry date or an
 *    expiry date on/after today).
 *  - Each DELIVERED load must have a `bol` and a `pod` document once
 *    `loadGraceHours` (72 h) have passed since delivery. Up to and including the
 *    72nd hour the load is still inside its grace period and nothing is missing.
 *  - Each truck that is not retired must have `registration`, `insurance` and an
 *    `inspection_report` dated within the last 12 months (issued date, else the
 *    upload date). Registration and insurance with an expiry date are current
 *    while not expired; without one they must be dated within 12 months.
 *    A company-level insurance document (linked to no entity) covers every truck
 *    when `companyInsuranceCoversTrucks` is on.
 */

export const REQUIRED_DOCS_CONFIG = {
  driverDocTypes: ["cdl", "medical_card"],
  loadDocTypes: ["bol", "pod"],
  /** Hours after delivery before a missing BOL / POD counts as missing. */
  loadGraceHours: 72,
  /** Delivered loads older than this are not checked (keeps the list actionable). */
  loadLookbackDays: 365,
  truckDocTypes: ["registration", "insurance", "inspection_report"],
  /** Truck documents (and registration/insurance without an expiry) must be this recent. */
  truckDocMaxAgeMonths: 12,
  companyInsuranceCoversTrucks: true,
} as const;

export type RequiredDocsConfig = {
  driverDocTypes: readonly RequiredDocType[];
  loadDocTypes: readonly RequiredDocType[];
  loadGraceHours: number;
  loadLookbackDays: number;
  truckDocTypes: readonly RequiredDocType[];
  truckDocMaxAgeMonths: number;
  companyInsuranceCoversTrucks: boolean;
};

export type RequiredDocType = "cdl" | "medical_card" | "bol" | "pod" | "registration" | "insurance" | "inspection_report";

export const REQUIRED_DOC_LABELS: Record<RequiredDocType, string> = {
  cdl: "CDL",
  medical_card: "Medical card",
  bol: "Bill of lading (BOL)",
  pod: "Proof of delivery (POD)",
  registration: "Registration",
  insurance: "Insurance",
  inspection_report: "Inspection report",
};

export type DocumentFact = {
  id: string;
  documentType: string;
  driverId: string | null;
  loadId: string | null;
  truckId: string | null;
  trailerId: string | null;
  /** YYYY-MM-DD */
  issuedOn: string | null;
  /** YYYY-MM-DD */
  expiresOn: string | null;
  /** Upload date in the company timezone, YYYY-MM-DD. */
  uploadedOn: string;
  reviewStatus: "pending" | "approved" | "rejected";
  archived: boolean;
};

export type DriverFact = { id: string; label: string; employmentStatus: string };
export type LoadFact = { id: string; label: string; status: string; deliveredAt: string | null };
export type TruckFact = { id: string; label: string; status: string };

export type MissingReason = "missing" | "expired" | "outdated";

export type MissingDocItem = {
  key: string;
  subjectType: "driver" | "load" | "truck";
  subjectId: string;
  subjectLabel: string;
  documentType: RequiredDocType;
  reason: MissingReason;
  /** Human-readable explanation of the rule that failed. */
  detail: string;
};

export type MissingDocsInput = {
  drivers: readonly DriverFact[];
  loads: readonly LoadFact[];
  trucks: readonly TruckFact[];
  documents: readonly DocumentFact[];
  /** Company-timezone calendar date, YYYY-MM-DD. */
  today: string;
  /** Epoch ms. */
  now: number;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HOUR_MS = 3_600_000;

function assertDate(d: string, name: string) {
  if (!DATE_RE.test(d)) throw new Error(`${name} must be YYYY-MM-DD`);
}

/** `day` shifted by `months` calendar months, clamped to the month's last day (Mar 31 − 1 → Feb 28/29). */
export function addMonths(day: string, months: number): string {
  assertDate(day, "day");
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

/** Not archived and not rejected: the document can satisfy a requirement. */
export function isUsableDocument(doc: Pick<DocumentFact, "archived" | "reviewStatus">): boolean {
  return !doc.archived && doc.reviewStatus !== "rejected";
}

/** No expiry date, or expiring today or later (an item expiring today is still current today). */
export function isCurrentOn(doc: Pick<DocumentFact, "expiresOn">, today: string): boolean {
  return doc.expiresOn === null || doc.expiresOn >= today;
}

/** The document's date: issued date, else the upload date. */
export function documentDate(doc: Pick<DocumentFact, "issuedOn" | "uploadedOn">): string {
  return doc.issuedOn ?? doc.uploadedOn;
}

/** Dated on/after `today − months` (exactly 12 months ago still counts). */
export function isWithinMonths(day: string, today: string, months: number): boolean {
  return day >= addMonths(today, -months);
}

/** When a delivered load's BOL / POD become due (epoch ms), or null when it has no delivery time. */
export function loadDocsDueAt(load: Pick<LoadFact, "deliveredAt">, graceHours: number): number | null {
  if (!load.deliveredAt) return null;
  const t = Date.parse(load.deliveredAt);
  return Number.isFinite(t) ? t + graceHours * HOUR_MS : null;
}

function latestExpiry(docs: readonly DocumentFact[]): string | null {
  return docs.reduce<string | null>((max, d) => (d.expiresOn && (!max || d.expiresOn > max) ? d.expiresOn : max), null);
}

function latestDate(docs: readonly DocumentFact[]): string | null {
  return docs.reduce<string | null>((max, d) => {
    const day = documentDate(d);
    return !max || day > max ? day : max;
  }, null);
}

function groupBy<K extends keyof DocumentFact>(docs: readonly DocumentFact[], key: K): Map<string, DocumentFact[]> {
  const map = new Map<string, DocumentFact[]>();
  for (const doc of docs) {
    const id = doc[key];
    if (typeof id !== "string") continue;
    const list = map.get(id);
    if (list) list.push(doc);
    else map.set(id, [doc]);
  }
  return map;
}

/**
 * Every unmet requirement, ordered drivers → trucks → loads, then by label and
 * document type. Each item is one (subject, document type) pair.
 */
export function findMissingDocuments(
  input: MissingDocsInput,
  config: RequiredDocsConfig = REQUIRED_DOCS_CONFIG,
): MissingDocItem[] {
  const { today, now } = input;
  assertDate(today, "today");
  const usable = input.documents.filter(isUsableDocument);
  const byDriver = groupBy(usable, "driverId");
  const byLoad = groupBy(usable, "loadId");
  const byTruck = groupBy(usable, "truckId");
  const companyDocs = usable.filter((d) => !d.driverId && !d.loadId && !d.truckId && !d.trailerId);
  const months = config.truckDocMaxAgeMonths;

  const driverItems: MissingDocItem[] = [];
  for (const driver of input.drivers) {
    if (driver.employmentStatus !== "active") continue;
    const docs = byDriver.get(driver.id) ?? [];
    for (const type of config.driverDocTypes) {
      const ofType = docs.filter((d) => d.documentType === type);
      if (ofType.some((d) => isCurrentOn(d, today))) continue;
      const expired = latestExpiry(ofType);
      driverItems.push({
        key: `driver:${driver.id}:${type}`,
        subjectType: "driver",
        subjectId: driver.id,
        subjectLabel: driver.label,
        documentType: type,
        reason: ofType.length ? "expired" : "missing",
        detail: ofType.length
          ? `Latest ${REQUIRED_DOC_LABELS[type]} document expired on ${expired}`
          : `No ${REQUIRED_DOC_LABELS[type]} document on file`,
      });
    }
  }

  const truckItems: MissingDocItem[] = [];
  for (const truck of input.trucks) {
    if (truck.status === "retired") continue;
    const docs = byTruck.get(truck.id) ?? [];
    for (const type of config.truckDocTypes) {
      let ofType = docs.filter((d) => d.documentType === type);
      if (type === "insurance" && config.companyInsuranceCoversTrucks) {
        ofType = ofType.concat(companyDocs.filter((d) => d.documentType === "insurance"));
      }
      const valid = (d: DocumentFact) =>
        type === "inspection_report"
          ? isWithinMonths(documentDate(d), today, months) && isCurrentOn(d, today)
          : d.expiresOn !== null
            ? isCurrentOn(d, today)
            : isWithinMonths(documentDate(d), today, months);
      if (ofType.some(valid)) continue;
      let reason: MissingReason = "missing";
      let detail = `No ${REQUIRED_DOC_LABELS[type]} document on file`;
      if (ofType.length) {
        const expired = ofType.filter((d) => d.expiresOn !== null && d.expiresOn < today);
        if (type !== "inspection_report" && expired.length === ofType.length) {
          reason = "expired";
          detail = `Latest ${REQUIRED_DOC_LABELS[type]} document expired on ${latestExpiry(expired)}`;
        } else {
          reason = "outdated";
          detail = `Latest ${REQUIRED_DOC_LABELS[type]} document is dated ${latestDate(ofType)} (older than ${months} months or expired)`;
        }
      }
      truckItems.push({
        key: `truck:${truck.id}:${type}`,
        subjectType: "truck",
        subjectId: truck.id,
        subjectLabel: truck.label,
        documentType: type,
        reason,
        detail,
      });
    }
  }

  const loadItems: MissingDocItem[] = [];
  const lookbackStart = now - config.loadLookbackDays * 24 * HOUR_MS;
  for (const load of input.loads) {
    if (load.status !== "delivered") continue;
    const dueAt = loadDocsDueAt(load, config.loadGraceHours);
    if (dueAt === null) continue;
    const deliveredAt = dueAt - config.loadGraceHours * HOUR_MS;
    if (deliveredAt < lookbackStart) continue;
    if (now <= dueAt) continue; // still inside the grace period
    const docs = byLoad.get(load.id) ?? [];
    for (const type of config.loadDocTypes) {
      if (docs.some((d) => d.documentType === type)) continue;
      loadItems.push({
        key: `load:${load.id}:${type}`,
        subjectType: "load",
        subjectId: load.id,
        subjectLabel: load.label,
        documentType: type,
        reason: "missing",
        detail: `No ${REQUIRED_DOC_LABELS[type]} ${config.loadGraceHours} h after delivery`,
      });
    }
  }

  const byLabel = (a: MissingDocItem, b: MissingDocItem) =>
    a.subjectLabel.localeCompare(b.subjectLabel) || a.documentType.localeCompare(b.documentType);
  return [...driverItems.sort(byLabel), ...truckItems.sort(byLabel), ...loadItems.sort(byLabel)];
}
