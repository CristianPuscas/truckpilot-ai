import { z } from "zod";

import { uuidSchema } from "./common";

/**
 * Cycle calculator "What-if" (ARCHITECTURE_PLAN §7 PHASE 3): add N hours of
 * on-duty time (or driving) starting at a local date/time in the driver's
 * timezone, then re-run the engine on a cloned event list. Read-only.
 */
export const WHAT_IF_STATUSES = ["on_duty_not_driving", "driving"] as const;

export const whatIfSchema = z.object({
  driverId: uuidSchema,
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Pick a date" }),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, { error: "Use HH:MM (24-hour)" }),
  hours: z.coerce
    .number({ error: "Enter hours" })
    .min(0.25, { error: "At least 0.25 h (15 minutes)" })
    .max(24, { error: "At most 24 hours" })
    .refine((h) => Number.isInteger(h * 4), { error: "Use quarter hours (e.g. 8.25, 8.5)" }),
  status: z.enum(WHAT_IF_STATUSES),
});

export type WhatIfInput = z.input<typeof whatIfSchema>;
export type WhatIfValues = z.output<typeof whatIfSchema>;
