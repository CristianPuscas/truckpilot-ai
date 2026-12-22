import type { AllowedMimeType, DocumentExpiryState, DocumentType, ReviewStatus } from "@/lib/validation/documents";

/** One document as the tables and the preview sheet render it (serializable). */
export type DocumentRow = {
  id: string;
  documentType: DocumentType;
  title: string;
  fileName: string;
  mimeType: AllowedMimeType;
  sizeBytes: number;
  driver: { id: string; name: string; code: string | null } | null;
  load: { id: string; number: string } | null;
  truck: { id: string; unit: string } | null;
  trailer: { id: string; unit: string } | null;
  issuedOn: string | null;
  expiresOn: string | null;
  expiryState: DocumentExpiryState;
  expiryDaysRemaining: number | null;
  reviewStatus: ReviewStatus;
  reviewerName: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  uploadedBy: string;
  uploaderName: string | null;
  uploadedAt: string;
  archivedAt: string | null;
  notes: string | null;
};

/** Company context for expiry badges and dates. */
export type DocumentsContext = {
  timeZone: string;
  /** `YYYY-MM-DD` in the home-terminal timezone. */
  today: string;
  cdlAlertDays: number;
  docAlertDays: number;
};

/** What the signed-in user may do (UI hiding only; actions + RLS enforce). */
export type DocumentPermissions = {
  canUpload: boolean;
  canReview: boolean;
  canDelete: boolean;
  /** Current user's id: dispatchers may archive their own pending uploads. */
  userId: string;
  role: "admin" | "dispatcher" | "safety";
};

export type LinkOption = { id: string; label: string; detail?: string | null; inactive?: boolean };

export type DocumentLinkOptions = {
  drivers: LinkOption[];
  loads: LinkOption[];
  trucks: LinkOption[];
  trailers: LinkOption[];
};

/** The fixed links a dialog / embedded table is scoped to. */
export type DocumentLinkProps = {
  driverId?: string;
  loadId?: string;
  truckId?: string;
  trailerId?: string;
};
