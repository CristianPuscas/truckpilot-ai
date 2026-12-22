import { z } from "zod";

import { optionalText, timeZoneSchema, v } from "./common";

export const HOS_CYCLE_RULES = ["us_60_7", "us_70_8"] as const;
export type HosCycleRule = (typeof HOS_CYCLE_RULES)[number];

/** English labels (UI: settings `company.hos.cycles.<rule>`). */
export const HOS_CYCLE_LABELS: Record<HosCycleRule, string> = {
  us_60_7: "60 hours / 7 days",
  us_70_8: "70 hours / 8 days",
};

function intInRange(_label: string, min: number, max: number) {
  return z
    .number({ error: v("numberRequired") })
    .int(v("wholeNumber"))
    .min(min, v("min", { min }))
    .max(max, v("max", { max }));
}

/** Company settings form (singleton `company_settings`, plan §2.2). */
export const companySettingsSchema = z.object({
  companyName: z
    .string({ error: v("companyNameRequired") })
    .trim()
    .min(1, v("companyNameRequired"))
    .max(160, v("maxLength", { max: 160 })),
  usdotNumber: z
    .string()
    .trim()
    .refine((value) => value === "" || /^[0-9]{1,8}$/.test(value), v("usdot"))
    .transform((value) => (value === "" ? null : value)),
  mcNumber: z
    .string()
    .trim()
    .max(20, v("maxLength", { max: 20 }))
    .refine((value) => value === "" || /^(MC-?)?[0-9]{1,8}$/i.test(value), v("mc"))
    .transform((value) => (value === "" ? null : value.toUpperCase())),
  homeTerminalTimezone: timeZoneSchema,
  homeTerminalAddress: optionalText(300, "Address"),
  hosCycleRule: z.enum(HOS_CYCLE_RULES, { error: v("cycleRequired") }),
  hosDayStartTime: z
    .string()
    .regex(/^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$/, v("time24"))
    .transform((value) => value.slice(0, 5)),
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
    .number({ error: v("numberRequired") })
    .min(20, v("speedMin", { min: 20 }))
    .max(70, v("speedMax", { max: 70 }))
    .refine((value) => Math.abs(Math.round(value * 10) - value * 10) < 1e-9, v("oneDecimal")),
  aiEnabled: z.boolean(),
});

export type CompanySettingsInput = z.input<typeof companySettingsSchema>;
export type CompanySettingsValues = z.output<typeof companySettingsSchema>;
