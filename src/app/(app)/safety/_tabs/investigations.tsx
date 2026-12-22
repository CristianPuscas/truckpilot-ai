import { FolderSearch } from "lucide-react";
import Link from "next/link";

import { HosSection } from "@/components/hos/section-card";
import { EmptyState } from "@/components/shared/empty-state";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatInTz } from "@/domain/format";
import { cn } from "@/lib/utils";
import { REVIEW_TYPE_LABELS, type ReviewStatus } from "@/lib/validation/safety";
import {
  getInvestigationLinkOptions,
  getSafetyReview,
  listSafetyReviews,
  listSafetyStaff,
  type SafetyReviewRow,
} from "@/server/queries/safety";

import { AddNoteForm, CreateInvestigationDialog, UpdateReviewForm } from "@/components/safety/investigation-forms";
import { FilterPill, formatDay, OutcomeBadge, ReviewStatusBadge } from "@/components/safety/ui";

const STATUS_PILLS = [
  ["active", "Open + in progress"],
  ["open", "Open"],
  ["in_progress", "In progress"],
  ["closed", "Closed"],
  ["all", "All"],
] as const;

function Links({ r }: { r: SafetyReviewRow }) {
  return (
    <span className="flex flex-col gap-0.5 text-xs">
      {r.driver ? (
        <Link className="hover:underline" href={`/safety?tab=history&driver=${r.driver.id}`}>
          Driver: {r.driver.name}
        </Link>
      ) : null}
      {r.load ? (
        <Link className="hover:underline" href={`/loads/${r.load.id}`}>
          Load: {r.load.number}
        </Link>
      ) : null}
      {r.violation ? (
        <Link className="hover:underline" href={`/safety?tab=violations&status=all&violation=${r.violation.id}`}>
          Violation: {r.violation.label}
        </Link>
      ) : null}
    </span>
  );
}

export async function InvestigationsTab({
  status,
  reviewId,
  timeZone,
}: {
  status: ReviewStatus | "active" | "all";
  reviewId: string | null;
  timeZone: string;
}) {
  const [reviews, staff, options, detail] = await Promise.all([
    listSafetyReviews({ status }),
    listSafetyStaff(),
    getInvestigationLinkOptions(),
    reviewId ? getSafetyReview(reviewId) : Promise.resolve(null),
  ]);
  const href = (s: string, id?: string | null) => `/safety?tab=investigations&status=${s}${id ? `&review=${id}` : ""}`;

  return (
    <section className="flex flex-col gap-4" data-testid="safety-investigations">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Status">
          {STATUS_PILLS.map(([s, label]) => (
            <FilterPill key={s} href={href(s, reviewId)} active={status === s} testId={`investigations-status-${s}`}>
              {label}
            </FilterPill>
          ))}
        </div>
        <CreateInvestigationDialog options={options} staff={staff} />
      </div>

      {detail ? (
        <HosSection
          title={detail.review.title}
          description={
            <span className="flex flex-wrap items-center gap-2">
              <span>{REVIEW_TYPE_LABELS[detail.review.reviewType]}</span>
              <ReviewStatusBadge status={detail.review.status} />
              <OutcomeBadge outcome={detail.review.outcome} />
              <span>
                Opened {formatInTz(detail.review.openedAt, timeZone, "short")} by {detail.review.openedBy}
              </span>
              {detail.review.closedAt ? (
                <span>
                  · closed {formatInTz(detail.review.closedAt, timeZone, "short")}
                  {detail.review.closedBy ? ` by ${detail.review.closedBy}` : ""}
                </span>
              ) : null}
            </span>
          }
          testId="investigation-detail"
          bodyClassName="p-4"
        >
          <div className="flex flex-col gap-4" data-review-id={detail.review.id}>
            <div className="grid gap-4 md:grid-cols-[1fr_2fr]">
              <div className="flex flex-col gap-2 text-sm">
                <Links r={detail.review} />
                {detail.review.periodStart ? (
                  <span className="text-xs text-muted-foreground">
                    Period {formatDay(detail.review.periodStart)} – {formatDay(detail.review.periodEnd)}
                  </span>
                ) : null}
                {detail.review.summary ? <p className="whitespace-pre-wrap">{detail.review.summary}</p> : null}
              </div>
              <UpdateReviewForm
                key={`${detail.review.id}:${detail.review.status}:${detail.review.outcome ?? ""}:${detail.review.assignedTo?.id ?? ""}`}
                review={{
                  id: detail.review.id,
                  status: detail.review.status,
                  outcome: detail.review.outcome,
                  assignedToId: detail.review.assignedTo?.id ?? null,
                  summary: detail.review.summary,
                }}
                staff={staff}
              />
            </div>
            <div className="flex flex-col gap-3">
              <h3 className="text-sm font-semibold">Notes ({detail.notes.length})</h3>
              {detail.notes.length === 0 ? (
                <p className="text-sm text-muted-foreground">No notes yet.</p>
              ) : (
                <ol className="flex flex-col gap-2" data-testid="review-notes">
                  {detail.notes.map((n) => (
                    <li key={n.id} className="rounded-md border bg-muted/30 px-3 py-2" data-testid="review-note">
                      <p className="text-xs text-muted-foreground">
                        {n.authorName} · {formatInTz(n.createdAt, timeZone, "datetime")}
                      </p>
                      <p className="text-sm whitespace-pre-wrap">{n.body}</p>
                    </li>
                  ))}
                </ol>
              )}
              <AddNoteForm reviewId={detail.review.id} />
            </div>
          </div>
        </HosSection>
      ) : reviewId ? (
        <EmptyState variant="card" icon={FolderSearch} title="Review not found" description="It may not exist or you may not have access." />
      ) : null}

      {reviews.length === 0 ? (
        <EmptyState
          variant="card"
          icon={FolderSearch}
          title="No investigations"
          description="Open one from a violation, or with “Open investigation”."
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table data-testid="investigations-table">
            <TableHeader>
              <TableRow>
                <TableHead>Opened</TableHead>
                <TableHead>Title</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Linked to</TableHead>
                <TableHead>Assigned</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Notes</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {reviews.map((r) => (
                <TableRow key={r.id} data-testid="investigation-row" className={cn(r.id === reviewId && "bg-primary/5")}>
                  <TableCell className="text-xs whitespace-nowrap">{formatInTz(r.openedAt, timeZone, "short")}</TableCell>
                  <TableCell className="max-w-[280px]">
                    <Link className="font-medium whitespace-normal hover:underline" href={href(status, r.id)}>
                      {r.title}
                    </Link>
                  </TableCell>
                  <TableCell className="text-xs">{REVIEW_TYPE_LABELS[r.reviewType]}</TableCell>
                  <TableCell>
                    <Links r={r} />
                  </TableCell>
                  <TableCell className="text-sm">{r.assignedTo?.name ?? <span className="text-muted-foreground">—</span>}</TableCell>
                  <TableCell>
                    <span className="flex flex-wrap gap-1">
                      <ReviewStatusBadge status={r.status} />
                      <OutcomeBadge outcome={r.outcome} />
                    </span>
                  </TableCell>
                  <TableCell className="tabular-nums">{r.noteCount}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}
