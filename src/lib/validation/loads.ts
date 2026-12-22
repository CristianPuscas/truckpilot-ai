import { z } from "zod";

import { CANCELLABLE_STATUSES, LOAD_STATUSES, type LoadStatus } from "@/domain/loads/status";

import { isValidTimeZone, optionalText, uuidSchema } from "./common";
import { optionalUuidSchema } from "./drivers";
import { localDateTimeSchema, localDateTimeToUtc, utcToLocalInput } from "./duty-events";
import { isPlateStateCode, TRAILER_TYPES, type TrailerType } from "./fleet";

/**
 * Loads (ARCHITECTURE_PLAN §2.2 `loads`, §7 PHASE 4). Isomorphic: the same
 * schemas validate the dialog (react-hook-form + zodResolver) and the server
 * actions. Every rule mirrors or is stricter than the DB CHECK constraints.
 *
 * Times: the form holds each stop's scheduled time as a wall-clock value
 * ("YYYY-MM-DDTHH:mm") plus the stop's IANA timezone; the schema converts both
 * to UTC ISO instants (DST gaps are rejected, repeated hours take the earlier).
 */

export { LOAD_STATUSES };
export type { LoadStatus };

export const loadStatusSchema = z.enum(LOAD_STATUSES, { error: "Choose a status" });

/** Max money on a load: $9,999,999.99. */
export const MAX_RATE_CENTS = 999_999_999;
export const MAX_LOADED_MILES = 15_000;
export const MAX_DEADHEAD_MILES = 5_000;
export const MAX_WEIGHT_LBS = 200_000;

const POSTAL_REGEX = /^[A-Za-z0-9][A-Za-z0-9 -]{2,9}$/;
const RATE_REGEX = /^\d{1,7}(?:\.\d{1,2})?$/;
const MILES_REGEX = /^\d{1,5}(?:\.\d)?$/;

/** "$2,450.5" → 245050 cents; null when not a valid amount. Exact (no float rounding). */
export function parseDollarsToCents(input: string): number | null {
  const cleaned = input.trim().replace(/^\$/, "").replace(/,/g, "").trim();
  if (!RATE_REGEX.test(cleaned)) return null;
  const [whole, frac = ""] = cleaned.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}

/** 245050 → "2450.50" (form value). */
export function centsToDollarsInput(cents: number): string {
  const whole = Math.trunc(cents / 100);
  const frac = Math.abs(cents % 100);
  return `${whole}.${String(frac).padStart(2, "0")}`;
}

const requiredText = (label: string, max: number) =>
  z
    .string({ error: `${label} is required` })
    .trim()
    .min(1, `${label} is required`)
    .max(max, `${label} must be at most ${max} characters`);

const stopStateSchema = z
  .string({ error: "State is required" })
  .trim()
  .transform((v) => v.toUpperCase())
  .refine((v) => v.length > 0, "State is required")
  .refine((v) => v.length === 0 || isPlateStateCode(v), "Choose a US state or Canadian province");

const postalSchema = z
  .string()
  .trim()
  .refine((v) => v === "" || POSTAL_REGEX.test(v), "Enter a valid ZIP / postal code")
  .transform((v) => (v === "" ? null : v.toUpperCase()));

const stopTimezoneSchema = z
  .string({ error: "Timezone is required" })
  .trim()
  .min(1, "Timezone is required")
  .refine(isValidTimeZone, "Choose a valid timezone");

function decimalMiles(label: string, { required, max, allowZero }: { required: boolean; max: number; allowZero: boolean }) {
  return z.string().transform((raw, ctx) => {
    const v = raw.trim().replace(/,/g, "");
    if (v === "") {
      if (required) {
        ctx.addIssue({ code: "custom", message: `${label} is required` });
        return z.NEVER;
      }
      return null;
    }
    if (!MILES_REGEX.test(v)) {
      ctx.addIssue({ code: "custom", message: `${label}: use a number with at most one decimal` });
      return z.NEVER;
    }
    const n = Number(v);
    if ((allowZero ? n < 0 : n <= 0) || n > max) {
      const limit = max.toLocaleString("en-US");
      ctx.addIssue({
        code: "custom",
        message: allowZero ? `${label} must be between 0 and ${limit}` : `${label} must be more than 0 and at most ${limit}`,
      });
      return z.NEVER;
    }
    return n;
  });
}

const rateSchema = z.string({ error: "Rate is required" }).transform((raw, ctx) => {
  if (raw.trim() === "") {
    ctx.addIssue({ code: "custom", message: "Rate is required" });
    return z.NEVER;
  }
  const cents = parseDollarsToCents(raw);
  if (cents === null) {
    ctx.addIssue({ code: "custom", message: "Enter the rate in dollars, e.g. 2450 or 2450.50" });
    return z.NEVER;
  }
  if (cents > MAX_RATE_CENTS) {
    ctx.addIssue({ code: "custom", message: "Rate is too large" });
    return z.NEVER;
  }
  return cents;
});

const weightSchema = z.string().transform((raw, ctx) => {
  const v = raw.trim().replace(/,/g, "");
  if (v === "") return null;
  if (!/^\d{1,6}$/.test(v)) {
    ctx.addIssue({ code: "custom", message: "Weight must be a whole number of pounds" });
    return z.NEVER;
  }
  const n = Number(v);
  if (n > MAX_WEIGHT_LBS) {
    ctx.addIssue({ code: "custom", message: `Weight must be at most ${MAX_WEIGHT_LBS.toLocaleString("en-US")} lbs` });
    return z.NEVER;
  }
  return n;
});

const equipmentTypeSchema = z
  .string()
  .trim()
  .refine((v) => v === "" || v === "none" || (TRAILER_TYPES as readonly string[]).includes(v), "Choose a trailer type")
  .transform((v) => (v === "" || v === "none" ? null : (v as TrailerType)));

const loadFormFields = z.object({
  brokerName: requiredText("Broker", 160),
  brokerMc: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase().replace(/\s+/g, ""))
    .refine((v) => v === "" || /^(MC-?)?\d{1,8}$/.test(v), "MC number: up to 8 digits, e.g. MC-123456")
    .transform((v) => (v === "" ? null : v)),
  brokerReference: optionalText(60, "Reference number"),
  pickupFacility: optionalText(160, "Facility"),
  pickupAddress: requiredText("Pickup address", 240),
  pickupCity: requiredText("Pickup city", 100),
  pickupState: stopStateSchema,
  pickupPostalCode: postalSchema,
  pickupAtLocal: localDateTimeSchema,
  pickupTimezone: stopTimezoneSchema,
  deliveryFacility: optionalText(160, "Facility"),
  deliveryAddress: requiredText("Delivery address", 240),
  deliveryCity: requiredText("Delivery city", 100),
  deliveryState: stopStateSchema,
  deliveryPostalCode: postalSchema,
  deliveryAtLocal: localDateTimeSchema,
  deliveryTimezone: stopTimezoneSchema,
  rate: rateSchema,
  miles: decimalMiles("Loaded miles", { required: false, max: MAX_LOADED_MILES, allowZero: false }),
  deadheadMiles: decimalMiles("Deadhead miles", { required: false, max: MAX_DEADHEAD_MILES, allowZero: true }),
  commodity: optionalText(120, "Commodity"),
  weightLbs: weightSchema,
  equipmentType: equipmentTypeSchema,
  specialInstructions: optionalText(2000, "Special instructions"),
});

/** Form + action schema. Output carries UTC ISO instants `pickupAt` / `deliveryAt`. */
export const loadFormSchema = loadFormFields.transform((v, ctx) => {
  const pickup = localDateTimeToUtc(v.pickupAtLocal, v.pickupTimezone);
  if (!pickup.ok) ctx.addIssue({ code: "custom", path: ["pickupAtLocal"], message: pickup.message });
  const delivery = localDateTimeToUtc(v.deliveryAtLocal, v.deliveryTimezone);
  if (!delivery.ok) ctx.addIssue({ code: "custom", path: ["deliveryAtLocal"], message: delivery.message });
  if (!pickup.ok || !delivery.ok) return z.NEVER;
  if (delivery.utc.getTime() <= pickup.utc.getTime()) {
    ctx.addIssue({ code: "custom", path: ["deliveryAtLocal"], message: "Delivery must be after pickup" });
    return z.NEVER;
  }
  return { ...v, pickupAt: pickup.iso, deliveryAt: delivery.iso };
});

export type LoadFormInput = z.input<typeof loadFormSchema>;
export type LoadFormValues = z.output<typeof loadFormSchema>;

export const LOAD_FORM_FIELDS = Object.keys(loadFormFields.shape) as (keyof LoadFormInput)[];

export const updateLoadSchema = z.object({ id: uuidSchema, values: loadFormSchema });
export type UpdateLoadInput = z.input<typeof updateLoadSchema>;

/** DB row (snake_case) for insert/update from validated values. */
export function loadValuesToRow(v: LoadFormValues) {
  return {
    broker_name: v.brokerName,
    broker_mc: v.brokerMc,
    broker_reference: v.brokerReference,
    pickup_facility: v.pickupFacility,
    pickup_address: v.pickupAddress,
    pickup_city: v.pickupCity,
    pickup_state: v.pickupState,
    pickup_postal_code: v.pickupPostalCode,
    pickup_at: v.pickupAt,
    pickup_timezone: v.pickupTimezone,
    delivery_facility: v.deliveryFacility,
    delivery_address: v.deliveryAddress,
    delivery_city: v.deliveryCity,
    delivery_state: v.deliveryState,
    delivery_postal_code: v.deliveryPostalCode,
    delivery_at: v.deliveryAt,
    delivery_timezone: v.deliveryTimezone,
    rate_cents: v.rate,
    miles: v.miles,
    deadhead_miles: v.deadheadMiles,
    commodity: v.commodity,
    weight_lbs: v.weightLbs,
    equipment_type: v.equipmentType,
    special_instructions: v.specialInstructions,
  };
}

/** Existing load → form strings (times shown in each stop's timezone). */
export type LoadFormSource = {
  brokerName: string;
  brokerMc: string | null;
  brokerReference: string | null;
  pickupFacility: string | null;
  pickupAddress: string;
  pickupCity: string;
  pickupState: string;
  pickupPostalCode: string | null;
  pickupAt: string;
  pickupTimezone: string;
  deliveryFacility: string | null;
  deliveryAddress: string;
  deliveryCity: string;
  deliveryState: string;
  deliveryPostalCode: string | null;
  deliveryAt: string;
  deliveryTimezone: string;
  rateCents: number;
  miles: number | null;
  deadheadMiles: number | null;
  commodity: string | null;
  weightLbs: number | null;
  equipmentType: string | null;
  specialInstructions: string | null;
};

export function loadToFormInput(l: LoadFormSource): LoadFormInput {
  const s = (v: string | number | null | undefined) => (v === null || v === undefined ? "" : String(v));
  return {
    brokerName: l.brokerName,
    brokerMc: s(l.brokerMc),
    brokerReference: s(l.brokerReference),
    pickupFacility: s(l.pickupFacility),
    pickupAddress: l.pickupAddress,
    pickupCity: l.pickupCity,
    pickupState: l.pickupState,
    pickupPostalCode: s(l.pickupPostalCode),
    pickupAtLocal: utcToLocalInput(l.pickupAt, l.pickupTimezone),
    pickupTimezone: l.pickupTimezone,
    deliveryFacility: s(l.deliveryFacility),
    deliveryAddress: l.deliveryAddress,
    deliveryCity: l.deliveryCity,
    deliveryState: l.deliveryState,
    deliveryPostalCode: s(l.deliveryPostalCode),
    deliveryAtLocal: utcToLocalInput(l.deliveryAt, l.deliveryTimezone),
    deliveryTimezone: l.deliveryTimezone,
    rate: centsToDollarsInput(l.rateCents),
    miles: s(l.miles),
    deadheadMiles: s(l.deadheadMiles),
    commodity: s(l.commodity),
    weightLbs: s(l.weightLbs),
    equipmentType: l.equipmentType ?? "",
    specialInstructions: s(l.specialInstructions),
  };
}

export function emptyLoadForm(timeZone: string): LoadFormInput {
  return {
    brokerName: "",
    brokerMc: "",
    brokerReference: "",
    pickupFacility: "",
    pickupAddress: "",
    pickupCity: "",
    pickupState: "",
    pickupPostalCode: "",
    pickupAtLocal: "",
    pickupTimezone: timeZone,
    deliveryFacility: "",
    deliveryAddress: "",
    deliveryCity: "",
    deliveryState: "",
    deliveryPostalCode: "",
    deliveryAtLocal: "",
    deliveryTimezone: timeZone,
    rate: "",
    miles: "",
    deadheadMiles: "",
    commodity: "",
    weightLbs: "",
    equipmentType: "",
    specialInstructions: "",
  };
}

// ---------------------------------------------------------------------------
// Dispatch actions
// ---------------------------------------------------------------------------
const noteSchema = optionalText(500, "Note");

export const assignLoadSchema = z
  .object({
    loadId: uuidSchema,
    driverId: z.string().trim().min(1, "Choose a driver").pipe(uuidSchema),
    truckId: optionalUuidSchema,
    trailerId: optionalUuidSchema,
    coDriverId: optionalUuidSchema,
    note: noteSchema,
  })
  .superRefine((v, ctx) => {
    if (v.coDriverId && v.coDriverId === v.driverId) {
      ctx.addIssue({ code: "custom", path: ["coDriverId"], message: "The co-driver must be a different driver" });
    }
  });
export type AssignLoadInput = z.input<typeof assignLoadSchema>;
export type AssignLoadValues = z.output<typeof assignLoadSchema>;

export const unassignLoadSchema = z.object({ loadId: uuidSchema, note: noteSchema });
export type UnassignLoadInput = z.input<typeof unassignLoadSchema>;

/** Status moves other than cancel (which needs a reason) — cancel uses cancelLoadSchema. */
export const updateLoadStatusSchema = z.object({
  loadId: uuidSchema,
  status: loadStatusSchema.refine((s) => s !== "cancelled", "Use Cancel load to cancel (a reason is required)"),
  note: noteSchema,
});
export type UpdateLoadStatusInput = z.input<typeof updateLoadStatusSchema>;

export const cancelLoadSchema = z.object({
  loadId: uuidSchema,
  reason: z
    .string({ error: "A cancellation reason is required" })
    .trim()
    .min(3, "Give a reason of at least 3 characters")
    .max(500, "The reason must be at most 500 characters"),
});
export type CancelLoadInput = z.input<typeof cancelLoadSchema>;

export const addLoadNoteSchema = z.object({
  loadId: uuidSchema,
  body: z
    .string({ error: "Write a note" })
    .trim()
    .min(1, "Write a note")
    .max(2000, "Notes must be at most 2000 characters"),
});
export type AddLoadNoteInput = z.input<typeof addLoadNoteSchema>;

export const loadFeasibilityRequestSchema = z.object({ loadId: uuidSchema, driverId: uuidSchema });
export type LoadFeasibilityRequest = z.input<typeof loadFeasibilityRequestSchema>;

/** Statuses a load can be cancelled from (for UI and action checks). */
export const CANCELLABLE = CANCELLABLE_STATUSES;
