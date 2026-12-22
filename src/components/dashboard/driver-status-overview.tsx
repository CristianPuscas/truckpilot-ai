"use client";

import Link from "next/link";
import { Cell, Pie, PieChart } from "recharts";

import { withScope } from "@/components/dashboard/scope-href";
import { StatusBadge } from "@/components/shared/status-badge";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { formatDurationClock } from "@/domain/format";
import { useT } from "@/i18n/client";
import { statusLabel } from "@/i18n/status";
import { getStatusStyle, TONE_HEX } from "@/lib/utils/status-styles";

export type ActivityCounts = Record<
  "driving" | "on_duty" | "sleeper" | "on_break" | "off_duty" | "no_data",
  number
>;

// Order keeps green (driving) and amber (on duty) apart for CVD separation.
const ORDER = ["driving", "sleeper", "on_duty", "on_break", "off_duty", "no_data"] as const;

const COLORS = Object.fromEntries(
  ORDER.map((k) => [k, TONE_HEX[getStatusStyle("activity", k).tone]]),
) as Record<(typeof ORDER)[number], string>;

/** Donut of `activity_state` for active drivers (from `v_driver_current_status`). */
export function DriverStatusDonut({
  counts,
  total,
  scope,
}: {
  counts: ActivityCounts;
  total: number;
  /** Effective dashboard scope; links reproduce exactly the counted set. */
  scope: "all" | "mine";
}) {
  const t = useT("dashboard");
  const common = useT("common");
  const config = Object.fromEntries(
    ORDER.map((k) => [k, { label: statusLabel(common, "activity", k), color: COLORS[k] }]),
  ) satisfies ChartConfig;
  const data = ORDER.map((k) => ({ state: k, value: counts[k], fill: `var(--color-${k})` })).filter(
    (d) => d.value > 0,
  );

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row lg:flex-col 2xl:flex-row">
      <div className="relative size-[148px] shrink-0">
        <ChartContainer config={config} className="aspect-square size-[148px]" initialDimension={{ width: 148, height: 148 }}>
          <PieChart>
            <ChartTooltip content={<ChartTooltipContent nameKey="state" hideLabel />} />
            <Pie
              data={data}
              dataKey="value"
              nameKey="state"
              innerRadius={50}
              outerRadius={72}
              paddingAngle={data.length > 1 ? 2 : 0}
              cornerRadius={3}
              stroke="var(--card)"
              strokeWidth={2}
              isAnimationActive={false}
            >
              {data.map((d) => (
                <Cell key={d.state} fill={d.fill} />
              ))}
            </Pie>
          </PieChart>
        </ChartContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl leading-none font-semibold tabular-nums">{total}</span>
          <span className="mt-1 text-[11px] text-muted-foreground">{t("driverStatus.active")}</span>
        </div>
      </div>
      <ul className="grid w-full grid-cols-2 gap-x-4 gap-y-1.5 text-[13px] sm:grid-cols-1 lg:grid-cols-2 2xl:grid-cols-1">
        {ORDER.map((k) => (
          <li key={k} className="flex items-center justify-between gap-2">
            <Link
              href={withScope(`/drivers?activity=${k}&status=active`, scope)}
              className="flex min-w-0 items-center gap-2 text-muted-foreground hover:text-foreground"
            >
              <span aria-hidden className="size-2.5 shrink-0 rounded-[3px]" style={{ background: config[k].color }} />
              <span className="truncate" title={config[k].label}>
                {config[k].label}
              </span>
            </Link>
            <span className="font-medium tabular-nums">{counts[k]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const AVAILABILITY = [
  { key: "available", className: "bg-green-600" },
  { key: "on_load", className: "bg-blue-600" },
  { key: "unavailable", className: "bg-amber-500" },
] as const;

/** Availability split of active drivers (`v_driver_current_status.availability`). */
export function DriverAvailabilityBar({
  counts,
  scope,
}: {
  counts: Record<"available" | "on_load" | "unavailable", number>;
  /** Effective dashboard scope; links reproduce exactly the counted set. */
  scope: "all" | "mine";
}) {
  const t = useT("dashboard");
  const common = useT("common");
  const total = counts.available + counts.on_load + counts.unavailable;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-foreground">{t("driverStatus.availability")}</span>
        <span className="text-muted-foreground tabular-nums">{t("driverStatus.activeCount", { count: total })}</span>
      </div>
      <div className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-muted" aria-hidden>
        {AVAILABILITY.map((a) =>
          counts[a.key] > 0 ? (
            <span
              key={a.key}
              className={`${a.className} first:rounded-l-full last:rounded-r-full`}
              style={{ width: `${(counts[a.key] / Math.max(total, 1)) * 100}%` }}
            />
          ) : null,
        )}
      </div>
      <ul className="grid grid-cols-3 gap-2">
        {AVAILABILITY.map((a) => (
          <li key={a.key}>
            <Link
              href={withScope(`/drivers?availability=${a.key}&status=active`, scope)}
              className="flex min-w-0 flex-col rounded-md border px-2.5 py-1.5 hover:border-primary/40 hover:bg-muted/40"
            >
              <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                <span aria-hidden className={`size-2 shrink-0 rounded-[3px] ${a.className}`} />
                <span className="truncate" title={statusLabel(common, "availability", a.key)}>
                  {statusLabel(common, "availability", a.key)}
                </span>
              </span>
              <span className="text-base font-semibold tabular-nums">{counts[a.key]}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export type DriverStatusTableRow = {
  driverId: string;
  driverCode: string;
  fullName: string;
  activityState: string;
  since: string | null;
  activeLoadNumber: string | null;
  /** HOS engine drive time remaining (current snapshot); null without one. */
  driveRemainingMin?: number | null;
  hosAlertLevel?: "ok" | "warning" | "out_of_hours" | "violation" | null;
};

const DRIVE_TONE: Record<string, string> = {
  ok: "text-foreground",
  warning: "text-amber-600 dark:text-amber-400",
  out_of_hours: "text-orange-600 dark:text-orange-400",
  violation: "text-red-600 dark:text-red-400",
};

export function DriverStatusTable({ rows }: { rows: DriverStatusTableRow[] }) {
  const t = useT("dashboard");
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead>
          <tr className="border-b text-left text-xs text-muted-foreground">
            <th className="py-2 pr-3 font-medium">{t("driversNow.driver")}</th>
            <th className="py-2 pr-3 font-medium">{t("driversNow.status")}</th>
            <th className="py-2 pr-3 font-medium">{t("driversNow.since")}</th>
            <th className="py-2 pr-3 font-medium">{t("driversNow.load")}</th>
            <th className="py-2 text-right font-medium whitespace-nowrap" title={t("driversNow.driveLeftTitle")}>
              {t("driversNow.driveLeft")}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r) => (
            <tr key={r.driverId} className="hover:bg-muted/40">
              <td className="py-2 pr-3">
                <div className="font-medium text-foreground">{r.fullName}</div>
                <div className="font-mono text-[11px] text-muted-foreground">{r.driverCode}</div>
              </td>
              <td className="py-2 pr-3">
                <StatusBadge domain="activity" value={r.activityState} />
              </td>
              <td className="py-2 pr-3 font-mono text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                {r.since ?? "—"}
              </td>
              <td className="py-2 pr-3 font-mono text-xs whitespace-nowrap">
                {r.activeLoadNumber ?? <span className="text-muted-foreground">—</span>}
              </td>
              {r.driveRemainingMin == null ? (
                <td className="py-2 text-right text-xs text-muted-foreground" title={t("driversNow.noSnapshot")}>
                  —
                </td>
              ) : (
                <td
                  className={`py-2 text-right font-mono text-xs tabular-nums ${DRIVE_TONE[r.hosAlertLevel ?? "ok"] ?? ""}`}
                >
                  <Link href={`/hos/${r.driverId}`} className="hover:underline">
                    {formatDurationClock(r.driveRemainingMin)}
                  </Link>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
