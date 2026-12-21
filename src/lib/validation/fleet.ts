import { z } from "zod";

import { uuidSchema } from "./common";

/**
 * Trucks and trailers (plan §2.2 `trucks` / `trailers`, Phase 2). Isomorphic:
 * the same schemas validate the dialog forms (react-hook-form + zodResolver)
 * and the server actions. Every rule mirrors (or is stricter than) the
 * database CHECK constraints so the DB never has to reject a well-formed form.
 */

// ---------------------------------------------------------------------------
// Enums (mirror public.equipment_status / public.trailer_type)
// ---------------------------------------------------------------------------

export const EQUIPMENT_STATUSES = ["active", "in_shop", "out_of_service", "retired"] as const;
export type EquipmentStatus = (typeof EQUIPMENT_STATUSES)[number];

export const EQUIPMENT_STATUS_LABELS: Record<EquipmentStatus, string> = {
  active: "Active",
  in_shop: "In shop",
  out_of_service: "Out of service",
  retired: "Retired",
};

export const EQUIPMENT_STATUS_DESCRIPTIONS: Record<EquipmentStatus, string> = {
  active: "Available for dispatch.",
  in_shop: "Temporarily in the shop for maintenance or repair.",
  out_of_service: "Must not be operated (failed inspection, OOS order, damage).",
  retired: "Permanently removed from the fleet. History is kept.",
};

export const TRAILER_TYPES = [
  "dry_van",
  "reefer",
  "flatbed",
  "step_deck",
  "tanker",
  "container",
  "other",
] as const;
export type TrailerType = (typeof TRAILER_TYPES)[number];

export const TRAILER_TYPE_LABELS: Record<TrailerType, string> = {
  dry_van: "Dry van",
  reefer: "Reefer",
  flatbed: "Flatbed",
  step_deck: "Step deck",
  tanker: "Tanker",
  container: "Container chassis",
  other: "Other",
};

export const equipmentStatusSchema = z.enum(EQUIPMENT_STATUSES, { error: "Choose a status" });
export const trailerTypeSchema = z.enum(TRAILER_TYPES, { error: "Choose a trailer type" });

// ---------------------------------------------------------------------------
// Field building blocks
// ---------------------------------------------------------------------------

/** Mirrors the DB check `vin ~ '^[A-HJ-NPR-Z0-9]{17}$'`. */
export const VIN_REGEX = /^[A-HJ-NPR-Z0-9]{17}$/;

/** Plates: letters, digits, single spaces or dashes; 1–10 characters. */
export const PLATE_REGEX = /^[A-Z0-9](?:[A-Z0-9 -]{0,8}[A-Z0-9])?$/;

/** US states + DC + territories, then Canadian provinces (cross-border fleets). */
export const US_STATE_CODES = [
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA",
  "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM",
  "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA",
  "WV", "WI", "WY", "AS", "GU", "MP", "PR", "VI",
] as const;
export const CA_PROVINCE_CODES = [
  "AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT",
] as const;
export const PLATE_STATE_CODES: readonly string[] = [...US_STATE_CODES, ...CA_PROVINCE_CODES];
const PLATE_STATE_SET = new Set<string>(PLATE_STATE_CODES);

export function isPlateStateCode(value: string): boolean {
  return PLATE_STATE_SET.has(value);
}

export const MIN_MODEL_YEAR = 1980;
/** Next model year is sold from mid-year, so allow current year + 1. */
export function maxModelYear(now: Date = new Date()): number {
  return now.getUTCFullYear() + 1;
}

export const MIN_COMPLIANCE_DATE = "2000-01-01";
export const MAX_COMPLIANCE_DATE = "2100-12-31";

/** "" / whitespace / null / undefined → null, everything else trimmed. */
function blankToNull(v: unknown): unknown {
  if (v === undefined || v === null) return null;
  if (typeof v === "string") {
    const t = v.trim();
    return t === "" ? null : t;
  }
  return v;
}

const nullableTrimmed = z.union([z.string(), z.null(), z.undefined()]).transform((v) => {
  const t = (v ?? "").trim();
  return t === "" ? null : t;
});

/** Unit number: required, 1–20, normalised to upper case so "t101" and "T101" collide. */
export const unitNumberSchema = z
  .string({ error: "Unit number is required" })
  .trim()
  .min(1, "Unit number is required")
  .max(20, "Unit number must be at most 20 characters")
  .regex(/^[A-Za-z0-9][A-Za-z0-9 \-_/.#]*$/, "Use letters, digits, spaces and - _ / . #")
  .transform((v) => v.toUpperCase().replace(/\s+/g, " "));

/** Optional VIN: 17 characters, digits and capital letters except I, O and Q. */
export const vinSchema = nullableTrimmed
  .transform((v) => (v === null ? null : v.toUpperCase().replace(/[\s-]/g, "")))
  .superRefine((v, ctx) => {
    if (v === null) return;
    if (v.length !== 17) {
      ctx.addIssue({ code: "custom", message: `A VIN has exactly 17 characters (got ${v.length})` });
      return;
    }
    if (/[IOQ]/.test(v)) {
      ctx.addIssue({ code: "custom", message: "A VIN never contains the letters I, O or Q" });
      return;
    }
    if (!VIN_REGEX.test(v)) {
      ctx.addIssue({ code: "custom", message: "A VIN uses only digits and capital letters" });
    }
  });

/** Optional license plate, upper-cased. */
export const plateSchema = nullableTrimmed
  .transform((v) => (v === null ? null : v.toUpperCase().replace(/\s+/g, " ")))
  .refine((v) => v === null || v.length <= 10, "A plate has at most 10 characters")
  .refine((v) => v === null || PLATE_REGEX.test(v), "Use letters, digits, spaces or dashes");

/** Optional 2-letter US state / territory / Canadian province code (DB: `^[A-Z]{2}$`). */
export const plateStateSchema = nullableTrimmed
  .transform((v) => (v === null ? null : v.toUpperCase()))
  .refine((v) => v === null || isPlateStateCode(v), "Choose a valid US state or Canadian province code");

/** Optional integer from a form string or number. */
function optionalInt(label: string, min: number, max: number | (() => number)) {
  return z
    .union([z.string(), z.number(), z.null(), z.undefined()])
    .transform((v, ctx) => {
      const b = blankToNull(v);
      if (b === null) return null;
      const n = typeof b === "number" ? b : Number(String(b).replace(/,/g, ""));
      if (!Number.isFinite(n) || !Number.isInteger(n)) {
        ctx.addIssue({ code: "custom", message: `${label} must be a whole number` });
        return z.NEVER;
      }
      const hi = typeof max === "function" ? max() : max;
      if (n < min || n > hi) {
        ctx.addIssue({ code: "custom", message: `${label} must be between ${min} and ${hi}` });
        return z.NEVER;
      }
      return n;
    });
}

export const modelYearSchema = optionalInt("Model year", MIN_MODEL_YEAR, () => maxModelYear());
export const odometerSchema = optionalInt("Odometer", 0, 5_000_000);
export const trailerLengthSchema = optionalInt("Length", 10, 60);

/** True for a real calendar date in `YYYY-MM-DD` form. */
export function isCalendarDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** Optional calendar date (`YYYY-MM-DD`, from `<input type="date">`) within 2000–2100. */
export function optionalDateSchema(label: string) {
  return nullableTrimmed.superRefine((v, ctx) => {
    if (v === null) return;
    if (!isCalendarDate(v)) {
      ctx.addIssue({ code: "custom", message: `${label} must be a valid date (YYYY-MM-DD)` });
      return;
    }
    if (v < MIN_COMPLIANCE_DATE || v > MAX_COMPLIANCE_DATE) {
      ctx.addIssue({ code: "custom", message: `${label} must be between 2000 and 2100` });
    }
  });
}

function optionalTextField(max: number, label: string) {
  return nullableTrimmed.refine(
    (v) => v === null || v.length <= max,
    `${label} must be at most ${max} characters`,
  );
}

// ---------------------------------------------------------------------------
// Form / action schemas
// ---------------------------------------------------------------------------

const equipmentBaseShape = {
  unitNumber: unitNumberSchema,
  vin: vinSchema,
  make: optionalTextField(40, "Make"),
  model: optionalTextField(40, "Model"),
  modelYear: modelYearSchema,
  licensePlate: plateSchema,
  plateState: plateStateSchema,
  annualInspectionDueOn: optionalDateSchema("Annual inspection due date"),
  registrationExpiresOn: optionalDateSchema("Registration expiry"),
  notes: optionalTextField(2000, "Notes"),
};

function plateNeedsState<T extends { licensePlate: string | null; plateState: string | null }>(
  value: T,
  ctx: z.RefinementCtx,
) {
  if (value.licensePlate && !value.plateState) {
    ctx.addIssue({ code: "custom", path: ["plateState"], message: "Choose the plate's state" });
  }
  if (!value.licensePlate && value.plateState) {
    ctx.addIssue({ code: "custom", path: ["licensePlate"], message: "Enter the plate number for this state" });
  }
}

export const truckFormSchema = z
  .object({
    ...equipmentBaseShape,
    odometerMiles: odometerSchema,
    eldDeviceSerial: optionalTextField(50, "ELD serial"),
  })
  .superRefine(plateNeedsState);
export type TruckFormInput = z.input<typeof truckFormSchema>;
export type TruckFormValues = z.output<typeof truckFormSchema>;

export const trailerFormSchema = z
  .object({
    ...equipmentBaseShape,
    trailerType: trailerTypeSchema,
    lengthFt: trailerLengthSchema,
  })
  .superRefine(plateNeedsState);
export type TrailerFormInput = z.input<typeof trailerFormSchema>;
export type TrailerFormValues = z.output<typeof trailerFormSchema>;

export const equipmentKindSchema = z.enum(["truck", "trailer"]);
export type EquipmentKind = z.infer<typeof equipmentKindSchema>;

export const changeEquipmentStatusSchema = z.object({
  id: uuidSchema,
  status: equipmentStatusSchema,
  reason: z
    .string({ error: "A reason is required" })
    .trim()
    .min(3, "Give a short reason (at least 3 characters)")
    .max(500, "Reason must be at most 500 characters"),
});
export type ChangeEquipmentStatusInput = z.input<typeof changeEquipmentStatusSchema>;

export const equipmentIdSchema = z.object({ id: uuidSchema });

// ---------------------------------------------------------------------------
// Mapping helpers (form values → DB columns)
// ---------------------------------------------------------------------------

export function truckValuesToRow(v: TruckFormValues) {
  return {
    unit_number: v.unitNumber,
    vin: v.vin,
    make: v.make,
    model: v.model,
    model_year: v.modelYear,
    license_plate: v.licensePlate,
    plate_state: v.plateState,
    odometer_miles: v.odometerMiles,
    eld_device_serial: v.eldDeviceSerial,
    annual_inspection_due_on: v.annualInspectionDueOn,
    registration_expires_on: v.registrationExpiresOn,
    notes: v.notes,
  };
}

export function trailerValuesToRow(v: TrailerFormValues) {
  return {
    unit_number: v.unitNumber,
    vin: v.vin,
    make: v.make,
    model: v.model,
    model_year: v.modelYear,
    license_plate: v.licensePlate,
    plate_state: v.plateState,
    trailer_type: v.trailerType,
    length_ft: v.lengthFt,
    annual_inspection_due_on: v.annualInspectionDueOn,
    registration_expires_on: v.registrationExpiresOn,
    notes: v.notes,
  };
}

// ---------------------------------------------------------------------------
// List filters (URL)
// ---------------------------------------------------------------------------

export const FLEET_TABS = ["trucks", "trailers"] as const;
export type FleetTab = (typeof FLEET_TABS)[number];

export const COMPLIANCE_FILTERS = ["due_soon", "overdue"] as const;
export type ComplianceFilter = (typeof COMPLIANCE_FILTERS)[number];
export const COMPLIANCE_FILTER_LABELS: Record<ComplianceFilter, string> = {
  due_soon: "Due soon",
  overdue: "Overdue / expired",
};

export const FLEET_SORTABLE = ["unit", "year", "status", "inspection", "registration"] as const;

/** Removes characters that would break a PostgREST `or=(...)` filter. */
export function sanitizeFleetSearch(q: string): string {
  return q
    .replace(/[^A-Za-z0-9 \-_/.#]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
}

// ---------------------------------------------------------------------------
// Compliance date state (mirrors v_compliance_expirations: expired if before
// today in the home-terminal timezone; expiring within doc_expiry_alert_days)
// ---------------------------------------------------------------------------

export type ExpiryState = "valid" | "expiring" | "expired";

/** Whole days from `today` to `date` (both `YYYY-MM-DD`). Negative = past. */
export function daysBetween(today: string, date: string): number {
  const toUtc = (s: string) => {
    const [y, m, d] = s.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((toUtc(date) - toUtc(today)) / 86_400_000);
}

export function expiryState(date: string | null, today: string, alertDays: number): ExpiryState | null {
  if (!date) return null;
  const days = daysBetween(today, date);
  if (days < 0) return "expired";
  if (days <= alertDays) return "expiring";
  return "valid";
}

/** `YYYY-MM-DD` of `now` in an IANA timezone. */
export function calendarDateInTimeZone(now: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
    return `${get("year")}-${get("month")}-${get("day")}`;
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/** Adds whole days to a `YYYY-MM-DD` date. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Read models (isomorphic types shared by src/server/queries/fleet.ts and the
// fleet components, which may not import server queries)
// ---------------------------------------------------------------------------

export type FleetContext = {
  timeZone: string;
  /** `YYYY-MM-DD` in the home-terminal timezone. */
  today: string;
  /** company_settings.doc_expiry_alert_days (same threshold as v_compliance_expirations). */
  alertDays: number;
};

export type CurrentDriver = {
  driverId: string;
  fullName: string;
  driverCode: string;
  role: "primary" | "co_driver";
  /** The other unit on the same assignment (trailer for a truck, truck for a trailer). */
  pairedUnit: string | null;
  pairedId: string | null;
  since: string;
};

export type EquipmentBase = {
  id: string;
  unitNumber: string;
  vin: string | null;
  make: string | null;
  model: string | null;
  modelYear: number | null;
  licensePlate: string | null;
  plateState: string | null;
  status: EquipmentStatus;
  annualInspectionDueOn: string | null;
  registrationExpiresOn: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
};

export type TruckRow = EquipmentBase & {
  kind: "truck";
  odometerMiles: number | null;
  eldDeviceSerial: string | null;
};

export type TrailerRow = EquipmentBase & {
  kind: "trailer";
  trailerType: TrailerType;
  lengthFt: number | null;
};

export type EquipmentRow = TruckRow | TrailerRow;

export type AssignmentHistoryRow = {
  id: string;
  driverId: string;
  driverName: string;
  driverCode: string;
  coDriverId: string | null;
  coDriverName: string | null;
  pairedId: string | null;
  pairedUnit: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  notes: string | null;
};

export type EquipmentHistoryCounts = { assignments: number; loads: number; documents: number };

export type AuditEntry = {
  id: number;
  occurredAt: string;
  actorName: string | null;
  actorRole: string | null;
  action: string;
  changedFields: string[];
  context: Record<string, unknown>;
  oldData: Record<string, unknown> | null;
  newData: Record<string, unknown> | null;
};

export type EquipmentDetail<T extends EquipmentRow> = {
  equipment: T;
  currentDrivers: CurrentDriver[];
  assignments: AssignmentHistoryRow[];
  history: EquipmentHistoryCounts;
  /** null when the viewer may not read audit logs (dispatcher). */
  audit: AuditEntry[] | null;
};
