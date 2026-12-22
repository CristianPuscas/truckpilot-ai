import { z } from "zod";

import { msgToken, type MessageKey, type MessageValues } from "@/i18n/translator";

/**
 * Validation messages are i18n tokens (docs/I18N.md §"Validation messages"):
 * <FieldError> and `t.message()` translate them in the user's language.
 */
type ValidationKey = MessageKey<"errors"> extends infer U ? (U extends `validation.${infer K}` ? K : never) : never;

export function v(key: ValidationKey, values?: MessageValues): string {
  return msgToken("errors", `validation.${key}` as MessageKey<"errors">, values);
}

/** Shared, isomorphic zod building blocks. */

export const uuidSchema = z.uuid({ error: "Invalid id" });

export const emailSchema = z
  .string({ error: v("emailRequired") })
  .trim()
  .min(1, v("emailRequired"))
  .max(254, v("emailTooLong"))
  .pipe(z.email({ error: v("emailInvalid") }))
  .transform((v) => v.toLowerCase());

/** Mirrors the DB check on profiles.phone / drivers.phone. */
export const PHONE_REGEX = /^\+?[0-9 ()\-.]{7,20}$/;

/** Optional phone: "" or whitespace → null. */
export const optionalPhoneSchema = z
  .string()
  .trim()
  .max(20, v("phoneTooLong"))
  .refine((value) => value === "" || PHONE_REGEX.test(value), v("phoneInvalid"))
  .transform((v) => (v === "" ? null : v));

/** Optional free text: "" → null. (The label argument is kept for call sites; the message is generic.) */
export function optionalText(max: number, ...label: [string?]) {
  void label;
  return z
    .string()
    .trim()
    .max(max, v("maxLength", { max }))
    .transform((v) => (v === "" ? null : v));
}

export const fullNameSchema = z
  .string({ error: v("nameRequired") })
  .trim()
  .min(1, v("nameRequired"))
  .max(120, v("maxLength", { max: 120 }));

/** US state / Canadian province code, mirrors DB check `~ '^[A-Z]{2}$'`. */
export const stateCodeSchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .pipe(z.string().regex(/^[A-Z]{2}$/, v("stateCode")));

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
  .string({ error: v("timezoneRequired") })
  .trim()
  .min(1, v("timezoneRequired"))
  .refine(isValidTimeZone, v("timezoneInvalid"));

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
