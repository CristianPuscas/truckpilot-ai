import { z } from "zod";

/** Shared, isomorphic zod building blocks. */

export const uuidSchema = z.uuid({ error: "Invalid id" });

export const emailSchema = z
  .string({ error: "Email is required" })
  .trim()
  .min(1, "Email is required")
  .max(254, "Email is too long")
  .pipe(z.email({ error: "Enter a valid email address" }))
  .transform((v) => v.toLowerCase());

/** Mirrors the DB check on profiles.phone / drivers.phone. */
export const PHONE_REGEX = /^\+?[0-9 ()\-.]{7,20}$/;

/** Optional phone: "" or whitespace → null. */
export const optionalPhoneSchema = z
  .string()
  .trim()
  .max(20, "Phone number is too long")
  .refine((v) => v === "" || PHONE_REGEX.test(v), "Enter a valid phone number, e.g. +1 555-0100")
  .transform((v) => (v === "" ? null : v));

/** Optional free text: "" → null. */
export function optionalText(max: number, label = "Value") {
  return z
    .string()
    .trim()
    .max(max, `${label} must be at most ${max} characters`)
    .transform((v) => (v === "" ? null : v));
}

export const fullNameSchema = z
  .string({ error: "Name is required" })
  .trim()
  .min(1, "Name is required")
  .max(120, "Name must be at most 120 characters");

/** US state / Canadian province code, mirrors DB check `~ '^[A-Z]{2}$'`. */
export const stateCodeSchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .pipe(z.string().regex(/^[A-Z]{2}$/, "Use a 2-letter state code"));

let cachedTimeZones: ReadonlySet<string> | null = null;

/** IANA timezone ids supported by the runtime (Intl). */
export function supportedTimeZones(): ReadonlySet<string> {
  if (!cachedTimeZones) {
    const zones =
      typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
    cachedTimeZones = new Set([...zones, "UTC"]);
  }
  return cachedTimeZones;
}

export function isValidTimeZone(tz: string): boolean {
  if (supportedTimeZones().has(tz)) return true;
  // Some valid aliases (e.g. "US/Central") are not listed by supportedValuesOf.
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return /^[A-Za-z_]+(\/[A-Za-z0-9_+\-]+)*$/.test(tz);
  } catch {
    return false;
  }
}

export const timeZoneSchema = z
  .string({ error: "Timezone is required" })
  .trim()
  .min(1, "Timezone is required")
  .refine(isValidTimeZone, "Choose a valid IANA timezone, e.g. America/Chicago");

/** Pagination + search params from the URL (strings in, numbers out; bad values fall back). */
export const PAGE_SIZE_DEFAULT = 25;

export const listParamsSchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  page: z.coerce.number().int().min(1).catch(1),
  pageSize: z.coerce.number().int().min(5).max(100).catch(PAGE_SIZE_DEFAULT),
  sort: z
    .string()
    .regex(/^[a-z_]+(\.(asc|desc))?$/)
    .optional()
    .catch(undefined),
});

export type ListParams = z.output<typeof listParamsSchema>;

/** Supabase range() bounds for a 1-based page. */
export function pageRange(page: number, pageSize: number): { from: number; to: number } {
  const from = (Math.max(1, page) - 1) * pageSize;
  return { from, to: from + pageSize - 1 };
}
