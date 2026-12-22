import { Info } from "lucide-react";
import { cache } from "react";

import { localizeActivityTitle } from "@/components/dashboard/activity-title";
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
import { getFormatter, getT } from "@/i18n/server";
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
  const [tz, t] = await Promise.all([loadTimezone(), getT("dashboard")]);
  return (
    <>
      {t.rich("timezoneNote", {
        tz,
        b: (chunks) => <span className="font-medium text-foreground">{chunks}</span>,
      })}
    </>
  );
}

export async function StatsSection({ scope }: ScopeProps) {
  const [{ stats, scope: effective }, t] = await Promise.all([loadStats(await scope), getT("dashboard")]);
  const isEmpty =
    stats.total_drivers === 0 && stats.active_loads === 0 && stats.completed_loads_30d === 0;
  return (
    <div className="flex flex-col gap-3">
      {isEmpty ? (
        <div className="flex items-center gap-2 rounded-lg border border-dashed bg-card px-4 py-2.5 text-[13px] text-muted-foreground">
          <Info className="size-4 shrink-0" aria-hidden />
          {effective === "mine" ? t("stats.emptyMine") : t("stats.emptyAll")}
        </div>
      ) : null}
      <DashboardStats stats={stats} scope={effective} />
    </div>
  );
}

export async function FleetActivitySection({ scope }: ScopeProps) {
  const requested = await scope;
  const [rows, { stats, scope: effective }, t] = await Promise.all([
    getFleetActivity(requested, 14),
    loadStats(requested),
    getT("dashboard"),
  ]);
  const hasAny = rows.some(
    (r) =>
      r.driving_hours > 0 || r.on_duty_hours > 0 || r.loads_delivered > 0 || r.loads_picked_up > 0,
  );
  return (
    <DashboardSection
      title={t("fleetActivity.title")}
      description={effective === "mine" ? t("fleetActivity.descriptionMine") : t("fleetActivity.description")}
      className="h-full"
    >
      {hasAny ? (
        <FleetActivityChart data={rows} />
      ) : (
        <EmptyState
          title={t("fleetActivity.emptyTitle")}
          description={
            stats.total_drivers === 0 ? t("fleetActivity.emptyNoDrivers") : t("fleetActivity.emptyNoEvents")
          }
          className="py-16"
        />
      )}
    </DashboardSection>
  );
}

export async function DriverStatusSection({ scope }: ScopeProps) {
  const [overview, t] = await Promise.all([loadOverview(await scope), getT("dashboard")]);
  const hasEvents = overview.totalActive - overview.counts.no_data > 0;
  return (
    <DashboardSection
      title={t("driverStatus.title")}
      description={t("driverStatus.description")}
      className="h-full"
    >
      {overview.totalActive === 0 ? (
        <EmptyState
          title={t("driverStatus.emptyTitle")}
          description={t("driverStatus.emptyDescription")}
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
              {t("driverStatus.noEvents")}
            </p>
          ) : null}
        </div>
      )}
    </DashboardSection>
  );
}

export async function DriversNowSection({ scope }: ScopeProps) {
  const [overview, tz, t, format] = await Promise.all([
    loadOverview(await scope),
    loadTimezone(),
    getT("dashboard"),
    getFormatter(),
  ]);
  return (
    <DashboardSection
      title={t("driversNow.title")}
      description={t("driversNow.description")}
      className="h-full"
      bodyClassName="px-4 pt-1 pb-2"
    >
      {overview.drivers.length === 0 ? (
        <EmptyState title={t("driverStatus.emptyTitle")} description={t("driversNow.emptyDescription")} />
      ) : (
        <DriverStatusTable
          rows={overview.drivers.map((d) => ({
            driverId: d.driverId,
            driverCode: d.driverCode,
            fullName: d.fullName,
            activityState: d.activityState,
            since: d.statusSince ? format.dateTime(d.statusSince, tz, "short") : null,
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
  const [{ engineActive, alerts }, { stats, staff, scope: effective }, tz, t] = await Promise.all([
    getHosAlerts(requested),
    loadStats(requested),
    loadTimezone(),
    getT("dashboard"),
  ]);
  return (
    <DashboardSection
      title={t("hosAlerts.title")}
      description={t("hosAlerts.description")}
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
  const [items, tz, t, format] = await Promise.all([
    getImportantNotifications(5),
    loadTimezone(),
    getT("dashboard"),
    getFormatter(),
  ]);
  return (
    <DashboardSection
      title={t("notifications.title")}
      description={t("notifications.description")}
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
          when: format.dateTime(n.createdAt, tz, "short"),
        }))}
      />
    </DashboardSection>
  );
}

export async function RecentActivitySection() {
  const [{ items, asOf: now }, tz, t, common, format] = await Promise.all([
    getRecentActivity(8),
    loadTimezone(),
    getT("dashboard"),
    getT("common"),
    getFormatter(),
  ]);
  const abbr = format.tzAbbreviation(now, tz);
  return (
    <DashboardSection
      title={t("recentActivity.title")}
      description={t("recentActivity.description")}
      className="h-full"
    >
      <RecentActivity
        items={items.map((a) => ({
          id: a.id,
          kind: a.kind,
          title: localizeActivityTitle(a.kind, a.title, t, common),
          actorName: a.actorName,
          linkPath: a.linkPath,
          relative: format.relative(a.occurredAt, now),
          absolute: `${format.dateTime(a.occurredAt, tz, "datetime")} ${abbr}`,
        }))}
      />
    </DashboardSection>
  );
}
