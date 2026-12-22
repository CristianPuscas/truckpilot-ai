import {
  Activity,
  BedDouble,
  CheckCircle2,
  Coffee,
  Gauge,
  PackageCheck,
  Timer,
  Truck,
  UserCheck,
  Users,
} from "lucide-react";

import { withScope } from "@/components/dashboard/scope-href";
import { StatCard } from "@/components/shared/stat-card";
import { getFormatter, getT } from "@/i18n/server";

export type DashboardStatsView = {
  total_drivers: number;
  active_drivers: number;
  available_drivers: number;
  drivers_on_duty: number;
  drivers_driving?: number;
  drivers_on_duty_not_driving?: number;
  drivers_sleeper: number;
  drivers_on_break: number;
  hos_warnings: number | null;
  hos_engine_active: boolean;
  active_loads: number;
  pending_deliveries: number;
  overdue_deliveries?: number;
  completed_loads_30d: number;
  /** First local day of the completed-loads window (`YYYY-MM-DD`); the link filters from it. */
  completed_since: string;
};

/**
 * The ten headline numbers (SPEC §5), all straight from `get_dashboard_stats`.
 * Each card drills into the filtered list it summarises.
 */
export async function DashboardStats({
  stats,
  scope,
}: {
  stats: DashboardStatsView;
  scope: "all" | "mine";
}) {
  const [t, format] = await Promise.all([getT("dashboard"), getFormatter()]);
  const s = (href: string) => withScope(href, scope);
  const inactive = stats.total_drivers - stats.active_drivers;
  const onDutySplit =
    stats.drivers_driving !== undefined && stats.drivers_on_duty_not_driving !== undefined
      ? t("stats.onDutySplit", { driving: stats.drivers_driving, notDriving: stats.drivers_on_duty_not_driving })
      : t("stats.onDutyHint");
  const n = format.intlLocale;

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      <StatCard
        label={t("stats.totalDrivers")}
        value={stats.total_drivers}
        intlLocale={n}
        icon={Users}
        tone="slate"
        hint={inactive > 0 ? t("stats.inactiveHint", { count: inactive }) : t("stats.excludesTerminated")}
        href={s("/drivers")}
      />
      <StatCard
        label={t("stats.activeDrivers")}
        value={stats.active_drivers}
        intlLocale={n}
        icon={UserCheck}
        tone="blue"
        hint={t("stats.activeHint")}
        href={s("/drivers?status=active")}
      />
      <StatCard
        label={t("stats.available")}
        value={stats.available_drivers}
        intlLocale={n}
        icon={CheckCircle2}
        tone="green"
        hint={t("stats.availableHint")}
        href={s("/drivers?availability=available")}
      />
      <StatCard
        label={t("stats.onDuty")}
        value={stats.drivers_on_duty}
        intlLocale={n}
        icon={Activity}
        tone="amber"
        hint={onDutySplit}
        href={s("/drivers?activity=driving,on_duty&status=active")}
      />
      <StatCard
        label={t("stats.sleeper")}
        value={stats.drivers_sleeper}
        intlLocale={n}
        icon={BedDouble}
        tone="indigo"
        hint={t("stats.sleeperHint")}
        href={s("/drivers?activity=sleeper&status=active")}
      />
      <StatCard
        label={t("stats.onBreak")}
        value={stats.drivers_on_break}
        intlLocale={n}
        icon={Coffee}
        tone="sky"
        hint={t("stats.onBreakHint")}
        href={s("/drivers?activity=on_break&status=active")}
      />
      <StatCard
        label={t("stats.hosWarnings")}
        value={stats.hos_engine_active ? stats.hos_warnings : null}
        intlLocale={n}
        icon={Timer}
        tone={stats.hos_engine_active && (stats.hos_warnings ?? 0) > 0 ? "orange" : "slate"}
        hint={stats.hos_engine_active ? t("stats.hosWarningsHint") : t("stats.noHosData")}
        info={stats.hos_engine_active ? t("stats.hosWarningsInfo") : t("stats.noHosDataInfo")}
        href={stats.hos_engine_active ? s("/hos?alert=warning") : undefined}
      />
      <StatCard
        label={t("stats.activeLoads")}
        value={stats.active_loads}
        intlLocale={n}
        icon={Truck}
        tone="violet"
        hint={t("stats.activeLoadsHint")}
        href={s("/loads?status=assigned,dispatched,picked_up,in_transit")}
      />
      <StatCard
        label={t("stats.pendingDeliveries")}
        value={stats.pending_deliveries}
        intlLocale={n}
        icon={Gauge}
        tone={stats.overdue_deliveries ? "red" : "sky"}
        hint={
          stats.overdue_deliveries
            ? t("stats.overdueHint", { count: stats.overdue_deliveries })
            : t("stats.pendingHint")
        }
        href={s("/loads?status=picked_up,in_transit")}
      />
      <StatCard
        label={t("stats.completedLoads")}
        value={stats.completed_loads_30d}
        intlLocale={n}
        icon={PackageCheck}
        tone="green"
        hint={t("stats.completedHint")}
        href={s(`/loads?status=delivered&delivered_from=${stats.completed_since}`)}
      />
    </div>
  );
}
