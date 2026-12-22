import { AlertTriangle, CheckCircle2, CircleHelp, Gauge, XCircle } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { formatDuration, formatInTz, timeZoneAbbreviation } from "@/domain/format";
import { FEASIBILITY_ASSUMPTIONS, type FeasibilityStatus, type ResetMilestone } from "@/domain/loads/feasibility";
import { cn } from "@/lib/utils";

import type { LoadFeasibility } from "./types";

const TONE: Record<FeasibilityStatus, { className: string; icon: typeof CheckCircle2 }> = {
  sufficient: { className: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300", icon: CheckCircle2 },
  needs_reset: { className: "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300", icon: AlertTriangle },
  insufficient: { className: "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300", icon: XCircle },
  unknown: { className: "border-border bg-muted/40 text-muted-foreground", icon: CircleHelp },
};

const RESET_LABEL: Record<ResetMilestone["kind"], string> = {
  "10h_reset": "10-hour reset",
  "34h_restart": "34-hour restart",
  cycle_day_start: "cycle hours regained at the day start",
};

function at(ms: number, tz: string): string {
  return `${formatInTz(ms, tz, "short")} ${timeZoneAbbreviation(ms, tz)}`;
}

/**
 * HOS feasibility of a load for a driver. Always labelled "Estimate": it is a
 * planning aid computed from the HOS engine's numbers and never blocks.
 */
export function FeasibilityPanel({
  feasibility,
  miles,
  compact = false,
  className,
}: {
  feasibility: LoadFeasibility;
  miles: number | null;
  compact?: boolean;
  className?: string;
}) {
  const r = feasibility.result;
  const tz = feasibility.timeZone;
  const tone = TONE[r.status];
  const Icon = tone.icon;

  return (
    <div
      className={cn("rounded-lg border p-3 text-sm", tone.className, className)}
      data-testid="load-feasibility"
      data-status={r.status}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Icon className="size-4 shrink-0" aria-hidden />
        <span className="font-semibold">HOS feasibility: {r.label}</span>
        <Badge variant="outline" className="border-current/30 bg-background/60 text-[11px] font-medium text-current">
          Estimate
        </Badge>
        <span className="ml-auto text-xs opacity-80">{feasibility.driverName}</span>
      </div>

      <div className="mt-2 space-y-1 text-[13px] leading-snug">
        {r.reason === "no_miles" ? (
          <p>Add the loaded miles to estimate driving time against this driver&apos;s hours.</p>
        ) : null}
        {r.reason === "no_hos_data" ? (
          <p>
            No duty-status data for this driver yet, so the HOS engine has nothing to compare
            {r.estimatedDriveMin !== null ? ` with the estimated ${formatDuration(r.estimatedDriveMin)} of driving` : ""}.
          </p>
        ) : null}
        {r.estimatedDriveMin !== null && r.reason === null ? (
          <>
            <p>
              <Gauge className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />
              Estimated driving <strong>{formatDuration(r.estimatedDriveMin)}</strong>
              {miles !== null ? ` (${miles.toLocaleString("en-US")} mi ÷ ${r.avgSpeedMph} mph)` : ""}
              {r.shiftsNeeded && r.shiftsNeeded > 1 ? ` · about ${r.shiftsNeeded} driving shifts` : ""}.
            </p>
            <p>
              {/* Same figures and wording as the /hos "Drivable now" card. */}
              Drivable now <strong>{formatDuration(r.availableBeforeBreakNowMin ?? 0)}</strong>
              {(r.availableNowMin ?? 0) > (r.availableBeforeBreakNowMin ?? 0)
                ? ` (${formatDuration(r.availableNowMin ?? 0)} in total with a 30-minute break)`
                : ""}{" "}
              · cycle left {formatDuration(r.cycleRemainingNowMin ?? 0)}.
            </p>
            {!compact ? (
              <p>
                At pickup, if off duty until then: shift {formatDuration(r.shiftAvailableAtPickupMin ?? 0)} · cycle{" "}
                {formatDuration(r.cycleAvailableAtPickupMin ?? 0)}.
              </p>
            ) : null}
            {r.status === "needs_reset" ? (
              <p className="font-medium">
                {r.reset
                  ? `Needs the ${RESET_LABEL[r.reset.kind]} before pickup — complete ${at(r.reset.at, tz)} if the driver rests.`
                  : "Needs rest before pickup."}
              </p>
            ) : null}
            {r.status === "insufficient" ? (
              <p className="font-medium">
                {r.reset
                  ? `Not enough hours by the scheduled pickup (${r.limitedBy === "cycle" ? "cycle" : "shift"}). Feasible after the ${RESET_LABEL[r.reset.kind]} at ${at(r.reset.at, tz)}.`
                  : `Not enough ${r.limitedBy === "cycle" ? "cycle" : "shift"} hours, and no reset before the trip makes it fit${
                      r.estimatedDriveMin > 0 ? " (a restart en route would be needed)" : ""
                    }.`}
              </p>
            ) : null}
            {r.breakNeeded ? <p>A 30-minute break will be needed en route.</p> : null}
          </>
        ) : null}
      </div>

      <p className="mt-2 text-[11px] opacity-80">
        Planning estimate from the HOS engine ({(feasibility.hosHeadline ?? "no current status").replace(/\.$/, "")}; as of {at(Date.parse(feasibility.asOf), tz)}).
        It never blocks an assignment and is not a legal compliance determination.
      </p>
      {!compact ? (
        <details className="mt-1 text-[11px] opacity-80">
          <summary className="cursor-pointer select-none">Assumptions</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {FEASIBILITY_ASSUMPTIONS.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
