"use client";

import { BookOpenCheck } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import type { DataQualityIssue, HosAssumption, HosRulesetConfig, HosWarning } from "@/domain/hos";
import { cn } from "@/lib/utils";

import { cycleLabel } from "./hos-format";

const NOT_APPLIED_TEXT: Record<string, string> = {
  short_haul_150_air_mile:
    "Short-haul 150 air-mile exception (49 CFR 395.1(e)(1)) is enabled in company settings but NOT implemented: clocks use the standard rules.",
  big_day_16h:
    "16-hour short-haul \"big day\" (49 CFR 395.1(o)) is enabled in company settings but NOT implemented: clocks use the standard 14-hour window.",
};

const DQ_TONE = {
  error: "border-red-200 bg-red-50 text-red-800",
  warning: "border-amber-200 bg-amber-50 text-amber-900",
  info: "border-slate-200 bg-slate-50 text-slate-700",
} as const;

type AssumptionsDrawerProps = {
  assumptions: readonly HosAssumption[];
  notApplied: string[];
  dataQuality: DataQualityIssue[];
  warnings: HosWarning[];
  config: HosRulesetConfig;
  rulesetVersion: string;
  inputHash: string;
  timeZone: string;
};

/** Everything the engine assumed for this result: configuration, assumptions, data quality. */
export function AssumptionsDrawer({
  assumptions,
  notApplied,
  dataQuality,
  warnings,
  config,
  rulesetVersion,
  inputHash,
  timeZone,
}: AssumptionsDrawerProps) {
  const reviewItems = warnings.filter((w) => w.kind !== "threshold");
  const flagged = dataQuality.filter((d) => d.severity !== "info").length + notApplied.length;
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="outline" size="sm" data-testid="assumptions-trigger">
          <BookOpenCheck aria-hidden />
          Assumptions
          {flagged > 0 ? (
            <span className="ml-0.5 rounded bg-amber-100 px-1.5 text-xs text-amber-800 tabular-nums">{flagged}</span>
          ) : null}
        </Button>
      </SheetTrigger>
      <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>Assumptions and configuration</SheetTitle>
          <SheetDescription>
            What the HOS engine assumed for this result. Items marked &ldquo;verify&rdquo; need independent validation
            before any compliance claim.
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-5 px-4 pb-6 text-sm">
          <section>
            <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Configuration</h3>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted-foreground">Cycle</dt>
              <dd>{cycleLabel(config.cycle)}</dd>
              <dt className="text-muted-foreground">Carrier day starts</dt>
              <dd className="tabular-nums">{config.dayStartLocalTime} ({timeZone})</dd>
              <dt className="text-muted-foreground">Split sleeper</dt>
              <dd>{config.splitSleeperEnabled ? "Enabled" : "Disabled"}</dd>
              <dt className="text-muted-foreground">34-hour restart</dt>
              <dd>{config.restart34Enabled ? "Enabled" : "Disabled"}</dd>
              <dt className="text-muted-foreground">Adverse driving</dt>
              <dd>{config.adverseDrivingEnabled ? "Enabled (manual flag, Safety review)" : "Disabled"}</dd>
              <dt className="text-muted-foreground">Warning thresholds</dt>
              <dd className="tabular-nums">
                drive {config.warnThresholdsMin.drive}m · shift {config.warnThresholdsMin.shift}m · break{" "}
                {config.warnThresholdsMin.break}m · cycle {config.warnThresholdsMin.cycle}m
              </dd>
              <dt className="text-muted-foreground">Ruleset</dt>
              <dd className="font-mono text-xs">{rulesetVersion}</dd>
              <dt className="text-muted-foreground">Input hash</dt>
              <dd className="font-mono text-xs break-all">{inputHash}</dd>
            </dl>
          </section>

          {notApplied.length > 0 ? (
            <section>
              <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Not applied</h3>
              <ul className="flex flex-col gap-2">
                {notApplied.map((code) => (
                  <li key={code} className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
                    {NOT_APPLIED_TEXT[code] ?? code}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section>
            <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Data quality ({dataQuality.length})
            </h3>
            {dataQuality.length === 0 ? (
              <p className="text-muted-foreground">No data-quality issues in the events used.</p>
            ) : (
              <ul className="flex flex-col gap-2" data-testid="data-quality-list">
                {dataQuality.map((d, i) => (
                  <li key={`${d.code}-${i}`} className={cn("rounded-md border px-3 py-2", DQ_TONE[d.severity])}>
                    <span className="font-mono text-xs">{d.code}</span> — {d.message}
                    {d.eventIds.length ? (
                      <span className="block text-xs opacity-75">{d.eventIds.length} event(s)</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {reviewItems.length > 0 ? (
            <section>
              <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Review items</h3>
              <ul className="flex flex-col gap-1.5">
                {reviewItems.map((w, i) => (
                  <li key={`${w.code}-${i}`}>
                    <span className="font-mono text-xs text-muted-foreground">{w.code}</span> — {w.message}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section>
            <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Engine assumptions ({assumptions.length})
            </h3>
            <ul className="flex flex-col divide-y rounded-md border">
              {assumptions.map((a) => (
                <li key={a.code} className="px-3 py-2">
                  <div className="mb-0.5 flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-xs">{a.code}</span>
                    <span className="rounded bg-muted px-1.5 text-[11px] text-muted-foreground">{a.category.replace(/_/g, " ")}</span>
                    {a.requiresVerification ? (
                      <span className="rounded bg-amber-100 px-1.5 text-[11px] font-medium text-amber-800">verify</span>
                    ) : null}
                  </div>
                  <p className="text-muted-foreground">{a.text}</p>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </SheetContent>
    </Sheet>
  );
}
