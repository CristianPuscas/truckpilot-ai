/**
 * Pure mappers from database rows (structural types, no Supabase imports) to engine
 * inputs. Used by src/server/services/hos.ts.
 */
import { DEFAULT_HOS_CONFIG } from "./constants";
import type { DutyEventInput, DutyStatus, HosCycleRule, HosRulesetConfig, SpecialCategory } from "./types";

/** Subset of a `v_duty_events_effective` row. */
export interface DutyEventRow {
  id: string;
  status: DutyStatus | null;
  started_at: string;
  special_category?: SpecialCategory | null;
  adverse_driving?: boolean | null;
}

/** Subset of a `company_settings` row. */
export interface HosSettingsRow {
  hos_cycle_rule: HosCycleRule;
  hos_day_start_time: string;
  hos_split_sleeper_enabled: boolean;
  hos_restart_34_enabled: boolean;
  hos_adverse_driving_enabled: boolean;
  hos_short_haul_enabled: boolean;
  hos_big_day_16h_enabled: boolean;
  hos_warn_drive_min: number;
  hos_warn_shift_min: number;
  hos_warn_break_min: number;
  hos_warn_cycle_min: number;
}

/** Returns null for rows without a status (voids never reach the effective view, but be safe). */
export function dutyEventFromRow(row: DutyEventRow): DutyEventInput | null {
  if (!row.status) return null;
  return {
    id: row.id,
    status: row.status,
    startedAt: Date.parse(row.started_at),
    specialCategory: row.special_category ?? "none",
    adverseDriving: row.adverse_driving === true,
  };
}

export function dutyEventsFromRows(rows: readonly DutyEventRow[]): DutyEventInput[] {
  return rows.map(dutyEventFromRow).filter((e): e is DutyEventInput => e !== null);
}

export function hosConfigFromSettings(row: HosSettingsRow | null | undefined): HosRulesetConfig {
  if (!row) return { ...DEFAULT_HOS_CONFIG, warnThresholdsMin: { ...DEFAULT_HOS_CONFIG.warnThresholdsMin } };
  return {
    cycle: row.hos_cycle_rule,
    // Postgres `time` comes back as 'HH:mm:ss'.
    dayStartLocalTime: (row.hos_day_start_time ?? "00:00").slice(0, 5),
    splitSleeperEnabled: row.hos_split_sleeper_enabled,
    restart34Enabled: row.hos_restart_34_enabled,
    adverseDrivingEnabled: row.hos_adverse_driving_enabled,
    shortHaulEnabled: row.hos_short_haul_enabled,
    bigDay16hEnabled: row.hos_big_day_16h_enabled,
    warnThresholdsMin: {
      drive: row.hos_warn_drive_min,
      shift: row.hos_warn_shift_min,
      break: row.hos_warn_break_min,
      cycle: row.hos_warn_cycle_min,
    },
  };
}
