import { ArrowLeft, CalendarRange, FileClock, FilePlus2, TriangleAlert, UserRound } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AssumptionsDrawer } from "@/components/hos/assumptions-drawer";
import { CorrectionList } from "@/components/hos/correction-list";
import { CorrectionRequestDialog } from "@/components/hos/correction-request-dialog";
import type { HosDriverRef } from "@/components/hos/correction-types";
import { DutyEventDialog } from "@/components/hos/duty-event-dialog";
import { EldImportDialog } from "@/components/hos/eld-import";
import { EventCorrectionMenu } from "@/components/hos/event-correction-menu";
import { DutyEventsList } from "@/components/hos/duty-events-list";
import { DutyTimeline } from "@/components/hos/duty-timeline";
import { ExplainPanel } from "@/components/hos/explain-panel";
import { HosClocks } from "@/components/hos/hos-clocks";
import { HosDisclaimer, TimezoneNote } from "@/components/hos/hos-disclaimer";
import { cycleLabel } from "@/components/hos/hos-format";
import { HosViolationsList } from "@/components/hos/hos-violations-list";
import { HosSection } from "@/components/hos/section-card";
import { toTimelineEvents, toTimelineViolations } from "@/components/hos/to-timeline";
import { rolesForRoute } from "@/components/layout/nav-config";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { formatInTz, timeZoneAbbreviation } from "@/domain/format";
import { can } from "@/lib/auth/permissions";
import { requireRole } from "@/lib/auth/session";
import { getCorrectionQueue } from "@/server/queries/corrections";
import { getDriverHos } from "@/server/queries/hos";
import { hosInputWindowDays, hosInputWindowStart } from "@/server/services/hos-window";

export const metadata: Metadata = { title: "Hours of Service" };

export default async function DriverHosPage({ params, searchParams }: PageProps<"/hos/[driverId]">) {
  const staff = await requireRole(rolesForRoute("/hos"));
  const [{ driverId }, sp] = await Promise.all([params, searchParams]);
  const data = await getDriverHos(driverId);
  if (!data) notFound();
  const corrections = await getCorrectionQueue({ driverId: data.driver.id });

  const { driver, result, config, events, days, now } = data;
  const tz = driver.timezone;
  const canWriteEvents = can(staff.role, "duty_events.write");
  const canRequestCorrection = can(staff.role, "corrections.request");
  const driverRef: HosDriverRef = {
    id: driver.id,
    fullName: driver.fullName,
    driverCode: driver.driverCode,
    timezone: tz,
  };
  const pendingCorrections = corrections.corrections.filter((c) => c.status === "pending").length;
  const windowStart = new Date(hosInputWindowStart(now, config)).toISOString();
  const day = typeof sp.day === "string" ? sp.day : undefined;
  const blockingDq = result.dataQuality.filter((d) => d.severity !== "info");
  const cycleUnverified = result.warnings.some((w) => w.code === "CYCLE_UNVERIFIED");
  const noData = result.currentStatus === null;

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href="/hos" className="inline-flex items-center gap-1 hover:text-foreground">
            <ArrowLeft className="size-3" aria-hidden />
            Hours of Service
          </Link>
        }
        title={driver.fullName}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs">{driver.driverCode}</span>
            {result.currentStatus ? (
              <StatusBadge domain="duty" value={result.currentStatus} />
            ) : (
              <StatusBadge domain="activity" value="no_data" />
            )}
            {!noData ? <StatusBadge domain="hosAlert" value={result.alertLevel} /> : null}
            <TimezoneNote
              timeZone={tz}
              abbreviation={timeZoneAbbreviation(now, tz)}
              source={driver.timezoneFallback ? "home terminal (driver has no valid timezone)" : "driver home-terminal timezone"}
            />
          </span>
        }
      />

      <div className="-mt-3 mb-4 flex flex-wrap items-center gap-2" data-testid="hos-detail-actions">
        {canWriteEvents ? (
          <>
            <DutyEventDialog driver={driverRef} />
            <EldImportDialog />
          </>
        ) : null}
        <AssumptionsDrawer
          assumptions={result.assumptions}
          notApplied={result.notApplied}
          dataQuality={result.dataQuality}
          warnings={result.warnings}
          config={config}
          rulesetVersion={result.rulesetVersion}
          inputHash={result.inputHash}
          timeZone={tz}
        />
        <Button asChild variant="outline" size="sm">
          <Link href={`/cycle?driver=${driver.id}`}>
            <CalendarRange aria-hidden />
            Cycle calculator
          </Link>
        </Button>
        <Button asChild variant="ghost" size="sm">
          <Link href={`/drivers/${driver.id}`}>
            <UserRound aria-hidden />
            Driver profile
          </Link>
        </Button>
      </div>

      <div className="flex flex-col gap-4" data-testid="hos-detail" data-as-of={result.asOf} data-input-hash={result.inputHash}>
        <HosDisclaimer />

        {noData || blockingDq.length > 0 || cycleUnverified ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
            data-testid="data-quality-banner"
          >
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
            <div>
              {noData ? <p className="font-medium">{result.explain.headline}</p> : null}
              {cycleUnverified ? (
                <p>
                  Cycle hours are unverified: less than 8 days of history and no 34-hour restart on record.
                </p>
              ) : null}
              {blockingDq
                .filter((d) => d.code !== "insufficient_history")
                .map((d, i) => (
                  <p key={`${d.code}-${i}`}>
                    <span className="font-mono text-xs">{d.code}</span> — {d.message}
                  </p>
                ))}
            </div>
          </div>
        ) : null}

        <HosClocks result={result} config={config} timeZone={tz} />

        <div className="grid gap-4 xl:grid-cols-3">
          <HosSection
            className="self-start xl:col-span-2"
            title="Duty status log"
            description={`Last ${days.length} carrier days (start ${config.dayStartLocalTime}, ${cycleLabel(config.cycle)} cycle). Calculated ${formatInTz(result.asOf, tz, "short")}.`}
            bodyClassName="p-4"
            testId="timeline-section"
          >
            {events.length ? (
              <DutyTimeline
                events={toTimelineEvents(events)}
                days={days}
                now={now}
                timeZone={tz}
                initialDate={day}
                violations={toTimelineViolations(result.violations)}
              />
            ) : (
              <EmptyState
                icon={FileClock}
                title="No duty-status events on record"
                description="This driver has no effective duty events on record. Events come from manual entry by Admin/Safety, ELD CSV imports and approved corrections."
              />
            )}
          </HosSection>
          <ExplainPanel explain={result.explain} className="self-start" />
        </div>

        <div className="grid gap-4 xl:grid-cols-2">
          <HosSection
            title="Violations (engine, last 8 days)"
            description="Detected from the effective log; review and dispositions happen in Safety."
            testId="violations-section"
          >
            <HosViolationsList violations={result.violations} timeZone={tz} />
          </HosSection>
          <HosSection
            title={`Corrections${pendingCorrections ? ` (${pendingCorrections} pending)` : ""}`}
            description="Original events are never edited: an approved correction adds a superseding event."
            testId="corrections-section"
            bodyClassName="p-4"
            actions={
              canRequestCorrection ? (
                <CorrectionRequestDialog
                  driver={driverRef}
                  mode="insert"
                  trigger={
                    <Button variant="outline" size="sm">
                      <FilePlus2 aria-hidden />
                      Request missing event
                    </Button>
                  }
                />
              ) : null
            }
          >
            <CorrectionList
              queue={corrections}
              showDriver={false}
              emptyTitle="No corrections for this driver"
              emptyDescription="Correction requests (edit, insert or void) and their review status appear here."
            />
          </HosSection>
        </div>

        <HosSection
          title="Duty events"
          description={`Effective events used by the engine (now − ${hosInputWindowDays(config)} days plus the last event before), newest first. Times in ${tz}.`}
          testId="events-section"
        >
          <DutyEventsList
            events={events}
            timeZone={tz}
            windowStart={windowStart}
            renderActions={
              canRequestCorrection ? (e) => <EventCorrectionMenu driver={driverRef} event={e} /> : undefined
            }
            emptyState={
              <EmptyState
                icon={FileClock}
                title="No duty events"
                description="Nothing has been recorded for this driver yet."
              />
            }
          />
        </HosSection>
      </div>
    </>
  );
}
