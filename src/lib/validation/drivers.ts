import { z } from "zod";

import { isCalendarDate } from "@/domain/compliance/expiry";

import {
  fullNameSchema,
  optionalPhoneSchema,
  optionalText,
  timeZoneSchema,
  uuidSchema,
} from "./common";

/**
 * Driver record validation, shared by the form (client) and the server
 * actions. Mirrors the DB constraints on public.drivers (ARCHITECTURE_PLAN §2.2).
 */

export const EMPLOYMENT_STATUSES = ["active", "on_leave", "inactive", "terminated"] as const;
export type EmploymentStatus = (typeof EMPLOYMENT_STATUSES)[number];

export const EMPLOYMENT_STATUS_LABELS: Record<EmploymentStatus, string> = {
  active: "Active",
  on_leave: "On leave",
  inactive: "Inactive",
  terminated: "Terminated",
};

export const CDL_CLASSES = ["A", "B", "C"] as const;
export type CdlClass = (typeof CDL_CLASSES)[number];

/** CDL issuing jurisdictions: 50 US states, DC and Puerto Rico, plus Canadian provinces/territories. */
export const CDL_JURISDICTIONS = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado",
  CT: "Connecticut", DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia",
  HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas",
  KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts",
  MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana",
  NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico",
  NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma",
  OR: "Oregon", PA: "Pennsylvania", PR: "Puerto Rico", RI: "Rhode Island", SC: "South Carolina",
  SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia",
  WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
  AB: "Alberta", BC: "British Columbia", MB: "Manitoba", NB: "New Brunswick",
  NL: "Newfoundland and Labrador", NS: "Nova Scotia", NT: "Northwest Territories", NU: "Nunavut",
  ON: "Ontario", PE: "Prince Edward Island", QC: "Quebec", SK: "Saskatchewan", YT: "Yukon",
} as const satisfies Record<string, string>;

export type CdlJurisdiction = keyof typeof CDL_JURISDICTIONS;

export function isCdlJurisdiction(code: string): code is CdlJurisdiction {
  return Object.prototype.hasOwnProperty.call(CDL_JURISDICTIONS, code);
}

/** Mirrors DB check `driver_code ~ '^[A-Z0-9-]{2,20}$'` (input is upper-cased first). */
export const DRIVER_CODE_REGEX = /^[A-Z0-9-]{2,20}$/;

export const driverCodeSchema = z
  .string({ error: "Driver code is required" })
  .trim()
  .transform((v) => v.toUpperCase())
  .pipe(
    z
      .string()
      .min(1, "Driver code is required")
      .regex(DRIVER_CODE_REGEX, "2–20 characters: letters, digits and hyphens (e.g. DRV-1042)"),
  );

/** Canonical CDL number: spaces and hyphens removed, letters upper-cased. */
export function normalizeCdlNumber(v: string): string {
  return v.replace(/[\s-]+/g, "").toUpperCase();
}

/**
 * CDL number: alphanumeric, 4–25 characters once spaces and hyphens are removed
 * (so "ab-1234" and "AB1234" are the same CDL). The DB normalises the same way
 * (trigger `normalize_cdl_number`, check `drivers_cdl_number_format`).
 */
export const cdlNumberSchema = z
  .string({ error: "CDL number is required" })
  .transform(normalizeCdlNumber)
  .pipe(
    z
      .string()
      .min(1, "CDL number is required")
      .regex(/^[A-Z0-9]{4,25}$/, "4–25 letters or digits (spaces and hyphens are ignored)"),
  );

export const cdlStateSchema = z
  .string({ error: "Issuing state is required" })
  .trim()
  .transform((v) => v.toUpperCase())
  .pipe(
    z
      .string()
      .min(1, "Issuing state is required")
      .refine(isCdlJurisdiction, "Choose a US state or Canadian province (2-letter code)"),
  );

/** Optional CDL class: "" → null. */
export const cdlClassSchema = z
  .union([z.enum(CDL_CLASSES), z.literal("")])
  .transform((v) => (v === "" ? null : v));

const DATE_MIN = "1950-01-01";
const DATE_MAX = "2100-12-31";

/** Required calendar date `YYYY-MM-DD` (from `<input type="date">`). */
export function requiredDate(label: string) {
  return z
    .string({ error: `${label} is required` })
    .trim()
    .min(1, `${label} is required`)
    .refine(isCalendarDate, `${label} must be a valid date`)
    .refine((v) => v >= DATE_MIN && v <= DATE_MAX, `${label} must be between 1950 and 2100`);
}

/** Optional calendar date: "" → null. */
export function optionalDate(label: string) {
  return z
    .string()
    .trim()
    .refine((v) => v === "" || isCalendarDate(v), `${label} must be a valid date`)
    .refine((v) => v === "" || (v >= DATE_MIN && v <= DATE_MAX), `${label} must be between 1950 and 2100`)
    .transform((v) => (v === "" ? null : v));
}

/** Optional email: "" → null; lower-cased. */
export const optionalEmailSchema = z
  .string()
  .trim()
  .max(254, "Email is too long")
  .refine((v) => v === "" || z.email().safeParse(v).success, "Enter a valid email address")
  .transform((v) => (v === "" ? null : v.toLowerCase()));

/** Optional profile id: "" / "none" → null. */
export const optionalUuidSchema = z
  .string()
  .trim()
  .refine((v) => v === "" || v === "none" || uuidSchema.safeParse(v).success, "Invalid selection")
  .transform((v) => (v === "" || v === "none" ? null : v));

const driverFields = z.object({
  fullName: fullNameSchema,
  driverCode: driverCodeSchema,
  phone: optionalPhoneSchema,
  email: optionalEmailSchema,
  cdlNumber: cdlNumberSchema,
  cdlState: cdlStateSchema,
  cdlClass: cdlClassSchema,
  cdlExpiresOn: requiredDate("CDL expiration"),
  medicalCardExpiresOn: optionalDate("Medical card expiration"),
  homeState: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .refine((v) => v === "" || isCdlJurisdiction(v), "Choose a valid state")
    .transform((v) => (v === "" ? null : v)),
  timezone: timeZoneSchema,
  employmentStatus: z.enum(EMPLOYMENT_STATUSES, { error: "Choose an employment status" }),
  hireDate: optionalDate("Hire date"),
  terminationDate: optionalDate("Termination date"),
  dispatcherId: optionalUuidSchema,
  notes: optionalText(2000, "Notes"),
});

/**
 * Cross-field rules:
 *  - terminated drivers need a termination date (DB: drivers_terminated_has_date);
 *  - termination date is on/after the hire date (DB: drivers_termination_after_hire);
 *  - active / on-leave drivers carry no termination date (cleared on re-hire).
 */
function withDriverRules<T extends z.ZodType<z.output<typeof driverFields>>>(schema: T) {
  return schema
    .superRefine((v, ctx) => {
      if (v.employmentStatus === "terminated" && !v.terminationDate) {
        ctx.addIssue({ code: "custom", path: ["terminationDate"], message: "Termination date is required for terminated drivers" });
      }
      if (v.terminationDate && v.hireDate && v.terminationDate < v.hireDate) {
        ctx.addIssue({ code: "custom", path: ["terminationDate"], message: "Termination date can't be before the hire date" });
      }
    })
    .transform((v) =>
      v.employmentStatus === "active" || v.employmentStatus === "on_leave"
        ? { ...v, terminationDate: null }
        : v,
    );
}

export const driverFormSchema = withDriverRules(driverFields);
export type DriverFormInput = z.input<typeof driverFields>;
export type DriverFormValues = z.output<typeof driverFormSchema>;

export const createDriverSchema = driverFormSchema;
export const updateDriverSchema = withDriverRules(driverFields.extend({ id: uuidSchema }));
export type UpdateDriverInput = z.input<typeof updateDriverSchema>;

export const DRIVER_FORM_FIELDS = Object.keys(driverFields.shape) as Array<keyof DriverFormInput>;

/** Deactivation = inactive or terminated; ends active assignments (DB trigger). */
export const deactivateDriverSchema = z
  .object({
    driverId: uuidSchema,
    status: z.enum(["inactive", "terminated"], { error: "Choose inactive or terminated" }),
    terminationDate: optionalDate("Termination date"),
    reason: optionalText(500, "Reason"),
  })
  .superRefine((v, ctx) => {
    if (v.status === "terminated" && !v.terminationDate) {
      ctx.addIssue({ code: "custom", path: ["terminationDate"], message: "Termination date is required for terminated drivers" });
    }
  });
export type DeactivateDriverInput = z.input<typeof deactivateDriverSchema>;

export const deleteDriverSchema = z.object({ driverId: uuidSchema });
export type DeleteDriverInput = z.input<typeof deleteDriverSchema>;
