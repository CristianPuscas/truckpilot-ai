"use server";

import { authorizeAction } from "@/lib/auth/session";
import { fail, ok, validationFailure, type ActionResult } from "@/lib/utils/action-result";
import { whatIfSchema, type WhatIfInput } from "@/lib/validation/what-if";
import type { WhatIfResult } from "@/components/hos/types";
import { loadDriverHosInput, timelineDays } from "@/server/queries/hos";
import { localToEpoch, runWhatIf, whatIfBounds } from "@/server/queries/hos-what-if";

/**
 * Cycle calculator "What-if" (read-only). Any staff member may run it: it
 * loads the driver's effective events with the user's JWT (RLS), adds a
 * hypothetical block to a CLONED list and runs the HOS engine. It never
 * writes, never revalidates and returns a result labelled as a projection.
 */
export async function runHosWhatIf(input: WhatIfInput): Promise<ActionResult<WhatIfResult>> {
  const auth = await authorizeAction();
  if (!auth.ok) return auth;
  const parsed = whatIfSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);
  const v = parsed.data;

  const data = await loadDriverHosInput(v.driverId);
  if (!data) return fail("NOT_FOUND", "Driver not found.");

  const start = localToEpoch(v.date, v.startTime, data.driver.timezone);
  if (!Number.isFinite(start)) return fail("VALIDATION", "Invalid date or time.", { date: ["Invalid date"] });
  const bounds = whatIfBounds(data.now);
  if (start < bounds.earliest || start > bounds.latest) {
    return fail("VALIDATION", "Pick a start within the last 7 days or the next 8 days.", {
      date: ["Outside the 7 days back / 8 days ahead range"],
    });
  }

  const result = runWhatIf(
    { events: data.events, now: data.now, timezone: data.driver.timezone, config: data.settings.config },
    { date: v.date, startTime: v.startTime, hours: v.hours, status: v.status },
    (r) => timelineDays(r, data.driver.timezone, data.settings.config.dayStartLocalTime, 8),
  );
  return ok(result);
}
