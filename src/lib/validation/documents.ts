import { z } from "zod";

import { isCalendarDate } from "@/domain/compliance/expiry";

import { optionalText, uuidSchema } from "./common";

/**
 * Documents (ARCHITECTURE_PLAN §2.2 `documents`, §3.6 storage, §7 PHASE 4).
 * Isomorphic: the upload dialog pre-checks files with the same rules the
 * server actions enforce (MIME allow-list, size, extension, magic bytes).
 */

// ---------------------------------------------------------------------------
// Types and labels (document_type / document_review_status enums)
// ---------------------------------------------------------------------------
export const DOCUMENT_TYPES = [
  "bol",
  "pod",
  "rate_confirmation",
  "cdl",
  "medical_card",
  "insurance",
  "inspection_report",
  "registration",
  "other",
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const DOCUMENT_TYPE_LABELS: Record<DocumentType, string> = {
  bol: "Bill of lading (BOL)",
  pod: "Proof of delivery (POD)",
  rate_confirmation: "Rate confirmation",
  cdl: "CDL",
  medical_card: "Medical card",
  insurance: "Insurance",
  inspection_report: "Inspection report",
  registration: "Registration",
  other: "Other",
};

/** Compact labels for table cells. */
export const DOCUMENT_TYPE_SHORT: Record<DocumentType, string> = {
  bol: "BOL",
  pod: "POD",
  rate_confirmation: "Rate con",
  cdl: "CDL",
  medical_card: "Medical card",
  insurance: "Insurance",
  inspection_report: "Inspection",
  registration: "Registration",
  other: "Other",
};

export const REVIEW_STATUSES = ["pending", "approved", "rejected"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
export const REVIEW_STATUS_LABELS: Record<ReviewStatus, string> = {
  pending: "Pending review",
  approved: "Approved",
  rejected: "Rejected",
};

export const EXPIRY_FILTER_VALUES = ["expired", "expiring", "valid", "none"] as const;
export type DocumentExpiryState = (typeof EXPIRY_FILTER_VALUES)[number];

export const LINK_KINDS = ["driver", "load", "truck", "trailer", "none"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

// ---------------------------------------------------------------------------
// Files: allow-list, size, extension ↔ MIME, magic bytes
// ---------------------------------------------------------------------------
export const ALLOWED_MIME_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;
export type AllowedMimeType = (typeof ALLOWED_MIME_TYPES)[number];

/** 20 MB: the bucket's file_size_limit and the documents.size_bytes check. */
export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;

export const MIME_EXTENSIONS: Record<AllowedMimeType, readonly string[]> = {
  "application/pdf": ["pdf"],
  "image/jpeg": ["jpg", "jpeg"],
  "image/png": ["png"],
  "image/webp": ["webp"],
};

/** The `accept` attribute for file inputs. */
export const DOCUMENT_ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp";

export function isAllowedMimeType(value: string): value is AllowedMimeType {
  return (ALLOWED_MIME_TYPES as readonly string[]).includes(value);
}

/** Lower-case extension without the dot ("" when there is none). */
export function fileExtension(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 && dot < base.length - 1 ? base.slice(dot + 1).toLowerCase() : "";
}

/** The MIME type an extension stands for, or null when it is not allowed. */
export function mimeTypeForExtension(ext: string): AllowedMimeType | null {
  const e = ext.toLowerCase();
  for (const mime of ALLOWED_MIME_TYPES) {
    if (MIME_EXTENSIONS[mime].includes(e)) return mime;
  }
  return null;
}

/** Number of leading bytes `sniffMimeType` needs. */
export const SNIFF_BYTES = 16;

/**
 * Detects the real file type from its first bytes (magic numbers). Never trust
 * the browser-declared type or the extension alone.
 *   PDF  25 50 44 46 2D            "%PDF-"
 *   JPEG FF D8 FF
 *   PNG  89 50 4E 47 0D 0A 1A 0A
 *   WEBP 52 49 46 46 ?? ?? ?? ?? 57 45 42 50   "RIFF....WEBP"
 */
export function sniffMimeType(bytes: Uint8Array): AllowedMimeType | null {
  const at = (i: number, values: number[]) => values.every((v, k) => bytes[i + k] === v);
  if (bytes.length >= 5 && at(0, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf";
  if (bytes.length >= 3 && at(0, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (bytes.length >= 8 && at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (bytes.length >= 12 && at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50])) return "image/webp";
  return null;
}

export type FileCheckIssue = { field: "file"; message: string };

/**
 * Validates a file's declared facts (name, size, browser MIME). Returns the
 * MIME type to upload with, or an error message. `browserType` may be empty
 * (some platforms don't report one); the extension then decides.
 */
export function checkFileFacts(
  fileName: string,
  sizeBytes: number,
  browserType: string,
): { ok: true; mimeType: AllowedMimeType } | { ok: false; message: string } {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return { ok: false, message: "The file is empty." };
  if (sizeBytes > MAX_DOCUMENT_BYTES) return { ok: false, message: "Files can be at most 20 MB." };
  const ext = fileExtension(fileName);
  const byExt = mimeTypeForExtension(ext);
  if (!byExt) return { ok: false, message: "Only PDF, JPG, PNG and WebP files can be uploaded." };
  const declared = browserType.trim().toLowerCase();
  if (declared && declared !== byExt && !(declared === "image/jpg" && byExt === "image/jpeg")) {
    return { ok: false, message: `The file extension .${ext} doesn't match its type (${declared}).` };
  }
  return { ok: true, mimeType: byExt };
}

/** Message when the sniffed content doesn't match the declared type. */
export function contentMismatchMessage(declared: AllowedMimeType, sniffed: AllowedMimeType | null): string | null {
  if (sniffed === declared) return null;
  if (!sniffed) return "The file content is not a valid PDF, JPG, PNG or WebP file.";
  return `The file content is ${MIME_LABELS[sniffed]}, but it was declared as ${MIME_LABELS[declared]}.`;
}

export const MIME_LABELS: Record<AllowedMimeType, string> = {
  "application/pdf": "a PDF",
  "image/jpeg": "a JPG image",
  "image/png": "a PNG image",
  "image/webp": "a WebP image",
};

// ---------------------------------------------------------------------------
// Storage path (§3.6): {scope}/{entity_uuid}/{document_uuid}/{sanitized_file_name}
// ---------------------------------------------------------------------------
export const STORAGE_SCOPES = ["drivers", "loads", "trucks", "trailers", "company"] as const;
export type StorageScope = (typeof STORAGE_SCOPES)[number];
export const COMPANY_ENTITY_ID = "00000000-0000-0000-0000-000000000000";

/** Mirrors the documents.storage_path check constraint. */
export const STORAGE_PATH_REGEX = /^(drivers|loads|trucks|trailers|company)\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[^/]+$/;

/**
 * A storage-safe file name: ASCII letters, digits, dot, dash and underscore;
 * at most 100 characters; the canonical extension for `mimeType` at the end.
 */
export function sanitizeFileName(fileName: string, mimeType: AllowedMimeType): string {
  const base = (fileName.split(/[\\/]/).pop() ?? "").normalize("NFKD");
  const ext = fileExtension(base);
  const stem = (ext ? base.slice(0, -(ext.length + 1)) : base)
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/-{2,}/g, "-")
    .replace(/^[-._]+|[-._]+$/g, "")
    .slice(0, 90);
  const allowed = MIME_EXTENSIONS[mimeType];
  const finalExt = allowed.includes(ext) ? ext : allowed[0]!;
  return `${stem || "document"}.${finalExt}`;
}

export type DocumentLinks = {
  driverId: string | null;
  loadId: string | null;
  truckId: string | null;
  trailerId: string | null;
};

/** Which link decides the storage folder, by document type then by priority. */
export function storageScopeFor(type: DocumentType, links: DocumentLinks): { scope: StorageScope; entityId: string } {
  const order: (keyof DocumentLinks)[] =
    type === "bol" || type === "pod" || type === "rate_confirmation"
      ? ["loadId", "driverId", "truckId", "trailerId"]
      : type === "registration" || type === "inspection_report"
        ? ["truckId", "trailerId", "driverId", "loadId"]
        : ["driverId", "loadId", "truckId", "trailerId"];
  const scopeOf: Record<keyof DocumentLinks, StorageScope> = {
    driverId: "drivers",
    loadId: "loads",
    truckId: "trucks",
    trailerId: "trailers",
  };
  for (const key of order) {
    const id = links[key];
    if (id) return { scope: scopeOf[key], entityId: id.toLowerCase() };
  }
  return { scope: "company", entityId: COMPANY_ENTITY_ID };
}

export function buildStoragePath(
  type: DocumentType,
  links: DocumentLinks,
  documentId: string,
  fileName: string,
  mimeType: AllowedMimeType,
): string {
  const { scope, entityId } = storageScopeFor(type, links);
  const path = `${scope}/${entityId}/${documentId.toLowerCase()}/${sanitizeFileName(fileName, mimeType)}`;
  if (!STORAGE_PATH_REGEX.test(path)) throw new RangeError(`Invalid storage path: ${path}`);
  return path;
}

// ---------------------------------------------------------------------------
// Link rules per type (data quality; enforced on upload)
// ---------------------------------------------------------------------------
export function requiredLinkMessage(type: DocumentType, links: DocumentLinks): { field: string; message: string } | null {
  if ((type === "cdl" || type === "medical_card") && !links.driverId) {
    return { field: "driverId", message: `Link the ${DOCUMENT_TYPE_SHORT[type]} to a driver` };
  }
  if ((type === "bol" || type === "pod" || type === "rate_confirmation") && !links.loadId) {
    return { field: "loadId", message: `Link the ${DOCUMENT_TYPE_SHORT[type]} to a load` };
  }
  if ((type === "registration" || type === "inspection_report") && !links.truckId && !links.trailerId) {
    return { field: "truckId", message: `Link the ${DOCUMENT_TYPE_SHORT[type].toLowerCase()} to a truck or trailer` };
  }
  return null;
}

/** Types that usually carry an expiry date (the dialog shows the field first). */
export const EXPIRING_TYPES: readonly DocumentType[] = ["cdl", "medical_card", "insurance", "registration", "inspection_report"];

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------
const optionalUuid = z
  .union([uuidSchema, z.literal(""), z.null()])
  .optional()
  .transform((v) => (v ? v.toLowerCase() : null));

const optionalDate = (label: string) =>
  z
    .union([z.string().trim(), z.null()])
    .optional()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || isCalendarDate(v), `${label} must be a valid date`);

export const documentTypeSchema = z.enum(DOCUMENT_TYPES, { error: "Choose a document type" });

/** Metadata sent by the upload dialog (the file itself goes straight to Storage). */
export const documentUploadSchema = z
  .object({
    documentType: documentTypeSchema,
    title: z.string({ error: "Title is required" }).trim().min(1, "Title is required").max(200, "Title must be at most 200 characters"),
    fileName: z.string().trim().min(1, "Choose a file").max(255, "The file name is too long"),
    mimeType: z.enum(ALLOWED_MIME_TYPES, { error: "Only PDF, JPG, PNG and WebP files can be uploaded" }),
    sizeBytes: z
      .number({ error: "Choose a file" })
      .int()
      .positive("The file is empty")
      .max(MAX_DOCUMENT_BYTES, "Files can be at most 20 MB"),
    driverId: optionalUuid,
    loadId: optionalUuid,
    truckId: optionalUuid,
    trailerId: optionalUuid,
    issuedOn: optionalDate("Issue date"),
    expiresOn: optionalDate("Expiry date"),
    notes: optionalText(2000, "Notes").optional().transform((v) => v ?? null),
  })
  .superRefine((v, ctx) => {
    const ext = fileExtension(v.fileName);
    if (!MIME_EXTENSIONS[v.mimeType].includes(ext)) {
      ctx.addIssue({
        code: "custom",
        path: ["fileName"],
        message: ext
          ? `The file extension .${ext} doesn't match ${MIME_LABELS[v.mimeType]}`
          : "The file name needs an extension (.pdf, .jpg, .png or .webp)",
      });
    }
    if (v.issuedOn && v.expiresOn && v.expiresOn < v.issuedOn) {
      ctx.addIssue({ code: "custom", path: ["expiresOn"], message: "Expiry date can't be before the issue date" });
    }
    const linkIssue = requiredLinkMessage(v.documentType, v);
    if (linkIssue) ctx.addIssue({ code: "custom", path: [linkIssue.field], message: linkIssue.message });
  });
export type DocumentUploadInput = z.input<typeof documentUploadSchema>;
export type DocumentUploadValues = z.output<typeof documentUploadSchema>;

export const documentIdSchema = z.object({ id: uuidSchema });
export const uploadIntentIdSchema = z.object({ intentId: uuidSchema });

export const reviewDocumentSchema = z
  .object({
    id: uuidSchema,
    decision: z.enum(["approved", "rejected"], { error: "Choose approve or reject" }),
    note: z.string().trim().max(1000, "Note must be at most 1000 characters").default(""),
  })
  .refine((v) => v.decision === "approved" || v.note.length > 0, {
    path: ["note"],
    message: "Explain why the document is rejected",
  });
export type ReviewDocumentInput = z.input<typeof reviewDocumentSchema>;

export const archiveDocumentSchema = z.object({ id: uuidSchema, archived: z.boolean() });

/** Filter for the embedded DocumentsTable (exactly one link). */
export const linkedDocumentsFilterSchema = z
  .object({
    driverId: optionalUuid,
    loadId: optionalUuid,
    truckId: optionalUuid,
    trailerId: optionalUuid,
    includeArchived: z.boolean().default(false),
  })
  .refine((v) => [v.driverId, v.loadId, v.truckId, v.trailerId].filter(Boolean).length === 1, {
    message: "Pass exactly one of driverId, loadId, truckId or trailerId",
  });
export type LinkedDocumentsFilter = z.output<typeof linkedDocumentsFilterSchema>;

/** Human file size: 1.2 MB, 340 KB. */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Expiry alert threshold for a document: CDL documents use the CDL threshold,
 * everything else the document threshold (same rule as v_documents_list).
 */
export function expiryThresholdDays(
  type: DocumentType,
  thresholds: { cdlAlertDays: number; docAlertDays: number },
): number {
  return type === "cdl" ? thresholds.cdlAlertDays : thresholds.docAlertDays;
}
