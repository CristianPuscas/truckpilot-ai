"use client";

import { BarChart3, Table2 } from "lucide-react";
import { useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  XAxis,
  YAxis,
} from "recharts";

import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useFormatter, useT } from "@/i18n/client";
import { cn } from "@/lib/utils";

export type FleetActivityPoint = {
  day: string;
  driving_hours: number;
  on_duty_hours: number;
  loads_picked_up: number;
  loads_delivered: number;
  loads_created: number;
};

// Validated (dataviz validator, light surface): all checks pass.
const COLORS = { delivered: "#2563eb", pickedUp: "#0d9488", driving: "#7c3aed" } as const;

function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: React.ReactNode; title?: string }>;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex h-7 items-center rounded-md border bg-muted/50 p-0.5 text-xs">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={cn(
            "flex h-full items-center gap-1 rounded-[5px] px-2 font-medium transition-colors",
            value === o.value
              ? "bg-card text-foreground shadow-xs ring-1 ring-border"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Legend({ items }: { items: Array<{ label: string; color: string; kind: "bar" | "line" }> }) {
  return (
    <div className="flex items-center gap-3 text-xs text-muted-foreground">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <span
            aria-hidden
            className={i.kind === "bar" ? "size-2.5 rounded-[3px]" : "h-0.5 w-3 rounded-full"}
            style={{ background: i.color }}
          />
          {i.label}
        </span>
      ))}
    </div>
  );
}

/**
 * Fleet activity from `get_fleet_activity(14)` (§4.3). Loads and hours have
 * different units, so they are two aligned panels sharing the day axis and one
 * synced tooltip, never a dual-axis chart. A table view carries every value.
 */
export function FleetActivityChart({ data }: { data: FleetActivityPoint[] }) {
  const [range, setRange] = useState<"7" | "14">("14");
  const [view, setView] = useState<"chart" | "table">("chart");
  const t = useT("dashboard");
  const format = useFormatter();
  const nf = (value: number) => format.decimal(value, 1);

  const loadsConfig = {
    loads_delivered: { label: t("fleetActivity.delivered"), color: COLORS.delivered },
    loads_picked_up: { label: t("fleetActivity.pickedUp"), color: COLORS.pickedUp },
  } satisfies ChartConfig;
  const hoursConfig = {
    driving_hours: { label: t("fleetActivity.drivingHours"), color: COLORS.driving },
  } satisfies ChartConfig;

  const rows = useMemo(
    () =>
      data.slice(range === "7" ? -7 : -14).map((d) => ({
        ...d,
        label: format.calendarDate(d.day, "short"),
        fullLabel: format.calendarDate(d.day, "weekday"),
      })),
    [data, range, format],
  );

  const totals = rows.reduce(
    (acc, r) => ({
      delivered: acc.delivered + r.loads_delivered,
      pickedUp: acc.pickedUp + r.loads_picked_up,
      driving: acc.driving + r.driving_hours,
    }),
    { delivered: 0, pickedUp: 0, driving: 0 },
  );

  const tickInterval = range === "7" ? 0 : 1;
  const labelFor = (_: unknown, payload: ReadonlyArray<{ payload?: { fullLabel?: string } }>) =>
    payload?.[0]?.payload?.fullLabel ?? "";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <dl className="flex gap-6">
          {[
            { label: loadsConfig.loads_delivered.label, value: totals.delivered, color: COLORS.delivered },
            { label: loadsConfig.loads_picked_up.label, value: totals.pickedUp, color: COLORS.pickedUp },
            { label: hoursConfig.driving_hours.label, value: totals.driving, color: COLORS.driving },
          ].map((item) => (
            <div key={item.label} className="min-w-0">
              <dt className="flex items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground">
                <span aria-hidden className="h-0.5 w-3 rounded-full" style={{ background: item.color }} />
                {item.label}
              </dt>
              <dd className="mt-1 text-xl font-semibold tracking-tight tabular-nums">
                {nf(item.value)}
              </dd>
            </div>
          ))}
        </dl>
        <div className="flex items-center gap-2">
          <Segmented
            label={t("fleetActivity.range")}
            value={range}
            onChange={setRange}
            options={[
              { value: "7", label: t("fleetActivity.days", { count: 7 }) },
              { value: "14", label: t("fleetActivity.days", { count: 14 }) },
            ]}
          />
          <Segmented
            label={t("fleetActivity.view")}
            value={view}
            onChange={setView}
            options={[
              {
                value: "chart",
                label: <BarChart3 className="size-3.5" aria-label={t("fleetActivity.chartView")} />,
                title: t("fleetActivity.chartView"),
              },
              {
                value: "table",
                label: <Table2 className="size-3.5" aria-label={t("fleetActivity.tableView")} />,
                title: t("fleetActivity.tableView"),
              },
            ]}
          />
        </div>
      </div>

      {view === "table" ? (
        <div className="max-h-[320px] overflow-auto rounded-md border scrollbar-thin">
          <Table>
            <TableHeader className="sticky top-0 bg-muted">
              <TableRow>
                <TableHead className="h-8 text-xs">{t("fleetActivity.table.day")}</TableHead>
                <TableHead className="h-8 text-right text-xs">{t("fleetActivity.pickedUp")}</TableHead>
                <TableHead className="h-8 text-right text-xs">{t("fleetActivity.delivered")}</TableHead>
                <TableHead className="h-8 text-right text-xs">{t("fleetActivity.table.created")}</TableHead>
                <TableHead className="h-8 text-right text-xs">{t("fleetActivity.table.drivingH")}</TableHead>
                <TableHead className="h-8 text-right text-xs">{t("fleetActivity.table.onDutyH")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {[...rows].reverse().map((r) => (
                <TableRow key={r.day}>
                  <TableCell className="py-1.5 text-xs">{r.fullLabel}</TableCell>
                  <TableCell className="py-1.5 text-right text-xs tabular-nums">{r.loads_picked_up}</TableCell>
                  <TableCell className="py-1.5 text-right text-xs tabular-nums">{r.loads_delivered}</TableCell>
                  <TableCell className="py-1.5 text-right text-xs tabular-nums">{r.loads_created}</TableCell>
                  <TableCell className="py-1.5 text-right text-xs tabular-nums">{nf(r.driving_hours)}</TableCell>
                  <TableCell className="py-1.5 text-right text-xs tabular-nums">{nf(r.on_duty_hours)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-foreground">{t("fleetActivity.loadsPerDay")}</span>
            <Legend
              items={[
                { label: loadsConfig.loads_delivered.label, color: COLORS.delivered, kind: "bar" },
                { label: loadsConfig.loads_picked_up.label, color: COLORS.pickedUp, kind: "bar" },
              ]}
            />
          </div>
          <ChartContainer config={loadsConfig} className="aspect-auto h-[150px] w-full">
            <BarChart data={rows} syncId="fleet-activity" barGap={2} margin={{ top: 6, right: 4, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} strokeWidth={1} />
              <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={6} interval={tickInterval} hide />
              <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={32} tickMargin={4} />
              <ChartTooltip
                cursor={{ fill: "var(--muted)" }}
                content={<ChartTooltipContent indicator="line" labelFormatter={labelFor} />}
              />
              <Bar dataKey="loads_delivered" fill="var(--color-loads_delivered)" radius={[4, 4, 0, 0]} maxBarSize={14} />
              <Bar dataKey="loads_picked_up" fill="var(--color-loads_picked_up)" radius={[4, 4, 0, 0]} maxBarSize={14} />
            </BarChart>
          </ChartContainer>
          <div className="mt-2 flex items-center justify-between">
            <span className="text-xs font-medium text-foreground">{t("fleetActivity.fleetDrivingHours")}</span>
            <Legend items={[{ label: hoursConfig.driving_hours.label, color: COLORS.driving, kind: "line" }]} />
          </div>
          <ChartContainer config={hoursConfig} className="aspect-auto h-[120px] w-full">
            <AreaChart data={rows} syncId="fleet-activity" margin={{ top: 6, right: 4, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="fleet-hours-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--color-driving_hours)" stopOpacity={0.16} />
                  <stop offset="100%" stopColor="var(--color-driving_hours)" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} strokeWidth={1} />
              <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} interval={tickInterval} />
              <YAxis tickLine={false} axisLine={false} width={32} tickMargin={4} />
              <ChartTooltip
                cursor={{ stroke: "var(--border)", strokeWidth: 1 }}
                content={<ChartTooltipContent indicator="line" labelFormatter={labelFor} />}
              />
              <Area
                dataKey="driving_hours"
                type="monotone"
                stroke="var(--color-driving_hours)"
                strokeWidth={2}
                fill="url(#fleet-hours-fill)"
                activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }}
              />
            </AreaChart>
          </ChartContainer>
        </div>
      )}
    </div>
  );
}
