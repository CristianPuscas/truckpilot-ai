import type { ReportDefinition } from "@/domain/reports/catalog";
import type { ReportTable } from "@/domain/reports/table";
import type { ReportRange } from "@/lib/validation/reports";

/** Isomorphic report view model (server query → page, chart client component, export route). */

export type ChartUnit = "hours" | "miles" | "usd" | "count" | "percent";

export type ChartSeries = { key: string; label: string; color: string };

export type ReportChartSpec = {
  title: string;
  description: string;
  /** `horizontal`: one bar per category down the page (long names); `vertical`: columns. */
  orientation: "horizontal" | "vertical";
  stacked: boolean;
  /** Each datum has `label` (category) plus one number per series key. */
  data: Array<Record<string, string | number | null>>;
  series: ChartSeries[];
  unit: ChartUnit;
  reference?: { value: number; label: string };
};

export type ReportKpi = {
  label: string;
  value: string;
  hint?: string;
  /** Raw value for tests (data-value). */
  raw?: number | null;
  tone?: "default" | "warning";
};

export type ReportData = {
  definition: ReportDefinition;
  range: ReportRange;
  timeZone: string;
  generatedAt: string;
  kpis: ReportKpi[];
  chart: ReportChartSpec | null;
  tables: ReportTable[];
  notes: string[];
};

/**
 * Categorical chart colors in fixed order. Validated with the dataviz palette
 * validator on the light surface (lightness band, chroma, CVD ΔE ≥ 20 adjacent,
 * contrast ≥ 3:1): blue, teal, violet, amber.
 */
export const CHART_COLORS = ["#2563eb", "#0d9488", "#7c3aed", "#d97706"] as const;
