import { formatDuration, formatInTz } from "@/domain/format";
import { US_PROPERTY_LIMITS, type Restart34Tracker } from "@/domain/hos";
import { cn } from "@/lib/utils";

function Progress({ label, doneMin, totalMin, tone, testId }: { label: string; doneMin: number; totalMin: number; tone: string; testId: string }) {
  const pct = Math.max(0, Math.min(100, (doneMin / totalMin) * 100));
  return (
    <div className="flex flex-col gap-1" data-testid={testId}>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground tabular-nums">
          {formatDuration(Math.min(doneMin, totalMin))} / {formatDuration(totalMin)}
        </span>
      </div>
      <div
        className="h-2.5 w-full overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={totalMin}
        aria-valuenow={Math.min(doneMin, totalMin)}
      >
        <div className={cn("h-full rounded-full", tone)} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** 34-hour restart (and 10-hour reset) tracker for the rest in progress (`result.restart34`). */
export function RestartTracker({ restart, timeZone }: { restart: Restart34Tracker; timeZone: string }) {
  const resetMin = US_PROPERTY_LIMITS.resetMin;
  const restartMin = US_PROPERTY_LIMITS.restartMin;
  return (
    <div className="flex flex-col gap-3" data-testid="restart-tracker" data-resting={restart.resting}>
      {!restart.enabled ? (
        <p className="text-sm text-muted-foreground">The 34-hour restart is disabled in company settings.</p>
      ) : null}
      <p className="text-sm">
        {restart.resting && restart.restStartedAt ? (
          <>
            Resting since <span className="font-medium tabular-nums">{formatInTz(restart.restStartedAt, timeZone, "short")}</span>{" "}
            ({formatDuration(restart.restElapsedMin)} off duty / sleeper so far).
          </>
        ) : (
          <>Not resting now: a rest starts when the driver goes off duty or into the sleeper berth.</>
        )}
      </p>
      <Progress
        label="10-hour reset"
        doneMin={restart.resting ? restart.restElapsedMin : 0}
        totalMin={resetMin}
        tone={restart.tenHourRemainingMin === 0 && restart.resting ? "bg-green-600" : "bg-indigo-500"}
        testId="reset-10h-progress"
      />
      {restart.enabled ? (
        <Progress
          label="34-hour restart"
          doneMin={restart.resting ? restart.restElapsedMin : 0}
          totalMin={restartMin}
          tone={restart.restart34RemainingMin === 0 && restart.resting ? "bg-green-600" : "bg-indigo-500"}
          testId="restart-34h-progress"
        />
      ) : null}
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted-foreground">10-hour reset</dt>
        <dd className="tabular-nums">
          {restart.tenHourResetAt
            ? `${restart.tenHourRemainingMin === 0 ? "reached" : "at"} ${formatInTz(restart.tenHourResetAt, timeZone, "short")}${restart.resting ? "" : " (if resting from now)"}`
            : "—"}
        </dd>
        {restart.enabled ? (
          <>
            <dt className="text-muted-foreground">34-hour restart</dt>
            <dd className="tabular-nums">
              {restart.restart34At
                ? `${restart.restart34RemainingMin === 0 ? "reached" : "at"} ${formatInTz(restart.restart34At, timeZone, "short")}${restart.resting ? "" : " (if resting from now)"}`
                : "—"}
            </dd>
            <dt className="text-muted-foreground">Last completed restart</dt>
            <dd className="tabular-nums">
              {restart.lastCompletedAt ? formatInTz(restart.lastCompletedAt, timeZone, "short") : "none in the loaded history"}
            </dd>
          </>
        ) : null}
      </dl>
    </div>
  );
}
