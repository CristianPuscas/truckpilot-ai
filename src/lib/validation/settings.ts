import { z } from "zod";

import { optionalText, timeZoneSchema } from "./common";

export const HOS_CYCLE_RULES = ["us_60_7", "us_70_8"] as const;
export type HosCycleRule = (typeof HOS_CYCLE_RULES)[number];

export const HOS_CYCLE_LABELS: Record<HosCycleRule, string> = {
  us_60_7: "60 hours / 7 days",
  us_70_8: "70 hours / 8 days",
};

function intInRange(label: string, min: number, max: number) {
  return z
    .number({ error: `${label} is required` })
    .int(`${label} must be a whole number`)
    .min(min, `${label} must be at least ${min}`)
    .max(max, `${label} must be at most ${max}`);
}

/** Company settings form (singleton `company_settings`, plan §2.2). */
export const companySettingsSchema = z.object({
  companyName: z
    .string({ error: "Company name is required" })
    .trim()
    .min(1, "Company name is required")
    .max(160, "Company name must be at most 160 characters"),
  usdotNumber: z
    .string()
    .trim()
    .refine((v) => v === "" || /^[0-9]{1,8}$/.test(v), "USDOT number is 1–8 digits")
    .transform((v) => (v === "" ? null : v)),
  mcNumber: z
    .string()
    .trim()
    .max(20, "MC number must be at most 20 characters")
    .refine((v) => v === "" || /^(MC-?)?[0-9]{1,8}$/i.test(v), "MC number is up to 8 digits, optionally prefixed MC-")
    .transform((v) => (v === "" ? null : v.toUpperCase())),
  homeTerminalTimezone: timeZoneSchema,
  homeTerminalAddress: optionalText(300, "Address"),
  hosCycleRule: z.enum(HOS_CYCLE_RULES, { error: "Choose a cycle" }),
  hosDayStartTime: z
    .string()
    .regex(/^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$/, "Use HH:MM (24-hour)")
    .transform((v) => v.slice(0, 5)),
  hosSplitSleeperEnabled: z.boolean(),
  hosRestart34Enabled: z.boolean(),
  hosAdverseDrivingEnabled: z.boolean(),
  hosShortHaulEnabled: z.boolean(),
  hosBigDay16hEnabled: z.boolean(),
  hosWarnDriveMin: intInRange("Driving warning", 0, 660),
  hosWarnShiftMin: intInRange("Shift warning", 0, 840),
  hosWarnBreakMin: intInRange("Break warning", 0, 480),
  hosWarnCycleMin: intInRange("Cycle warning", 0, 4200),
  docExpiryAlertDays: intInRange("Document expiry alert", 1, 365),
  cdlExpiryAlertDays: intInRange("CDL expiry alert", 1, 365),
  requireIndependentCorrectionReview: z.boolean(),
  planningAvgSpeedMph: z
    .number({ error: "Planning speed is required" })
    .min(20, "Planning speed must be at least 20 mph")
    .max(70, "Planning speed must be at most 70 mph")
    .refine((v) => Math.abs(Math.round(v * 10) - v * 10) < 1e-9, "Use at most one decimal place"),
  aiEnabled: z.boolean(),
});

export type CompanySettingsInput = z.input<typeof companySettingsSchema>;
export type CompanySettingsValues = z.output<typeof companySettingsSchema>;
