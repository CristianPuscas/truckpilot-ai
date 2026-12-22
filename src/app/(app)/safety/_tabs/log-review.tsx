import { CalendarCheck, FileClock } from "lucide-react";
import Link from "next/link";

import { DutyEventsList } from "@/components/hos/duty-events-list";
import { DutyTimeline } from "@/components/hos/duty-timeline";
import { HosDisclaimer } from "@/components/hos/hos-disclaimer";
import { HosViolationsList } from "@/components/hos/hos-violations-list";
import { HosSection } from "@/components/hos/section-card";
import { toTimelineEvents, toTimelineViolations } from "@/components/hos/to-timeline";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatInTz } from "@/domain/format";
import { getLogReview, LOG_REVIEW_DUE_DAYS, listLogReviewsDue } from "@/server/queries/safety";
import { listHosDriverOptions } from "@/server/queries/hos";

import { MarkLogReviewedForm } from "@/components/safety/log-review-form";
import { formatDay, OutcomeBadge, selectClass } from "@/components/safety/ui";

export async function LogReviewTab({
  driverId,
  from,
  to,
  timeZone,
}: {
  driverId: string | null;
  from: string | null;
  to: string | null;
  timeZone: string;
}) {
  const [due, drivers, review] = await Promise.all([
    listLogReviewsDue(),
    listHosDriverOptions(),
    driverId ? getLogReview(driverId, from, to) : Promise.resolve(null),
  ]);

  return (
    <section className="flex flex-col gap-4" data-testid="safety-log-review">
      <HosSection
        title={`Log reviews due (${due.length})`}
        description={`Active drivers with duty events in the last ${LOG_REVIEW_DUE_DAYS} days and no completed log review whose period ends within those ${LOG_REVIEW_DUE_DAYS} days.`}
        testId="log-reviews-due"
      >
        {due.length === 0 ? (
          <EmptyState icon={CalendarCheck} title="No log reviews due" description="Every recently active driver has a current log review." />
        ) : (
          <Table data-testid="log-reviews-due-table">
            <TableHeader>
              <TableRow>
                <TableHead>Driver</TableHead>
                <TableHead>Events ({LOG_REVIEW_DUE_DAYS} days)</TableHead>
                <TableHead>Last event ({timeZone})</TableHead>
                <TableHead>Last reviewed through</TableHead>
                <TableHead className="text-right">Review</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {due.map((d) => (
                <TableRow key={d.driverId} data-testid="log-review-due-row" data-driver-id={d.driverId}>
                  <TableCell>
                    <span className="font-medium">{d.fullName}</span>
                    <span className="ml-1.5 font-mono text-[11px] text-muted-foreground">{d.driverCode}</span>
                  </TableCell>
                  <TableCell className="tabular-nums">{d.eventsInWindow}</TableCell>
                  <TableCell className="text-xs tabular-nums">{formatInTz(d.lastEventAt, timeZone, "datetime24")}</TableCell>
                  <TableCell className="text-xs">{d.lastReviewedThrough ? formatDay(d.lastReviewedThrough) : "Never"}</TableCell>
                  <TableCell className="text-right">
                    <Button asChild size="sm" variant="outline">
                      <Link href={`/safety?tab=log-review&driver=${d.driverId}`}>Review logs</Link>
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </HosSection>

      <form method="get" action="/safety" className="flex flex-wrap items-end gap-2" aria-label="Log review driver and period">
        <input type="hidden" name="tab" value="log-review" />
        <label className="grid gap-1 text-xs text-muted-foreground">
          Driver
          <select name="driver" defaultValue={driverId ?? ""} className={selectClass} id="log-review-driver" required>
            <option value="" disabled>
              Choose a driver…
            </option>
            {drivers.map((d) => (
              <option key={d.id} value={d.id}>
                {d.fullName} ({d.driverCode})
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">
          From
          <input
            type="date"
            name="from"
            defaultValue={review?.from ?? ""}
            min={review?.availableDays[0]?.date}
            max={review?.availableDays.at(-1)?.date}
            className={selectClass}
          />
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">
          To
          <input
            type="date"
            name="to"
            defaultValue={review?.to ?? ""}
            min={review?.availableDays[0]?.date}
            max={review?.availableDays.at(-1)?.date}
            className={selectClass}
          />
        </label>
        <Button type="submit" size="sm" variant="outline" data-testid="log-review-load">
          Show log
        </Button>
      </form>

      {driverId && !review ? (
        <EmptyState variant="card" icon={FileClock} title="Driver not found" description="Choose another driver." />
      ) : null}

      {review ? (
        <div className="flex flex-col gap-4" data-testid="log-review-detail" data-driver-id={review.driver.id}>
          <HosDisclaimer />
          <p className="text-sm text-muted-foreground">
            <span className="font-medium text-foreground">{review.driver.fullName}</span> ·{" "}
            {formatDay(review.from)} – {formatDay(review.to)} · times in {review.driver.timezone}. Reviews are limited to the
            HOS engine&apos;s input window ({formatDay(review.availableDays[0]?.date ?? null)} –{" "}
            {formatDay(review.availableDays.at(-1)?.date ?? null)}), so every number is the engine&apos;s.
          </p>
          <div className="grid gap-4 xl:grid-cols-3">
            <HosSection
              className="self-start xl:col-span-2"
              title="Duty status log"
              description={`${review.days.length} carrier day${review.days.length === 1 ? "" : "s"}; use the arrows to step through them.`}
              bodyClassName="p-4"
              testId="log-review-timeline"
            >
              {review.events.length && review.days.length ? (
                <DutyTimeline
                  events={toTimelineEvents(review.events)}
                  days={review.days}
                  now={review.now}
                  timeZone={review.driver.timezone}
                  violations={toTimelineViolations(review.violations)}
                />
              ) : (
                <EmptyState icon={FileClock} title="No duty events in this period" description="Nothing was logged in the selected days." />
              )}
            </HosSection>
            <HosSection title="Engine result" description="Live HOS engine output for this driver." testId="log-review-engine" className="self-start">
              <div className="flex flex-col gap-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  {review.result.currentStatus ? <StatusBadge domain="duty" value={review.result.currentStatus} /> : null}
                  <StatusBadge domain="hosAlert" value={review.result.alertLevel} />
                </div>
                <p>{review.result.explain.headline}</p>
                <p className="text-xs text-muted-foreground">
                  Ruleset {review.result.rulesetVersion} · input {review.result.inputHash.slice(0, 12)}
                </p>
              </div>
            </HosSection>
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <HosSection
              title={`Engine violations in this period (${review.violations.length})`}
              description="Detected by the HOS engine from the effective log."
              testId="log-review-violations"
            >
              <HosViolationsList violations={review.violations} timeZone={review.driver.timezone} />
            </HosSection>
            <HosSection title="Mark reviewed" description="Records a completed log review for this driver and period." testId="log-review-mark" bodyClassName="p-4">
              <MarkLogReviewedForm key={`${review.driver.id}:${review.from}:${review.to}`} driverId={review.driver.id} from={review.from} to={review.to} />
            </HosSection>
          </div>

          <HosSection
            title="Duty events"
            description={`Effective events in the period (plus the event before it, which sets the starting status). Times in ${review.driver.timezone}. Corrections go through the HOS correction workflow.`}
            testId="log-review-events"
            actions={
              <Button asChild size="sm" variant="outline">
                <Link href={`/hos/${review.driver.id}`}>Open HOS page</Link>
              </Button>
            }
          >
            <DutyEventsList
              events={review.events}
              timeZone={review.driver.timezone}
              windowStart={review.windowStart}
              emptyState={<EmptyState icon={FileClock} title="No duty events" description="Nothing was logged in this period." />}
            />
          </HosSection>

          <HosSection title="Previous log reviews" testId="log-review-history">
            {review.previousReviews.length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">No log reviews recorded for this driver yet.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Period</TableHead>
                    <TableHead>Outcome</TableHead>
                    <TableHead>Notes</TableHead>
                    <TableHead>Reviewed</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {review.previousReviews.map((r) => (
                    <TableRow key={r.id} data-testid="log-review-history-row">
                      <TableCell className="text-xs whitespace-nowrap">
                        {formatDay(r.periodStart)} – {formatDay(r.periodEnd)}
                      </TableCell>
                      <TableCell>
                        <OutcomeBadge outcome={r.outcome} />
                      </TableCell>
                      <TableCell className="max-w-[360px] text-xs whitespace-normal">{r.summary ?? "—"}</TableCell>
                      <TableCell className="text-xs whitespace-nowrap">
                        {r.closedAt ? formatInTz(r.closedAt, timeZone, "short") : "—"}
                        {r.closedBy ? <span className="block text-muted-foreground">{r.closedBy}</span> : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </HosSection>
        </div>
      ) : null}
    </section>
  );
}
