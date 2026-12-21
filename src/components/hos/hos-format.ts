/**
 * Labels and small view helpers shared by the HOS views. Pure (no React state);
 * every number formatted here comes from the HOS engine output.
 */
import type { HosClock, HosRulesetConfig } from "@/domain/hos";
import type { StatusTone } from "@/lib/utils/status-styles";

export const CLOCK_LABELS: Record<HosClock, string> = {
  drive: "Driving (11-hour)",
  shift: "Shift (14-hour window)",
  break: "Time to 30-minute break",
  cycle: "Cycle",
};

export function cycleLabel(rule: HosRulesetConfig["cycle"]): string {
  return rule === "us_60_7" ? "60 h / 7 days" : "70 h / 8 days";
}

export const ORIGIN_STYLES: Record<string, { label: string; tone: StatusTone; description: string }> = {
  manual: { label: "Manual", tone: "violet", description: "Entered by Admin or Safety" },
  eld_import: { label: "ELD import", tone: "sky", description: "Imported from an ELD CSV file" },
  correction: { label: "Correction", tone: "orange", description: "Created by an approved correction" },
};

export const SPECIAL_LABELS: Record<string, string> = {
  personal_conveyance: "Personal conveyance",
  yard_move: "Yard move",
};

export const RESET_LABELS: Record<"10h_reset" | "34h_restart", string> = {
  "10h_reset": "10-hour reset",
  "34h_restart": "34-hour restart",
};

/** Tone for a remaining clock: red at 0 (blocking), amber at/below the configured threshold, else green. */
export function clockTone(remainingMin: number, thresholdMin: number): "red" | "amber" | "green" {
  if (remainingMin <= 0) return "red";
  if (remainingMin <= thresholdMin) return "amber";
  return "green";
}

export const BAR_TONES: Record<"red" | "amber" | "green" | "slate", string> = {
  red: "bg-red-600",
  amber: "bg-amber-500",
  green: "bg-green-600",
  slate: "bg-slate-400",
};

/** Hex colours of the duty rows (ARCHITECTURE_PLAN §6.3 "HOS timeline colors"). */
export const DUTY_HEX = {
  off_duty: "#64748B",
  sleeper_berth: "#4F46E5",
  driving: "#16A34A",
  on_duty_not_driving: "#D97706",
} as const;

export const DUTY_ROW_LABELS = {
  off_duty: { short: "OFF", long: "Off duty" },
  sleeper_berth: { short: "SB", long: "Sleeper berth" },
  driving: { short: "D", long: "Driving" },
  on_duty_not_driving: { short: "ON", long: "On duty (not driving)" },
} as const;
