"use server";

import { revalidatePath } from "next/cache";

import { getT } from "@/i18n/server";
import { authorizeAction } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { fail, ok, validationFailure, type ActionResult } from "@/lib/utils/action-result";
import { dbFailure } from "@/lib/utils/db-errors";
import { companySettingsSchema, type CompanySettingsInput } from "@/lib/validation/settings";

/** Updates the company_settings singleton (admin only; RLS: admin update). */
export async function updateCompanySettings(input: CompanySettingsInput): Promise<ActionResult> {
  const auth = await authorizeAction("settings.manage");
  if (!auth.ok) return auth;
  const t = await getT("settings", auth.staff.locale);
  const parsed = companySettingsSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error, t("errors.correctFields"));
  const v = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("company_settings")
    .update({
      company_name: v.companyName,
      usdot_number: v.usdotNumber,
      mc_number: v.mcNumber,
      home_terminal_timezone: v.homeTerminalTimezone,
      home_terminal_address: v.homeTerminalAddress,
      hos_cycle_rule: v.hosCycleRule,
      hos_day_start_time: v.hosDayStartTime,
      hos_split_sleeper_enabled: v.hosSplitSleeperEnabled,
      hos_restart_34_enabled: v.hosRestart34Enabled,
      hos_adverse_driving_enabled: v.hosAdverseDrivingEnabled,
      hos_short_haul_enabled: v.hosShortHaulEnabled,
      hos_big_day_16h_enabled: v.hosBigDay16hEnabled,
      hos_warn_drive_min: v.hosWarnDriveMin,
      hos_warn_shift_min: v.hosWarnShiftMin,
      hos_warn_break_min: v.hosWarnBreakMin,
      hos_warn_cycle_min: v.hosWarnCycleMin,
      doc_expiry_alert_days: v.docExpiryAlertDays,
      cdl_expiry_alert_days: v.cdlExpiryAlertDays,
      require_independent_correction_review: v.requireIndependentCorrectionReview,
      planning_avg_speed_mph: v.planningAvgSpeedMph,
      ai_enabled: v.aiEnabled,
    })
    .eq("id", 1)
    .select("id");
  if (error) return dbFailure(error);
  // RLS silently filters UPDATEs to zero rows when not permitted.
  if (!data || data.length === 0) return fail("FORBIDDEN", t("errors.companyForbidden"));

  // Company name and HOS settings are used across the app (sidebar, HOS views).
  revalidatePath("/", "layout");
  return ok();
}
