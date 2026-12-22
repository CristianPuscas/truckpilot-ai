import { CircleAlert, FileWarning, Gavel, ShieldAlert, Timer } from "lucide-react";
import Link from "next/link";

import { withScope } from "@/components/dashboard/scope-href";
import { HosDisclaimer } from "@/components/hos/hos-disclaimer";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { formatDurationClock } from "@/domain/format";
import { getFormatter, getT } from "@/i18n/server";

export type HosAlertView = {
  driverId: string;
  driverName: string;
  driverCode: string;
  alertLevel: "warning" | "out_of_hours" | "violation";
  limitingFactor: string | null;
  driveRemainingMin: number;
  shiftRemainingMin: number;
  cycleRemainingMin: number;
};

export type ComplianceQueue = {
  openViolations: number;
  pendingCorrections: number;
  expiringItems: number;
  /** Safety module links only for roles that can open it. */
  canOpenSafety: boolean;
};

function QueueItem({
  icon: Icon,
  label,
  value,
  href,
}: {
  icon: typeof Gavel;
  label: string;
  value: number;
  href?: string;
}) {
  const inner = (
    <>
      <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
        <Icon className="size-3.5 shrink-0" aria-hidden />
        <span className="truncate" title={label}>
          {label}
        </span>
      </span>
      <span className={value > 0 ? "font-semibold text-foreground tabular-nums" : "tabular-nums text-muted-foreground"}>
        {value}
      </span>
    </>
  );
  return href ? (
    <Link href={href} className="flex items-center justify-between rounded-md px-2 py-1.5 text-[13px] hover:bg-muted">
      {inner}
    </Link>
  ) : (
    <div className="flex items-center justify-between px-2 py-1.5 text-[13px]">{inner}</div>
  );
}

/**
 * HOS alerts (§4.4) from current engine snapshots (the dashboard query refreshes
 * stale ones first) plus the compliance queue counts from `get_dashboard_stats`.
 * Without engine snapshots it says so plainly — no remaining-hours numbers.
 */
export async function HosAlerts({
  engineActive,
  alerts,
  queue,
  scope,
  timeZone,
  asOf,
}: {
  engineActive: boolean;
  alerts: HosAlertView[];
  queue: ComplianceQueue;
  /** Effective dashboard scope the queue counts were computed for. */
  scope: "all" | "mine";
  /** Home-terminal timezone the "as of" time is shown in. */
  timeZone: string;
  /** When the figures were read (ISO). */
  asOf: string;
}) {
  const [t, format] = await Promise.all([getT("dashboard"), getFormatter()]);
  const s = (href: string) => withScope(href, scope);
  return (
    <div className="flex h-full flex-col gap-3">
      {!engineActive ? (
        <EmptyState
          icon={Timer}
          title={t("hosAlerts.noDataTitle")}
          description={t("hosAlerts.noDataDescription")}
          className="py-5"
        />
      ) : alerts.length === 0 ? (
        <EmptyState
          icon={Timer}
          title={t("hosAlerts.emptyTitle")}
          description={t("hosAlerts.emptyDescription")}
          className="py-5"
        />
      ) : (
        <ul className="divide-y">
          {alerts.map((a) => (
            <li key={a.driverId}>
              <Link href={`/hos/${a.driverId}`} className="-mx-2 flex items-center gap-3 rounded-md px-2 py-2.5 hover:bg-muted/50">
                <CircleAlert className="size-4 shrink-0 text-orange-500" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium">{a.driverName}</div>
                  <div className="font-mono text-[11px] text-muted-foreground">
                    {a.driverCode}
                    {a.limitingFactor ? ` · ${t("hosAlerts.limit", { factor: a.limitingFactor })}` : null}
                  </div>
                </div>
                <div className="text-right">
                  <StatusBadge domain="hosAlert" value={a.alertLevel} />
                  <div className="mt-1 font-mono text-[11px] text-muted-foreground tabular-nums">
                    {t("hosAlerts.clocks", {
                      drive: formatDurationClock(a.driveRemainingMin),
                      shift: formatDurationClock(a.shiftRemainingMin),
                    })}
                  </div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {engineActive ? (
        <div className="flex flex-col gap-1.5" data-testid="hos-alerts-footnote">
          <p className="text-[11px] leading-snug text-muted-foreground">
            {t.rich("hosAlerts.footnote", {
              time: format.dateTime(asOf, timeZone, "time"),
              tz: timeZone,
              b: (chunks) => <span className="font-medium text-foreground">{chunks}</span>,
            })}
          </p>
          <HosDisclaimer compact />
        </div>
      ) : null}
      <div className="mt-auto border-t pt-2">
        <p className="px-2 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
          {t("hosAlerts.queueTitle")}
        </p>
        <QueueItem
          icon={ShieldAlert}
          label={t("hosAlerts.openViolations")}
          value={queue.openViolations}
          href={queue.canOpenSafety ? s("/safety?view=violations") : undefined}
        />
        <QueueItem
          icon={Gavel}
          label={t("hosAlerts.pendingCorrections")}
          value={queue.pendingCorrections}
          href={s("/hos?view=corrections")}
        />
        <QueueItem
          icon={FileWarning}
          label={t("hosAlerts.expiringItems")}
          value={queue.expiringItems}
          href={s("/documents/expirations")}
        />
      </div>
    </div>
  );
}
