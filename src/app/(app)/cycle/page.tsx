import { CalendarRange, Clock, TriangleAlert, Users } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { ClockBar } from "@/components/hos/clock-bar";
import { DriverPicker } from "@/components/hos/driver-picker";
import { HosDisclaimer, TimezoneNote } from "@/components/hos/hos-disclaimer";
import { cycleLabel } from "@/components/hos/hos-format";
import { RecapLegend, RecapTable } from "@/components/hos/recap-table";
import { RestartTracker } from "@/components/hos/restart-tracker";
import { HosSection } from "@/components/hos/section-card";
import { WhatIf } from "@/components/hos/what-if";
import { rolesForRoute } from "@/components/layout/nav-config";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { calendarDateInTimeZone } from "@/domain/compliance/expiry";
import { formatCalendarDate, formatDuration, formatInTz, timeZoneAbbreviation } from "@/domain/format";
import { requireRole } from "@/lib/auth/session";
import { getDriverHos, listHosDriverOptions } from "@/server/queries/hos";
import { WHAT_IF_FUTURE_DAYS, WHAT_IF_PAST_DAYS } from "@/server/queries/hos-what-if";

export const metadata: Metadata = { title: "Cycle Calculator" };

const DAY = 86_400_000;

export default async function CyclePage({ searchParams }: PageProps<"/cycle">) {
  const staff = await requireRole(rolesForRoute("/cycle"));
  const sp = await searchParams;
  const requested = typeof sp.driver === "string" ? sp.driver : null;
  const [options, data] = await Promise.all([
    listHosDriverOptions(),
    requested ? getDriverHos(requested) : Promise.resolve(null),
  ]);
  const isDispatcher = staff.role === "dispatcher";

  const header = (
    <PageHeader
      eyebrow="Compliance"
      title="Cycle Calculator"
      description="Daily recap of on-duty hours, cycle hours used and available, projected availability for the coming days and the 34-hour restart. Every figure comes from the HOS engine run on the driver's effective duty events."
      actions={<DriverPicker drivers={options} value={data?.driver.id ?? null} groupMine={isDispatcher} />}
    />
  );

  if (!data) {
    return (
      <>
        {header}
        <EmptyState
          variant="card"
          icon={requested ? TriangleAlert : Users}
          title={requested ? "Driver not found" : "Choose a driver"}
          description={
            requested
              ? "That driver does not exist or is not visible to you. Pick another driver above."
              : options.length
                ? "Pick a driver above to see their daily recap, cycle hours and projected availability."
                : "There are no active drivers yet. Drivers appear here once they are added."
          }
          action={
            options.length && !requested ? (
              <div className="flex flex-wrap justify-center gap-2">
                {(isDispatcher ? options.filter((o) => o.mine) : options).slice(0, 6).map((o) => (
                  <Button key={o.id} asChild variant="outline" size="sm">
                    <Link href={`/cycle?driver=${o.id}`}>{o.fullName}</Link>
                  </Button>
                ))}
              </div>
            ) : undefined
          }
        />
        <HosDisclaimer className="mt-4" />
      </>
    );
  }

  const { driver, result, config, now } = data;
  const tz = driver.timezone;
  const { cycle } = result;
  const tomorrow = cycle.projection[0] ?? null;
  const unverified = result.warnings.some((w) => w.code === "CYCLE_UNVERIFIED");
  const today = calendarDateInTimeZone(new Date(now), tz);

  return (
    <>
      {header}
      <div className="flex flex-col gap-4" data-testid="cycle-detail" data-as-of={result.asOf}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <Link href={`/hos/${driver.id}`} className="font-semibold hover:underline">
              {driver.fullName}
            </Link>
            <span className="font-mono text-xs text-muted-foreground">{driver.driverCode}</span>
            <span className="text-xs text-muted-foreground">
              {cycleLabel(cycle.rule)} · carrier day starts {config.dayStartLocalTime}
            </span>
            <TimezoneNote timeZone={tz} abbreviation={timeZoneAbbreviation(now, tz)} source="driver home-terminal timezone" />
          </div>
          <Button asChild variant="outline" size="sm">
            <Link href={`/hos/${driver.id}`}>
              <Clock aria-hidden />
              HOS detail
            </Link>
          </Button>
        </div>

        <HosDisclaimer />

        {unverified ? (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
            Cycle hours are unverified: less than 8 days of history and no 34-hour restart on record.
          </div>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="flex flex-col gap-2 rounded-lg border bg-card p-4 shadow-xs" data-testid="cycle-used">
            <span className="text-[13px] font-medium text-muted-foreground">Used in the {cycleLabel(cycle.rule)} window</span>
            <span className="text-[26px] leading-none font-semibold tabular-nums" data-minutes={cycle.usedMin}>
              {formatDuration(cycle.usedMin)}
            </span>
            <span className="text-xs text-muted-foreground">of {formatDuration(cycle.limitMin)}</span>
          </div>
          <div className="flex flex-col gap-2 rounded-lg border bg-card p-4 shadow-xs" data-testid="cycle-available">
            <span className="text-[13px] font-medium text-muted-foreground">Available now</span>
            <ClockBar
              size="md"
              remainingMin={cycle.remainingMin}
              limitMin={cycle.limitMin}
              thresholdMin={config.warnThresholdsMin.cycle}
              label="Cycle available now"
            />
            <span className="text-xs text-muted-foreground tabular-nums">
              {result.untilMin.cycleExhausted === 0
                ? "Cycle hours used up"
                : result.timestamps.cycleExhaustedAt
                  ? `Exhausted ${formatInTz(result.timestamps.cycleExhaustedAt, tz, "short")} if on duty continuously`
                  : null}
            </span>
          </div>
          <div className="flex flex-col gap-2 rounded-lg border border-dashed border-sky-300 bg-sky-50/40 p-4 shadow-xs" data-testid="cycle-tomorrow">
            <span className="text-[13px] font-medium text-muted-foreground">
              Available tomorrow{tomorrow ? ` (${formatCalendarDate(tomorrow.date, "weekday")})` : ""}
            </span>
            <span className="text-[26px] leading-none font-semibold tabular-nums">
              {tomorrow ? formatDuration(tomorrow.availableAtDayStartMin) : "—"}
            </span>
            <span className="text-xs text-muted-foreground">
              Projected at the day start, assuming no further on-duty time
              {tomorrow && tomorrow.hoursRegainedAtDayStartMin > 0
                ? ` (+${formatDuration(tomorrow.hoursRegainedAtDayStartMin)} regained)`
                : ""}
            </span>
          </div>
          <div className="flex flex-col gap-2 rounded-lg border bg-card p-4 shadow-xs" data-testid="cycle-reset">
            <span className="text-[13px] font-medium text-muted-foreground">34-hour restart</span>
            <span className="text-lg leading-tight font-semibold tabular-nums">
              {result.restart34.restart34At
                ? result.restart34.restart34RemainingMin === 0 && result.restart34.resting
                  ? "Reached"
                  : formatInTz(result.restart34.restart34At, tz, "short")
                : config.restart34Enabled
                  ? "—"
                  : "Disabled"}
            </span>
            <span className="text-xs text-muted-foreground">
              {result.restart34.resting ? "if the current rest continues" : "if the driver rests from now"}
            </span>
          </div>
        </div>

        <div className="flex flex-col gap-4">
          <HosSection
            title="Daily recap"
            description={`On-duty time per carrier day (${cycle.windowDays}-day window), then projected availability for the next ${cycle.projection.length} days.`}
            actions={<RecapLegend />}
            testId="recap-section"
          >
            <RecapTable cycle={cycle} timeZone={tz} />
          </HosSection>
          <div className="grid gap-4 lg:grid-cols-2">
            <HosSection title="Restart tracker" description="Rest in progress toward the 10-hour reset and 34-hour restart." bodyClassName="p-4">
              <RestartTracker restart={result.restart34} timeZone={tz} />
            </HosSection>
            <HosSection
              title="Hours available, next days"
              description="Cycle hours at each day start if the driver stays off duty (projection)."
              bodyClassName="p-4"
              testId="outlook-section"
            >
              <ul className="flex flex-col gap-2">
                {cycle.projection.map((p, i) => (
                  <li key={p.date} className="grid grid-cols-[6.5rem_1fr_4.5rem] items-center gap-2 text-xs">
                    <span className="font-medium">
                      {i === 0 ? "Tomorrow" : formatCalendarDate(p.date, "weekday")}
                    </span>
                    <span className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
                      <span
                        className="block h-full rounded-full bg-[repeating-linear-gradient(135deg,var(--color-sky-500)_0,var(--color-sky-500)_4px,var(--color-sky-400)_4px,var(--color-sky-400)_8px)]"
                        style={{ width: `${Math.min(100, (p.availableAtDayStartMin / cycle.limitMin) * 100)}%` }}
                      />
                    </span>
                    <span className="text-right tabular-nums">{formatDuration(p.availableAtDayStartMin)}</span>
                  </li>
                ))}
              </ul>
            </HosSection>
          </div>
        </div>

        <HosSection
          title="What-if"
          description="Add hypothetical on-duty or driving time and see how it changes the cycle and the coming days. Runs the engine on a copy of the log; nothing is saved."
          bodyClassName="p-4"
          testId="what-if-section"
          actions={<CalendarRange className="size-4 text-muted-foreground" aria-hidden />}
        >
          <WhatIf
            key={driver.id}
            driverId={driver.id}
            timeZone={tz}
            defaultDate={calendarDateInTimeZone(new Date(now + DAY), tz)}
            minDate={calendarDateInTimeZone(new Date(now - (WHAT_IF_PAST_DAYS - 1) * DAY), tz)}
            maxDate={calendarDateInTimeZone(new Date(now + (WHAT_IF_FUTURE_DAYS - 1) * DAY), tz)}
          />
          <p className="mt-2 text-xs text-muted-foreground">Today is {formatCalendarDate(today, "weekday")} in {tz}.</p>
        </HosSection>
      </div>
    </>
  );
}
