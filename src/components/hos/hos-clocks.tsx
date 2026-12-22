import type { ReactNode } from "react";

import { StatusBadge } from "@/components/shared/status-badge";
import { formatDuration, formatInTz } from "@/domain/format";
import { US_PROPERTY_LIMITS, type HosResult, type HosRulesetConfig } from "@/domain/hos";
import { cn } from "@/lib/utils";

import { ClockBar } from "./clock-bar";
import { CLOCK_LABELS, cycleLabel, RESET_LABELS } from "./hos-format";

type HosClocksProps = {
  result: HosResult;
  config: HosRulesetConfig;
  timeZone: string;
  /** `compact` = four bars and the headline numbers (driver HOS tab). */
  variant?: "full" | "compact";
  className?: string;
};

function Card({ title, children, testId, className }: { title: string; children: ReactNode; testId: string; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-2 rounded-lg border bg-card p-4 shadow-xs", className)} data-testid={testId}>
      <span className="text-[13px] font-medium text-muted-foreground">{title}</span>
      {children}
    </div>
  );
}

function At({ iso, tz, prefix }: { iso: string | null; tz: string; prefix: string }) {
  if (!iso) return null;
  return (
    <span className="text-xs text-muted-foreground tabular-nums">
      {prefix} {formatInTz(iso, tz, "short")}
    </span>
  );
}

/** HOS clocks from one engine result. Every value is a field of `result`. */
export function HosClocks({ result, config, timeZone, variant = "full", className }: HosClocksProps) {
  const { clocks, timestamps, shift, cycle } = result;
  const t = config.warnThresholdsMin;
  const breakLimit = US_PROPERTY_LIMITS.breakAfterDrivingMin;

  // Primary figure = what the driver can drive now before any required stop (the same
  // number as the Explain headline: clocks.availableBeforeBreakMin). When the 30-minute
  // break is what limits it, the total available after taking that break is secondary.
  const breakLimited = result.canDrive && clocks.availableDrivingNowMin > clocks.availableBeforeBreakMin;
  const available = (
    <Card title="Drivable now" testId="clock-available" className={cn(!result.canDrive && "border-red-200 bg-red-50/40")}>
      <span
        className={cn(
          "text-[26px] leading-none font-semibold tracking-tight tabular-nums",
          result.canDrive ? "text-foreground" : "text-red-700",
        )}
        data-minutes={clocks.availableBeforeBreakMin}
      >
        {formatDuration(clocks.availableBeforeBreakMin)}
      </span>
      <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        {result.canDrive ? (
          <>
            Can drive now{result.limitingFactor ? ` · limited by ${CLOCK_LABELS[result.limitingFactor].toLowerCase()}` : ""}
          </>
        ) : (
          <>
            <span className="font-medium text-red-700">Cannot drive</span>
            {result.blockers.length ? ` · ${result.blockers.map((b) => CLOCK_LABELS[b].toLowerCase()).join(", ")}` : ""}
          </>
        )}
      </span>
      {result.canDrive ? (
        <span className="text-xs text-muted-foreground tabular-nums" data-testid="clock-available-total" data-minutes={clocks.availableDrivingNowMin}>
          {breakLimited
            ? `${formatDuration(clocks.availableDrivingNowMin)} in total with a 30-minute break`
            : "No break needed within this time"}
        </span>
      ) : (
        <At iso={timestamps.earliestDriveAt} tz={timeZone} prefix="Earliest driving:" />
      )}
    </Card>
  );

  const drive = (
    <Card title={`Drive remaining (of ${formatDuration(shift.driveLimitMin)})`} testId="clock-drive">
      <ClockBar size="md" remainingMin={clocks.driveRemainingMin} limitMin={shift.driveLimitMin} thresholdMin={t.drive} label="Drive remaining" />
      <span className="text-xs text-muted-foreground tabular-nums">
        {formatDuration(shift.drivenMin)} driven this shift{shift.adverseDrivingApplied ? " · adverse +2 h applied" : ""}
      </span>
    </Card>
  );

  const shiftCard = (
    <Card title={`Shift remaining (of ${formatDuration(shift.windowLimitMin)})`} testId="clock-shift">
      <ClockBar size="md" remainingMin={clocks.shiftRemainingMin} limitMin={shift.windowLimitMin} thresholdMin={t.shift} label="Shift remaining" />
      <At iso={timestamps.shiftEndsAt} tz={timeZone} prefix="Shift expires" />
      {!timestamps.shiftEndsAt ? <span className="text-xs text-muted-foreground">No shift in progress</span> : null}
    </Card>
  );

  const breakCard = (
    <Card title="Time until 30-minute break" testId="clock-break">
      <ClockBar size="md" remainingMin={clocks.breakRemainingMin} limitMin={breakLimit} thresholdMin={t.break} label="Driving time until break" />
      <At iso={timestamps.breakRequiredAt} tz={timeZone} prefix="Break due at (if driving from now)" />
    </Card>
  );

  const cycleCard = (
    <Card title={`Cycle remaining (${cycleLabel(cycle.rule)})`} testId="clock-cycle">
      <ClockBar size="md" remainingMin={clocks.cycleRemainingMin} limitMin={cycle.limitMin} thresholdMin={t.cycle} label="Cycle remaining" />
      <span className="text-xs text-muted-foreground tabular-nums">
        {formatDuration(cycle.usedMin)} used of {formatDuration(cycle.limitMin)}
      </span>
      {result.untilMin.cycleExhausted === 0 ? (
        <span className="text-xs font-medium text-red-700">Cycle hours used up</span>
      ) : (
        <At iso={timestamps.cycleExhaustedAt} tz={timeZone} prefix="Cycle expires (if on duty continuously)" />
      )}
    </Card>
  );

  if (variant === "compact") {
    return (
      <div className={cn("grid gap-3 sm:grid-cols-2 xl:grid-cols-5", className)}>
        {available}
        {drive}
        {shiftCard}
        {breakCard}
        {cycleCard}
      </div>
    );
  }

  const split = shift.splitSleeper;
  return (
    <div className={cn("grid gap-3 sm:grid-cols-2 xl:grid-cols-4", className)}>
      {available}
      {drive}
      {shiftCard}
      {breakCard}
      {cycleCard}
      <Card title="Current status" testId="clock-status">
        <span className="flex flex-wrap items-center gap-2">
          {result.currentStatus ? (
            <StatusBadge domain="duty" value={result.currentStatus} />
          ) : (
            <StatusBadge domain="activity" value="no_data" />
          )}
          <StatusBadge domain="hosAlert" value={result.alertLevel} />
        </span>
        <At iso={result.currentStatusSince} tz={timeZone} prefix="Since" />
        <At iso={timestamps.shiftStartedAt} tz={timeZone} prefix="Shift started" />
      </Card>
      <Card title="Next reset" testId="clock-reset">
        {result.nextReset ? (
          <>
            <span className="text-lg font-semibold tabular-nums">{formatInTz(result.nextReset.at, timeZone, "short")}</span>
            <span className="text-xs text-muted-foreground">
              {RESET_LABELS[result.nextReset.kind]} if the driver rests (OFF/SB){" "}
              {result.restart34.resting ? "from the current rest" : "from now"}
            </span>
          </>
        ) : (
          <span className="text-sm text-muted-foreground">
            {result.currentStatus ? "10-hour reset and 34-hour restart already reached" : "No duty data"}
          </span>
        )}
        <At iso={timestamps.tenHourResetAt} tz={timeZone} prefix="10-hour reset:" />
        <At iso={timestamps.restart34At} tz={timeZone} prefix="34-hour restart:" />
      </Card>
      <Card title="Split sleeper" testId="clock-split">
        <span className="text-sm font-medium">
          {!config.splitSleeperEnabled
            ? "Disabled in company settings"
            : split.state === "paired"
              ? "Pair in use"
              : split.state === "first_qualified"
                ? "First period qualified (pending)"
                : "No qualifying period"}
        </span>
        {shift.excludedMin > 0 ? (
          <span className="text-xs text-muted-foreground tabular-nums">
            {formatDuration(shift.excludedMin)} excluded from the 14-hour window
          </span>
        ) : null}
        {split.pendingRequirement ? (
          <span className="text-xs text-muted-foreground tabular-nums">
            Completes with {formatDuration(split.pendingRequirement.sleeperMin)} sleeper berth
            {split.pendingRequirement.anyRestMin !== null
              ? ` or ${formatDuration(split.pendingRequirement.anyRestMin)} off duty / sleeper`
              : ""}
          </span>
        ) : null}
      </Card>
    </div>
  );
}
