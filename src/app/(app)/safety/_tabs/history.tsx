import { History } from "lucide-react";
import Link from "next/link";

import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { formatInTz } from "@/domain/format";
import { cn } from "@/lib/utils";
import { listHosDriverOptions } from "@/server/queries/hos";
import { getDriverComplianceHistory, type HistoryItem } from "@/server/queries/safety";

import { ReviewStatusBadge, selectClass } from "@/components/safety/ui";

const KIND_LABELS: Record<HistoryItem["kind"], string> = {
  violation: "Violation",
  review: "Review",
  correction: "Correction",
  document: "Document",
};
const KIND_DOTS: Record<HistoryItem["kind"], string> = {
  violation: "bg-red-500",
  review: "bg-violet-500",
  correction: "bg-amber-500",
  document: "bg-sky-500",
};

function ItemStatus({ item }: { item: HistoryItem }) {
  if (!item.status) return null;
  if (item.kind === "violation") return <StatusBadge domain="violationStatus" value={item.status} />;
  if (item.kind === "review") return <ReviewStatusBadge status={item.status as "open" | "in_progress" | "closed"} />;
  return <StatusBadge domain="approval" value={item.status} />;
}

/** Per-driver timeline of violations, safety reviews, log corrections and document events. */
export async function HistoryTab({ driverId, timeZone }: { driverId: string | null; timeZone: string }) {
  const [drivers, history] = await Promise.all([
    listHosDriverOptions(),
    driverId ? getDriverComplianceHistory(driverId) : Promise.resolve(null),
  ]);
  return (
    <section className="flex flex-col gap-4" data-testid="safety-history">
      <form method="get" action="/safety" className="flex flex-wrap items-end gap-2" aria-label="Driver">
        <input type="hidden" name="tab" value="history" />
        <label className="grid gap-1 text-xs text-muted-foreground">
          Driver
          <select name="driver" defaultValue={driverId ?? ""} className={selectClass} id="history-driver" required>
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
        <Button type="submit" size="sm" variant="outline">
          Show history
        </Button>
      </form>
      {!driverId ? (
        <EmptyState variant="card" icon={History} title="Choose a driver" description="See every violation, review, correction and document event for one driver." />
      ) : !history ? (
        <EmptyState variant="card" icon={History} title="Driver not found" description="Choose another driver." />
      ) : (
        <div className="rounded-lg border bg-card p-4" data-testid="history-timeline">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold">
              {history.driver.name} <span className="font-mono text-xs text-muted-foreground">{history.driver.code}</span>
            </h2>
            <span className="flex gap-3 text-xs">
              <Link className="text-primary hover:underline" href={`/drivers/${history.driver.id}`}>
                Driver profile
              </Link>
              <Link className="text-primary hover:underline" href={`/safety?tab=log-review&driver=${history.driver.id}`}>
                Review logs
              </Link>
            </span>
          </div>
          {history.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">No compliance events recorded for this driver.</p>
          ) : (
            <ol className="relative flex flex-col gap-3 border-l pl-5">
              {history.items.map((i) => (
                <li key={i.key} className="relative" data-testid="history-item" data-kind={i.kind}>
                  <span className={cn("absolute top-1.5 -left-[25px] size-2.5 rounded-full ring-4 ring-card", KIND_DOTS[i.kind])} aria-hidden />
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="tabular-nums">{formatInTz(i.at, timeZone, "datetime")}</span>
                    <span className="font-medium uppercase">{KIND_LABELS[i.kind]}</span>
                    <ItemStatus item={i} />
                  </div>
                  <p className="text-sm font-medium">
                    {i.href ? (
                      <Link className="hover:underline" href={i.href}>
                        {i.title}
                      </Link>
                    ) : (
                      i.title
                    )}
                  </p>
                  {i.detail ? <p className="text-xs whitespace-pre-wrap text-muted-foreground">{i.detail}</p> : null}
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </section>
  );
}
