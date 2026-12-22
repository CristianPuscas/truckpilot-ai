import Link from "next/link";

import { CorrectionList } from "@/components/hos/correction-list";
import type { StaffSession } from "@/lib/auth/session";
import { cn } from "@/lib/utils";
import { CORRECTION_STATUSES, type CorrectionStatus } from "@/lib/validation/corrections";
import {
  countCorrectionsByStatus,
  getCorrectionQueue,
  listDispatchedDriverIds,
  type CorrectionFilter,
} from "@/server/queries/corrections";

/**
 * Fleet log-corrections queue (/hos?view=corrections), linked from the dashboard's
 * "Pending log corrections". Admin/safety review every pending request here;
 * dispatchers see the requests they made (or, with scope=mine, those for the
 * drivers they dispatch — the dashboard's "My drivers" count).
 *
 * Scopes: all (every driver: get_dashboard_stats scope all), mine (drivers I
 * dispatch: scope mine), requested (requests I made).
 */

export type CorrectionsScope = "all" | "mine" | "requested";
export type CorrectionsStatusFilter = CorrectionStatus | "all";

type Raw = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function parseCorrectionsParams(
  raw: Raw,
  role: StaffSession["role"],
): { status: CorrectionsStatusFilter; scope: CorrectionsScope } {
  const s = first(raw.status);
  const status: CorrectionsStatusFilter =
    s === "all" || (CORRECTION_STATUSES as readonly string[]).includes(s ?? "") ? (s as CorrectionsStatusFilter) : "pending";
  const sc = first(raw.scope);
  const scope: CorrectionsScope =
    sc === "all" || sc === "mine" || sc === "requested" ? sc : role === "dispatcher" ? "requested" : "all";
  return { status, scope };
}

async function filterFor(scope: CorrectionsScope, staff: StaffSession): Promise<CorrectionFilter> {
  if (scope === "requested") return { requestedBy: staff.userId };
  if (scope === "mine") return { driverIds: await listDispatchedDriverIds(staff.userId) };
  return {};
}

/** Pending count for the role's default scope (tab badge). */
export async function defaultPendingCount(staff: StaffSession): Promise<number> {
  const scope = staff.role === "dispatcher" ? "requested" : "all";
  return (await countCorrectionsByStatus(await filterFor(scope, staff))).pending;
}

const STATUS_LABELS: Record<CorrectionsStatusFilter, string> = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
  all: "All",
};

const SCOPE_LABELS: Record<CorrectionsScope, string> = {
  all: "All drivers",
  mine: "My drivers",
  requested: "My requests",
};

function Pill({ href, active, children, testId }: { href: string; active: boolean; children: React.ReactNode; testId?: string }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      data-testid={testId}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-[13px] font-medium transition-colors",
        active ? "border-primary bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </Link>
  );
}

export async function HosCorrectionsView({
  staff,
  status,
  scope,
}: {
  staff: StaffSession;
  status: CorrectionsStatusFilter;
  scope: CorrectionsScope;
}) {
  const filter = await filterFor(scope, staff);
  const [queue, counts] = await Promise.all([
    getCorrectionQueue({ ...filter, status, limit: 200 }),
    countCorrectionsByStatus(filter),
  ]);
  const total = counts.pending + counts.approved + counts.rejected + counts.cancelled;
  const href = (next: { status?: CorrectionsStatusFilter; scope?: CorrectionsScope }) =>
    `/hos?view=corrections&status=${next.status ?? status}&scope=${next.scope ?? scope}`;
  const scopes: CorrectionsScope[] = staff.role === "dispatcher" ? ["requested", "mine", "all"] : ["all", "requested"];
  const shown = queue.corrections.length;

  return (
    <section className="flex flex-col gap-3" data-testid="corrections-view" aria-labelledby="corrections-title">
      <div className="flex flex-col gap-1">
        <h2 id="corrections-title" className="text-base font-semibold">
          Log corrections
        </h2>
        <p className="text-sm text-muted-foreground">
          {queue.canReview
            ? "Review pending edit, insert and void requests. Approving appends a correcting event; the original log entry is never changed."
            : "Correction requests and their review status. Admin or safety staff approve or reject them."}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Scope">
        {scopes.map((sc) => (
          <Pill key={sc} href={href({ scope: sc })} active={scope === sc} testId={`corrections-scope-${sc}`}>
            {SCOPE_LABELS[sc]}
          </Pill>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Status">
        {(["pending", "approved", "rejected", "cancelled", "all"] as const).map((st) => (
          <Pill key={st} href={href({ status: st })} active={status === st} testId={`corrections-status-${st}`}>
            {STATUS_LABELS[st]}
            <span className="tabular-nums opacity-80" data-testid={`corrections-count-${st}`}>
              {st === "all" ? total : counts[st]}
            </span>
          </Pill>
        ))}
      </div>
      {shown >= 200 ? (
        <p className="text-xs text-muted-foreground">Showing the 200 most recent; narrow the filter to see others.</p>
      ) : null}
      <CorrectionList
        queue={queue}
        showDriver
        emptyTitle={status === "pending" ? "No pending corrections" : "No corrections"}
        emptyDescription={
          status === "pending"
            ? "Nothing is waiting for review in this view."
            : "No correction requests match this filter."
        }
      />
    </section>
  );
}
