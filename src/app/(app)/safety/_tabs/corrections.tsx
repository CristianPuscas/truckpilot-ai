import { CorrectionList } from "@/components/hos/correction-list";
import { CORRECTION_STATUSES, type CorrectionStatus } from "@/lib/validation/corrections";
import { countCorrectionsByStatus, getCorrectionQueue } from "@/server/queries/corrections";

import { Count, FilterPill } from "@/components/safety/ui";

export type CorrectionsTabStatus = CorrectionStatus | "all";

export function parseCorrectionsStatus(raw: string | string[] | undefined): CorrectionsTabStatus {
  const s = Array.isArray(raw) ? raw[0] : raw;
  return s === "all" || (CORRECTION_STATUSES as readonly string[]).includes(s ?? "") ? (s as CorrectionsTabStatus) : "pending";
}

const LABELS: Record<CorrectionsTabStatus, string> = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
  all: "All",
};

/**
 * Fleet corrections queue, reusing the Phase 3 CorrectionList and its review dialog
 * (independent reviewer, original vs proposed, engine before/after). Approving appends a
 * correcting event through the review RPC; the safety module never edits duty logs.
 */
export async function CorrectionsTab({ status }: { status: CorrectionsTabStatus }) {
  const [queue, counts] = await Promise.all([getCorrectionQueue({ status, limit: 200 }), countCorrectionsByStatus({})]);
  const total = counts.pending + counts.approved + counts.rejected + counts.cancelled;
  return (
    <section className="flex flex-col gap-3" data-testid="safety-corrections">
      <p className="text-sm text-muted-foreground">
        Review edit, insert and void requests for every driver. Approving appends a correcting event; the original log
        entry is never changed.
      </p>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Status">
        {(["pending", "approved", "rejected", "cancelled", "all"] as const).map((s) => (
          <FilterPill key={s} href={`/safety?tab=corrections&status=${s}`} active={status === s} testId={`safety-corrections-status-${s}`}>
            {LABELS[s]}
            <Count n={s === "all" ? total : counts[s]} testId={`safety-corrections-count-${s}`} />
          </FilterPill>
        ))}
      </div>
      {queue.corrections.length >= 200 ? (
        <p className="text-xs text-muted-foreground">Showing the 200 most recent; narrow the filter to see others.</p>
      ) : null}
      <CorrectionList
        queue={queue}
        showDriver
        emptyTitle={status === "pending" ? "No pending corrections" : "No corrections"}
        emptyDescription={status === "pending" ? "Nothing is waiting for review." : "No correction requests match this filter."}
      />
    </section>
  );
}
