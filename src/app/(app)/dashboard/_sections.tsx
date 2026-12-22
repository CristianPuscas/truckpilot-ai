import { Info } from "lucide-react";
import { cache } from "react";

import { DashboardSection } from "@/components/dashboard/dashboard-section";
import { DashboardStats } from "@/components/dashboard/dashboard-stats";
import {
  DriverAvailabilityBar,
  DriverStatusDonut,
  DriverStatusTable,
} from "@/components/dashboard/driver-status-overview";
import { FleetActivityChart } from "@/components/dashboard/fleet-activity-chart";
import { HosAlerts } from "@/components/dashboard/hos-alerts";
import { ImportantNotifications } from "@/components/dashboard/important-notifications";
import { RecentActivity } from "@/components/dashboard/recent-activity";
import { ScopeToggle } from "@/components/dashboard/scope-toggle";
import { EmptyState } from "@/components/shared/empty-state";
import { formatInTz, formatRelative, timeZoneAbbreviation } from "@/domain/format";
import { can } from "@/lib/auth/permissions";
import { getCurrentStaff } from "@/lib/auth/session";
import { markNotificationRead } from "@/server/actions/notifications";
import {
  getDashboardStats,
  getDashboardTimezone,
  getDriverStatusOverview,
  getFleetActivity,
  getHosAlerts,
  getRecentActivity,
  type DashboardScope,
} from "@/server/queries/dashboard";
import { getImportantNotifications } from "@/server/queries/notifications";
import { ensureDocumentExpiryAlerts } from "@/server/services/document-alerts";

/*
 * Each dashboard widget is its own async server component. The page wraps every
 * one in <SectionErrorBoundary><Suspense> so widgets stream independently and a
 * failing query only replaces its own card. Shared reads are deduped per request.
 */

const loadStats = cache(getDashboardStats);
const loadOverview = cache(getDriverStatusOverview);
const loadTimezone = cache(getDashboardTimezone);

type ScopeProps = { scope: Promise<DashboardScope> };

export async function ScopeControl() {
  const staff = await getCurrentStaff();
  return staff?.role === "dispatcher" ? <ScopeToggle /> : null;
}

export async function TimezoneNote() {
  const tz = await loadTimezone();
  return (
    <>
      Times in <span className="font-medium text-foreground">{tz}</span> (home terminal)
    </>
  );
}

export async function StatsSection({ scope }: ScopeProps) {
  const { stats, scope: effective } = await loadStats(await scope);
  const isEmpty =
    stats.total_drivers === 0 && stats.active_loads === 0 && stats.completed_loads_30d === 0;
  return (
    <div className="flex flex-col gap-3">
      {isEmpty ? (
        <div className="flex items-center gap-2 rounded-lg border border-dashed bg-card px-4 py-2.5 text-[13px] text-muted-foreground">
          <Info className="size-4 shrink-0" aria-hidden />
          {effective === "mine"
            ? "No drivers are assigned to you yet, so every figure below is zero."
            : "No drivers or loads have been recorded yet. These figures are real counts and will fill in as data is added."}
        </div>
      ) : null}
      <DashboardStats stats={stats} scope={effective} />
    </div>
  );
}

export async function FleetActivitySection({ scope }: ScopeProps) {
  const requested = await scope;
  const [rows, { stats, scope: effective }] = await Promise.all([
    getFleetActivity(requested, 14),
    loadStats(requested),
  ]);
  const hasAny = rows.some(
    (r) =>
      r.driving_hours > 0 || r.on_duty_hours > 0 || r.loads_delivered > 0 || r.loads_picked_up > 0,
  );
  return (
    <DashboardSection
      title="Fleet activity"
      description={`Loads picked up and delivered, and fleet driving hours per day${effective === "mine" ? " — my drivers" : ""}`}
      className="h-full"
    >
      {hasAny ? (
        <FleetActivityChart data={rows} />
      ) : (
        <EmptyState
          title="No activity in the last 14 days"
          description={
            stats.total_drivers === 0
              ? "Add drivers and loads, then duty-status events and load status changes will chart here."
              : "No duty-status events or load pick-ups/deliveries were recorded in this window."
          }
          className="py-16"
        />
      )}
    </DashboardSection>
  );
}

export async function DriverStatusSection({ scope }: ScopeProps) {
  const overview = await loadOverview(await scope);
  const hasEvents = overview.totalActive - overview.counts.no_data > 0;
  return (
    <DashboardSection
      title="Driver status"
      description="Latest duty status of active drivers"
      className="h-full"
    >
      {overview.totalActive === 0 ? (
        <EmptyState
          title="No active drivers"
          description="Driver status appears once active drivers exist."
          className="py-12"
        />
      ) : (
        <div className="flex flex-col gap-3">
          <DriverStatusDonut counts={overview.counts} total={overview.totalActive} scope={overview.scope} />
          <div className="border-t pt-4">
            <DriverAvailabilityBar counts={overview.availability} scope={overview.scope} />
          </div>
          {!hasEvents ? (
            <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
              No duty-status events recorded yet, so every driver shows “No data”.
            </p>
          ) : null}
        </div>
      )}
    </DashboardSection>
  );
}

export async function DriversNowSection({ scope }: ScopeProps) {
  const [overview, tz] = await Promise.all([loadOverview(await scope), loadTimezone()]);
  return (
    <DashboardSection
      title="Drivers right now"
      description="Working drivers first, longest in current status on top"
      className="h-full"
      bodyClassName="px-4 pt-1 pb-2"
    >
      {overview.drivers.length === 0 ? (
        <EmptyState
          title="No active drivers"
          description="Active drivers and their current duty status are listed here."
        />
      ) : (
        <DriverStatusTable
          rows={overview.drivers.map((d) => ({
            driverId: d.driverId,
            driverCode: d.driverCode,
            fullName: d.fullName,
            activityState: d.activityState,
            since: d.statusSince ? formatInTz(d.statusSince, tz, "short") : null,
            activeLoadNumber: d.activeLoadNumber,
            driveRemainingMin: d.driveRemainingMin,
            hosAlertLevel: d.hosAlertLevel,
          }))}
        />
      )}
    </DashboardSection>
  );
}

export async function HosAlertsSection({ scope }: ScopeProps) {
  const requested = await scope;
  const [{ engineActive, alerts }, { stats, staff, scope: effective }, tz] = await Promise.all([
    getHosAlerts(requested),
    loadStats(requested),
    loadTimezone(),
  ]);
  return (
    <DashboardSection
      title="HOS alerts"
      description="Drivers near or past a Hours of Service limit"
      className="h-full"
    >
      <HosAlerts
        engineActive={engineActive && stats.hos_engine_active}
        alerts={alerts}
        queue={{
          openViolations: stats.open_violations,
          pendingCorrections: stats.pending_corrections,
          expiringItems: stats.expiring_items,
          canOpenSafety: can(staff.role, "safety.access"),
        }}
        scope={effective}
        timeZone={tz}
        asOf={stats.generated_at}
      />
    </DashboardSection>
  );
}

export async function ImportantNotificationsSection() {
  // Document / CDL expiry alerts are created on dashboard load until the Phase 7 cron
  // (deduped + throttled in the database; never throws).
  await ensureDocumentExpiryAlerts();
  const [items, tz] = await Promise.all([getImportantNotifications(5), loadTimezone()]);
  return (
    <DashboardSection
      title="Important notifications"
      description="Your unread warnings and critical alerts"
      className="h-full"
    >
      <ImportantNotifications
        markRead={markNotificationRead}
        items={items.map((n) => ({
          id: n.id,
          severity: n.severity,
          title: n.title,
          body: n.body,
          linkPath: n.linkPath,
          when: formatInTz(n.createdAt, tz, "short"),
        }))}
      />
    </DashboardSection>
  );
}

export async function RecentActivitySection() {
  const [{ items, asOf: now }, tz] = await Promise.all([
    getRecentActivity(8),
    loadTimezone(),
  ]);
  const abbr = timeZoneAbbreviation(now, tz);
  return (
    <DashboardSection
      title="Recent activity"
      description="Loads, duty status, documents, violations and corrections"
      className="h-full"
    >
      <RecentActivity
        items={items.map((a) => ({
          id: a.id,
          kind: a.kind,
          title: a.title,
          actorName: a.actorName,
          linkPath: a.linkPath,
          relative: formatRelative(a.occurredAt, now),
          absolute: `${formatInTz(a.occurredAt, tz, "datetime")} ${abbr}`,
        }))}
      />
    </DashboardSection>
  );
}
