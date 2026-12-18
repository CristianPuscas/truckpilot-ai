import "server-only";

import { cache } from "react";

import { requireStaff } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { CompanySettingsInput, HosCycleRule } from "@/lib/validation/settings";

/** Company-wide configuration (singleton `company_settings`, id = 1). */
export type CompanySettings = {
  companyName: string;
  usdotNumber: string | null;
  mcNumber: string | null;
  homeTerminalTimezone: string;
  homeTerminalAddress: string | null;
  hosCycleRule: HosCycleRule;
  hosDayStartTime: string; // "HH:MM"
  hosSplitSleeperEnabled: boolean;
  hosRestart34Enabled: boolean;
  hosAdverseDrivingEnabled: boolean;
  hosShortHaulEnabled: boolean;
  hosBigDay16hEnabled: boolean;
  hosWarnDriveMin: number;
  hosWarnShiftMin: number;
  hosWarnBreakMin: number;
  hosWarnCycleMin: number;
  docExpiryAlertDays: number;
  cdlExpiryAlertDays: number;
  requireIndependentCorrectionReview: boolean;
  planningAvgSpeedMph: number;
  aiEnabled: boolean;
  updatedAt: string | null;
};

type CompanySettingsRow = Record<string, unknown>;

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : v == null ? fallback : String(v);
}
function nullableStr(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}
function num(v: unknown, fallback: number): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}
function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === "boolean" ? v : fallback;
}

export function mapCompanySettingsRow(row: CompanySettingsRow): CompanySettings {
  return {
    companyName: str(row.company_name, "Unconfigured Company"),
    usdotNumber: nullableStr(row.usdot_number),
    mcNumber: nullableStr(row.mc_number),
    homeTerminalTimezone: str(row.home_terminal_timezone, "America/Chicago"),
    homeTerminalAddress: nullableStr(row.home_terminal_address),
    hosCycleRule: row.hos_cycle_rule === "us_60_7" ? "us_60_7" : "us_70_8",
    hosDayStartTime: str(row.hos_day_start_time, "00:00").slice(0, 5),
    hosSplitSleeperEnabled: bool(row.hos_split_sleeper_enabled, true),
    hosRestart34Enabled: bool(row.hos_restart_34_enabled, true),
    hosAdverseDrivingEnabled: bool(row.hos_adverse_driving_enabled, false),
    hosShortHaulEnabled: bool(row.hos_short_haul_enabled, false),
    hosBigDay16hEnabled: bool(row.hos_big_day_16h_enabled, false),
    hosWarnDriveMin: num(row.hos_warn_drive_min, 60),
    hosWarnShiftMin: num(row.hos_warn_shift_min, 60),
    hosWarnBreakMin: num(row.hos_warn_break_min, 30),
    hosWarnCycleMin: num(row.hos_warn_cycle_min, 120),
    docExpiryAlertDays: num(row.doc_expiry_alert_days, 30),
    cdlExpiryAlertDays: num(row.cdl_expiry_alert_days, 60),
    requireIndependentCorrectionReview: bool(row.require_independent_correction_review, true),
    planningAvgSpeedMph: num(row.planning_avg_speed_mph, 50),
    aiEnabled: bool(row.ai_enabled, true),
    updatedAt: nullableStr(row.updated_at),
  };
}

/** Form defaults (strings for optional text, numbers for thresholds). */
export function toCompanySettingsFormValues(s: CompanySettings): CompanySettingsInput {
  return {
    companyName: s.companyName,
    usdotNumber: s.usdotNumber ?? "",
    mcNumber: s.mcNumber ?? "",
    homeTerminalTimezone: s.homeTerminalTimezone,
    homeTerminalAddress: s.homeTerminalAddress ?? "",
    hosCycleRule: s.hosCycleRule,
    hosDayStartTime: s.hosDayStartTime,
    hosSplitSleeperEnabled: s.hosSplitSleeperEnabled,
    hosRestart34Enabled: s.hosRestart34Enabled,
    hosAdverseDrivingEnabled: s.hosAdverseDrivingEnabled,
    hosShortHaulEnabled: s.hosShortHaulEnabled,
    hosBigDay16hEnabled: s.hosBigDay16hEnabled,
    hosWarnDriveMin: s.hosWarnDriveMin,
    hosWarnShiftMin: s.hosWarnShiftMin,
    hosWarnBreakMin: s.hosWarnBreakMin,
    hosWarnCycleMin: s.hosWarnCycleMin,
    docExpiryAlertDays: s.docExpiryAlertDays,
    cdlExpiryAlertDays: s.cdlExpiryAlertDays,
    requireIndependentCorrectionReview: s.requireIndependentCorrectionReview,
    planningAvgSpeedMph: s.planningAvgSpeedMph,
    aiEnabled: s.aiEnabled,
  };
}

/**
 * Company settings for any active staff member (RLS: staff can read).
 * Cached per request. Returns null if the singleton row is missing.
 */
export const getCompanySettings = cache(async (): Promise<CompanySettings | null> => {
  await requireStaff();
  const supabase = await createClient();
  const { data, error } = await supabase.from("company_settings").select("*").eq("id", 1).maybeSingle();
  if (error) throw new Error(`Failed to load company settings (${error.code ?? "unknown"})`);
  return data ? mapCompanySettingsRow(data as CompanySettingsRow) : null;
});
