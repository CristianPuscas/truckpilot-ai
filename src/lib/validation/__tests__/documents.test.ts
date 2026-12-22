import { describe, expect, it } from "vitest";

import {
  buildStoragePath,
  checkFileFacts,
  COMPANY_ENTITY_ID,
  contentMismatchMessage,
  documentUploadSchema,
  expiryThresholdDays,
  fileExtension,
  formatFileSize,
  linkedDocumentsFilterSchema,
  MAX_DOCUMENT_BYTES,
  mimeTypeForExtension,
  requiredLinkMessage,
  reviewDocumentSchema,
  sanitizeFileName,
  sniffMimeType,
  STORAGE_PATH_REGEX,
  storageScopeFor,
} from "../documents";

const DRIVER = "d0000000-0000-4000-8000-000000000001";
const LOAD = "10000000-0000-4000-8000-000000000001";
const TRUCK = "70000000-0000-4000-8000-000000000001";
const DOC = "e0000000-0000-4000-8000-000000000001";
const NO_LINKS = { driverId: null, loadId: null, truckId: null, trailerId: null };

const bytes = (...values: number[]) => new Uint8Array(values);
const ascii = (s: string) => new TextEncoder().encode(s);

const PDF = ascii("%PDF-1.7\n%âãÏÓ\n");
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d);
const WEBP = new Uint8Array([...ascii("RIFF"), 0x24, 0x00, 0x00, 0x00, ...ascii("WEBPVP8 ")]);

function upload(overrides: Record<string, unknown> = {}) {
  return documentUploadSchema.safeParse({
    documentType: "other",
    title: "Insurance certificate",
    fileName: "certificate.pdf",
    mimeType: "application/pdf",
    sizeBytes: 12_345,
    ...overrides,
  });
}

describe("magic-byte sniffing", () => {
  it("recognises PDF, JPEG, PNG and WebP signatures", () => {
    expect(sniffMimeType(PDF)).toBe("application/pdf");
    expect(sniffMimeType(JPEG)).toBe("image/jpeg");
    expect(sniffMimeType(PNG)).toBe("image/png");
    expect(sniffMimeType(WEBP)).toBe("image/webp");
  });

  it("rejects other content, truncated headers and look-alikes", () => {
    expect(sniffMimeType(ascii("hello, this is plain text"))).toBeNull();
    expect(sniffMimeType(ascii("<html><body>"))).toBeNull();
    expect(sniffMimeType(bytes(0x4d, 0x5a, 0x90, 0x00))).toBeNull(); // Windows executable (MZ)
    expect(sniffMimeType(bytes(0x47, 0x49, 0x46, 0x38, 0x39, 0x61))).toBeNull(); // GIF89a: not allowed
    expect(sniffMimeType(ascii("%PDF"))).toBeNull(); // no dash
    expect(sniffMimeType(bytes(0xff, 0xd8))).toBeNull();
    expect(sniffMimeType(PNG.slice(0, 7))).toBeNull();
    expect(sniffMimeType(new Uint8Array([...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WAVE")]))).toBeNull(); // RIFF audio
    expect(sniffMimeType(new Uint8Array())).toBeNull();
  });

  it("explains a mismatch between declared type and content", () => {
    expect(contentMismatchMessage("application/pdf", "application/pdf")).toBeNull();
    expect(contentMismatchMessage("image/png", null)).toMatch(/not a valid PDF, JPG, PNG or WebP/);
    expect(contentMismatchMessage("image/png", "application/pdf")).toBe(
      "The file content is a PDF, but it was declared as a PNG image.",
    );
  });
});

describe("file facts (extension, size, browser MIME)", () => {
  it("maps extensions to allowed MIME types, case-insensitively", () => {
    expect(fileExtension("scan.final.JPEG")).toBe("jpeg");
    expect(fileExtension("noext")).toBe("");
    expect(fileExtension(".hidden")).toBe("");
    expect(mimeTypeForExtension("jpg")).toBe("image/jpeg");
    expect(mimeTypeForExtension("WEBP")).toBe("image/webp");
    expect(mimeTypeForExtension("gif")).toBeNull();
    expect(mimeTypeForExtension("exe")).toBeNull();
  });

  it("accepts allowed files and derives the MIME type from the extension", () => {
    expect(checkFileFacts("bol.pdf", 100, "application/pdf")).toEqual({ ok: true, mimeType: "application/pdf" });
    expect(checkFileFacts("photo.JPG", 100, "image/jpeg")).toEqual({ ok: true, mimeType: "image/jpeg" });
    expect(checkFileFacts("photo.jpg", 100, "image/jpg")).toEqual({ ok: true, mimeType: "image/jpeg" });
    // Some platforms report no type: the extension decides.
    expect(checkFileFacts("pod.webp", 100, "")).toEqual({ ok: true, mimeType: "image/webp" });
  });

  it("rejects empty, oversized, disallowed and mismatched files", () => {
    expect(checkFileFacts("a.pdf", 0, "application/pdf")).toMatchObject({ ok: false, message: "The file is empty." });
    expect(checkFileFacts("a.pdf", MAX_DOCUMENT_BYTES + 1, "application/pdf")).toMatchObject({ ok: false });
    expect(checkFileFacts("a.pdf", MAX_DOCUMENT_BYTES, "application/pdf")).toMatchObject({ ok: true });
    expect(checkFileFacts("a.gif", 10, "image/gif")).toMatchObject({ ok: false });
    expect(checkFileFacts("a.exe", 10, "application/x-msdownload")).toMatchObject({ ok: false });
    expect(checkFileFacts("photo.png", 10, "application/pdf")).toMatchObject({
      ok: false,
      message: "The file extension .png doesn't match its type (application/pdf).",
    });
  });
});

describe("upload metadata schema", () => {
  it("accepts a valid company document and normalises optional fields", () => {
    const r = upload({ notes: "  ", issuedOn: "", expiresOn: "2027-06-30" });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data).toMatchObject({ driverId: null, loadId: null, notes: null, issuedOn: null, expiresOn: "2027-06-30" });
    }
  });

  it("rejects MIME types outside the allow-list", () => {
    const r = upload({ mimeType: "image/gif", fileName: "x.gif" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues.map((i) => i.path[0])).toContain("mimeType");
  });

  it("rejects an extension that doesn't match the declared MIME type", () => {
    const r = upload({ fileName: "scan.png", mimeType: "application/pdf" });
    expect(r.success).toBe(false);
    if (!r.success) {
      const issue = r.error.issues.find((i) => i.path[0] === "fileName");
      expect(issue?.message).toBe("The file extension .png doesn't match a PDF");
    }
    expect(upload({ fileName: "scan", mimeType: "application/pdf" }).success).toBe(false);
  });

  it("enforces the 20 MB limit and a positive size", () => {
    expect(upload({ sizeBytes: MAX_DOCUMENT_BYTES }).success).toBe(true);
    expect(upload({ sizeBytes: MAX_DOCUMENT_BYTES + 1 }).success).toBe(false);
    expect(upload({ sizeBytes: 0 }).success).toBe(false);
    expect(upload({ sizeBytes: 1.5 }).success).toBe(false);
  });

  it("validates dates and their order", () => {
    expect(upload({ issuedOn: "2026-02-30" }).success).toBe(false);
    const r = upload({ issuedOn: "2027-01-02", expiresOn: "2027-01-01" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.path).toEqual(["expiresOn"]);
    expect(upload({ issuedOn: "2027-01-01", expiresOn: "2027-01-01" }).success).toBe(true);
  });

  it("requires the right link per document type", () => {
    expect(upload({ documentType: "cdl" }).success).toBe(false);
    expect(upload({ documentType: "cdl", driverId: DRIVER }).success).toBe(true);
    expect(upload({ documentType: "bol", driverId: DRIVER }).success).toBe(false);
    expect(upload({ documentType: "pod", loadId: LOAD }).success).toBe(true);
    expect(upload({ documentType: "registration" }).success).toBe(false);
    expect(upload({ documentType: "inspection_report", truckId: TRUCK }).success).toBe(true);
    expect(requiredLinkMessage("medical_card", NO_LINKS)).toEqual({ field: "driverId", message: "Link the Medical card to a driver" });
    expect(requiredLinkMessage("insurance", NO_LINKS)).toBeNull();
  });

  it("rejects malformed link ids", () => {
    expect(upload({ driverId: "not-a-uuid" }).success).toBe(false);
  });
});

describe("storage paths (§3.6)", () => {
  it("sanitizes file names and forces the canonical extension", () => {
    expect(sanitizeFileName("BOL #42 (signed).PDF", "application/pdf")).toBe("BOL-42-signed.pdf");
    expect(sanitizeFileName("../../etc/passwd.pdf", "application/pdf")).toBe("passwd.pdf");
    expect(sanitizeFileName("C:\\scans\\Ünïcödé café.jpeg", "image/jpeg")).toBe("Unicode-cafe.jpeg");
    expect(sanitizeFileName("photo.png", "image/webp")).toBe("photo.webp");
    expect(sanitizeFileName("....pdf", "application/pdf")).toBe("document.pdf");
    expect(sanitizeFileName(`${"x".repeat(300)}.png`, "image/png")).toHaveLength(94);
  });

  it("picks the folder from the type's natural link, then by priority", () => {
    expect(storageScopeFor("bol", { ...NO_LINKS, driverId: DRIVER, loadId: LOAD })).toEqual({ scope: "loads", entityId: LOAD });
    expect(storageScopeFor("cdl", { ...NO_LINKS, driverId: DRIVER, loadId: LOAD })).toEqual({ scope: "drivers", entityId: DRIVER });
    expect(storageScopeFor("registration", { ...NO_LINKS, driverId: DRIVER, truckId: TRUCK })).toEqual({ scope: "trucks", entityId: TRUCK });
    expect(storageScopeFor("insurance", NO_LINKS)).toEqual({ scope: "company", entityId: COMPANY_ENTITY_ID });
  });

  it("builds paths that satisfy the documents.storage_path check", () => {
    const path = buildStoragePath("pod", { ...NO_LINKS, loadId: LOAD }, DOC, "POD scan.jpg", "image/jpeg");
    expect(path).toBe(`loads/${LOAD}/${DOC}/POD-scan.jpg`);
    expect(STORAGE_PATH_REGEX.test(path)).toBe(true);
    expect(STORAGE_PATH_REGEX.test(`company/${COMPANY_ENTITY_ID}/${DOC}/x.pdf`)).toBe(true);
    expect(STORAGE_PATH_REGEX.test(`secrets/${COMPANY_ENTITY_ID}/${DOC}/x.pdf`)).toBe(false);
    expect(STORAGE_PATH_REGEX.test(`drivers/${DRIVER}/x.pdf`)).toBe(false);
    expect(STORAGE_PATH_REGEX.test(`drivers/${DRIVER}/${DOC}/a/b.pdf`)).toBe(false);
  });
});

describe("review, filters, thresholds, sizes", () => {
  it("requires a note to reject but not to approve", () => {
    expect(reviewDocumentSchema.safeParse({ id: DOC, decision: "approved" }).success).toBe(true);
    expect(reviewDocumentSchema.safeParse({ id: DOC, decision: "rejected", note: "  " }).success).toBe(false);
    expect(reviewDocumentSchema.safeParse({ id: DOC, decision: "rejected", note: "Blurry scan" }).success).toBe(true);
    expect(reviewDocumentSchema.safeParse({ id: DOC, decision: "pending" }).success).toBe(false);
  });

  it("scopes an embedded table to exactly one entity", () => {
    expect(linkedDocumentsFilterSchema.safeParse({ driverId: DRIVER }).success).toBe(true);
    expect(linkedDocumentsFilterSchema.safeParse({}).success).toBe(false);
    expect(linkedDocumentsFilterSchema.safeParse({ driverId: DRIVER, loadId: LOAD }).success).toBe(false);
  });

  it("uses the CDL threshold only for CDL documents", () => {
    const t = { cdlAlertDays: 60, docAlertDays: 30 };
    expect(expiryThresholdDays("cdl", t)).toBe(60);
    expect(expiryThresholdDays("medical_card", t)).toBe(30);
    expect(expiryThresholdDays("insurance", t)).toBe(30);
  });

  it("formats file sizes", () => {
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(2048)).toBe("2 KB");
    expect(formatFileSize(5 * 1024 * 1024)).toBe("5.0 MB");
  });
});
