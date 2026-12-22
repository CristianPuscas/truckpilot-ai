"use client";

import { FilePen } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatInTz } from "@/domain/format";
import { CORRECTION_KIND_LABELS } from "@/lib/validation/corrections";
import { cancelCorrection } from "@/server/actions/corrections";

import { CorrectionReviewDialog, eventFieldRows } from "./correction-review-dialog";
import type { CorrectionQueue, CorrectionView } from "./correction-types";

function fmt(iso: string | null, tz: string): string {
  if (!iso) return "—";
  try {
    return formatInTz(iso, tz, "datetime");
  } catch {
    return iso;
  }
}

function CorrectionCard({
  c,
  currentUserId,
  canReview,
  requireIndependentReview,
  showDriver,
}: {
  c: CorrectionView;
  currentUserId: string;
  canReview: boolean;
  requireIndependentReview: boolean;
  showDriver: boolean;
}) {
  const router = useRouter();
  const tz = c.driver.timezone;
  const rows = eventFieldRows(c.original, c.proposed, tz, c.kind);
  const ownPending = c.status === "pending" && c.requestedBy.id === currentUserId;

  return (
    <li className="rounded-lg border bg-card p-3" data-testid="correction-item" data-correction-id={c.id}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">{CORRECTION_KIND_LABELS[c.kind]}</Badge>
        <StatusBadge domain="approval" value={c.status} />
        {showDriver ? (
          <Link href={`/hos/${c.driver.id}`} className="text-[13px] font-medium hover:underline">
            {c.driver.fullName} <span className="font-mono text-xs text-muted-foreground">{c.driver.driverCode}</span>
          </Link>
        ) : null}
        <span className="ml-auto flex items-center gap-2">
          {canReview && c.status === "pending" ? (
            <CorrectionReviewDialog
              correction={c}
              currentUserId={currentUserId}
              requireIndependentReview={requireIndependentReview}
            />
          ) : null}
          {ownPending ? (
            <ConfirmDialog
              trigger={
                <Button size="sm" variant="ghost">
                  Cancel request
                </Button>
              }
              title="Cancel this correction request?"
              description="The request is kept in the history as cancelled. The log is not changed."
              confirmLabel="Cancel request"
              cancelLabel="Keep"
              destructive
              onConfirm={async () => {
                const r = await cancelCorrection({ correctionId: c.id });
                if (!r.ok) {
                  toast.error(r.error.message);
                  return false;
                }
                toast.success("Correction request cancelled");
                router.refresh();
              }}
            />
          ) : null}
        </span>
      </div>

      <table className="mt-2 w-full text-[12.5px]">
        <thead>
          <tr className="text-left text-[11px] text-muted-foreground">
            <th className="w-32 py-1 pr-2 font-medium" />
            <th className="py-1 pr-2 font-medium">Original</th>
            <th className="py-1 font-medium">Proposed</th>
          </tr>
        </thead>
        <tbody>
          {rows
            .filter((r) => r.changed || r.label === "Status" || r.label === "Started at")
            .map((r) => (
              <tr key={r.label} className="align-top">
                <td className="py-0.5 pr-2 text-muted-foreground">{r.label}</td>
                <td className="py-0.5 pr-2">{c.kind === "insert" ? "—" : r.original}</td>
                <td className={`py-0.5 ${r.changed ? "font-medium" : ""}`}>{r.proposed}</td>
              </tr>
            ))}
        </tbody>
      </table>

      <p className="mt-2 text-[13px] whitespace-pre-wrap">
        <span className="text-muted-foreground">Reason: </span>
        {c.reason}
      </p>
      <dl className="mt-2 grid gap-x-4 gap-y-0.5 text-xs text-muted-foreground sm:grid-cols-2">
        <div>
          <dt className="inline">Requested by </dt>
          <dd className="inline text-foreground">{c.requestedBy.name}</dd>
          <dd className="inline"> · {fmt(c.requestedAt, tz)}</dd>
        </div>
        {c.reviewedAt ? (
          <div>
            <dt className="inline">{c.status === "approved" ? "Approved" : "Rejected"} by </dt>
            <dd className="inline text-foreground">{c.reviewedBy?.name ?? "—"}</dd>
            <dd className="inline"> · {fmt(c.reviewedAt, tz)}</dd>
          </div>
        ) : null}
        {c.status === "cancelled" ? (
          <div data-testid="correction-cancelled-at">
            <dt className="inline">Cancelled by requester</dt>
            <dd className="inline"> · {c.cancelledAt ? fmt(c.cancelledAt, tz) : "time not recorded"}</dd>
          </div>
        ) : null}
        {c.reviewNote ? (
          <div className="sm:col-span-2">
            <dt className="inline">Review note: </dt>
            <dd className="inline text-foreground">{c.reviewNote}</dd>
          </div>
        ) : null}
      </dl>
    </li>
  );
}

/**
 * Corrections list / review queue. Every item shows original, proposed, reason,
 * requester, status and timestamps (plan §7 acceptance). Reviewers (admin and
 * safety) get a Review button on pending items; requesters can cancel their own
 * pending requests. Pass the object returned by `getCorrectionQueue()`.
 */
export function CorrectionList({
  queue,
  showDriver = true,
  emptyTitle = "No corrections",
  emptyDescription = "Log correction requests appear here with their review status.",
}: {
  queue: CorrectionQueue;
  showDriver?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
}) {
  if (!queue.corrections.length) {
    return <EmptyState icon={FilePen} title={emptyTitle} description={emptyDescription} className="py-8" />;
  }
  return (
    <ul className="flex flex-col gap-2" data-testid="correction-list">
      {queue.corrections.map((c) => (
        <CorrectionCard
          key={c.id}
          c={c}
          currentUserId={queue.currentUserId}
          canReview={queue.canReview}
          requireIndependentReview={queue.requireIndependentReview}
          showDriver={showDriver}
        />
      ))}
    </ul>
  );
}
