"use client";

import { Bar, BarChart, CartesianGrid, ReferenceLine, XAxis, YAxis } from "recharts";

import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";

import { formatChartValue } from "./format";
import type { ReportChartSpec } from "./types";

const ROW_HEIGHT = 30;

/**
 * Bar chart of one report (Recharts through the shadcn ChartContainer).
 * Accessibility: the figure carries a text label and a caption, Recharts'
 * keyboard accessibility layer is on, the tooltip names each series with its
 * value and unit, a legend names the series when there are two or more, and
 * the table under the chart lists every value (identity is never color alone).
 * One value axis only; series of different units never share a chart.
 */
export function ReportChart({ spec }: { spec: ReportChartSpec }) {
  const config: ChartConfig = Object.fromEntries(spec.series.map((s) => [s.key, { label: s.label, color: s.color }]));
  const horizontal = spec.orientation === "horizontal";
  const height = horizontal ? Math.max(160, spec.data.length * ROW_HEIGHT + 64) : 280;
  const multi = spec.series.length > 1;
  const longest = spec.data.reduce((m, d) => Math.max(m, String(d.label ?? "").length), 0);
  const categoryWidth = Math.min(220, Math.max(80, longest * 6.5));

  if (spec.data.length === 0) {
    return (
      <p className="py-10 text-center text-sm text-muted-foreground" data-testid="report-chart-empty">
        Nothing to chart for this range.
      </p>
    );
  }

  const tickFormatter = (v: number) => formatChartValue(v, spec.unit, true);
  const reference = spec.reference
    ? {
        stroke: "var(--foreground)",
        strokeDasharray: "4 3",
        ifOverflow: "extendDomain" as const,
        label: {
          value: spec.reference.label,
          position: "insideTopRight" as const,
          fontSize: 11,
          fill: "var(--muted-foreground)",
        },
      }
    : null;

  return (
    <figure
      className="flex flex-col gap-2"
      data-testid="report-chart"
      aria-label={`${spec.title}. ${spec.description} The table below lists every value.`}
    >
      <ChartContainer config={config} className="aspect-auto w-full" style={{ height }}>
        <BarChart
          data={spec.data}
          layout={horizontal ? "vertical" : "horizontal"}
          margin={{ top: 8, right: 16, left: 4, bottom: 4 }}
          barGap={2}
          accessibilityLayer
        >
          <CartesianGrid horizontal={!horizontal} vertical={horizontal} />
          {horizontal ? (
            <>
              <XAxis type="number" tickLine={false} axisLine={false} tickFormatter={tickFormatter} allowDecimals={spec.unit !== "count"} />
              <YAxis type="category" dataKey="label" tickLine={false} axisLine={false} interval={0} width={categoryWidth} tick={{ fontSize: 12 }} />
            </>
          ) : (
            <>
              <XAxis type="category" dataKey="label" tickLine={false} axisLine={false} interval={0} tickMargin={6} />
              <YAxis type="number" tickLine={false} axisLine={false} width={56} tickFormatter={tickFormatter} allowDecimals={spec.unit !== "count"} />
            </>
          )}
          <ChartTooltip
            cursor={{ fill: "var(--muted)" }}
            content={
              <ChartTooltipContent
                indicator="dot"
                formatter={(value, name, item) => (
                  <div className="flex w-full items-center justify-between gap-3">
                    <span className="flex items-center gap-1.5 text-muted-foreground">
                      <span aria-hidden className="size-2.5 rounded-[3px]" style={{ background: item.color }} />
                      {config[String(name)]?.label ?? String(name)}
                    </span>
                    <span className="font-mono font-medium text-foreground tabular-nums">
                      {formatChartValue(Number(value), spec.unit)}
                    </span>
                  </div>
                )}
              />
            }
          />
          {multi ? <ChartLegend verticalAlign="top" content={<ChartLegendContent />} /> : null}
          {spec.series.map((s, i) => {
            const end = !spec.stacked || i === spec.series.length - 1;
            return (
              <Bar
                key={s.key}
                dataKey={s.key}
                name={s.key}
                fill={`var(--color-${s.key})`}
                stackId={spec.stacked ? "stack" : undefined}
                stroke="var(--card)"
                strokeWidth={spec.stacked ? 1 : 0}
                radius={end ? (horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]) : 0}
                maxBarSize={horizontal ? 18 : 48}
              />
            );
          })}
          {reference ? (
            horizontal ? (
              <ReferenceLine x={spec.reference!.value} {...reference} />
            ) : (
              <ReferenceLine y={spec.reference!.value} {...reference} />
            )
          ) : null}
        </BarChart>
      </ChartContainer>
      <figcaption className="text-xs text-muted-foreground">{spec.description}</figcaption>
    </figure>
  );
}
