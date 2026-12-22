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
export function DashboardStats({
  stats,
  scope,
}: {
  stats: DashboardStatsView;
  scope: "all" | "mine";
}) {
  const s = (href: string) => withScope(href, scope);
  const inactive = stats.total_drivers - stats.active_drivers;
  const onDutySplit =
    stats.drivers_driving !== undefined && stats.drivers_on_duty_not_driving !== undefined
      ? `${stats.drivers_driving} driving · ${stats.drivers_on_duty_not_driving} not driving`
      : "Driving or on duty";

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      <StatCard
        label="Total drivers"
        value={stats.total_drivers}
        icon={Users}
        tone="slate"
        hint={inactive > 0 ? `${inactive} on leave or inactive` : "Excludes terminated"}
        href={s("/drivers")}
      />
      <StatCard
        label="Active drivers"
        value={stats.active_drivers}
        icon={UserCheck}
        tone="blue"
        hint="Employment status active"
        href={s("/drivers?status=active")}
      />
      <StatCard
        label="Available"
        value={stats.available_drivers}
        icon={CheckCircle2}
        tone="green"
        hint="Active, not driving, no load"
        href={s("/drivers?availability=available")}
      />
      <StatCard
        label="On duty"
        value={stats.drivers_on_duty}
        icon={Activity}
        tone="amber"
        hint={onDutySplit}
        href={s("/drivers?activity=driving,on_duty&status=active")}
      />
      <StatCard
        label="Sleeper berth"
        value={stats.drivers_sleeper}
        icon={BedDouble}
        tone="indigo"
        hint="Latest status: sleeper"
        href={s("/drivers?activity=sleeper&status=active")}
      />
      <StatCard
        label="On break"
        value={stats.drivers_on_break}
        icon={Coffee}
        tone="sky"
        hint="Off duty mid-shift, < 10 h"
        href={s("/drivers?activity=on_break&status=active")}
      />
      <StatCard
        label="HOS warnings"
        value={stats.hos_engine_active ? stats.hos_warnings : null}
        icon={Timer}
        tone={stats.hos_engine_active && (stats.hos_warnings ?? 0) > 0 ? "orange" : "slate"}
        hint={stats.hos_engine_active ? "Warning, out of hours or violation" : "No HOS data yet"}
        info={
          stats.hos_engine_active
            ? "Active drivers whose current HOS engine snapshot (≤ 30 min old) is at warning, out of hours or violation. An operational aid, not a legal compliance determination."
            : "No driver has duty-status events in the last 9 days, so no HOS snapshot exists yet. Nothing is estimated."
        }
        href={stats.hos_engine_active ? s("/hos?alert=warning") : undefined}
      />
      <StatCard
        label="Active loads"
        value={stats.active_loads}
        icon={Truck}
        tone="violet"
        hint="Assigned through in transit"
        href={s("/loads?status=assigned,dispatched,picked_up,in_transit")}
      />
      <StatCard
        label="Pending deliveries"
        value={stats.pending_deliveries}
        icon={Gauge}
        tone={stats.overdue_deliveries ? "red" : "sky"}
        hint={
          stats.overdue_deliveries
            ? `${stats.overdue_deliveries} past delivery time`
            : "Picked up or in transit"
        }
        href={s("/loads?status=picked_up,in_transit")}
      />
      <StatCard
        label="Completed loads"
        value={stats.completed_loads_30d}
        icon={PackageCheck}
        tone="green"
        hint="Delivered in the last 30 days"
        href={s(`/loads?status=delivered&delivered_from=${stats.completed_since}`)}
      />
    </div>
  );
}
