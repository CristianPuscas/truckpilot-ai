import Link from "next/link";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";
import {
  REVIEW_OUTCOME_LABELS,
  REVIEW_STATUS_LABELS,
  VIOLATION_SOURCE_LABELS,
  type ReviewOutcome,
  type ReviewStatus,
} from "@/lib/validation/safety";

/** Native <select> styled like the shadcn Input (works without JS in GET filter forms). */
export const selectClass =
  "h-8 rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 aria-invalid:border-destructive dark:bg-input/30";

export function FilterPill({
  href,
  active,
  children,
  testId,
}: {
  href: string;
  active: boolean;
  children: ReactNode;
  testId?: string;
}) {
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

export function Count({ n, testId }: { n: number; testId?: string }) {
  return (
    <span className="tabular-nums opacity-80" data-testid={testId}>
      {n}
    </span>
  );
}

/** "1–25 of 42" with previous / next links. */
export function Pager({
  page,
  pageSize,
  total,
  href,
}: {
  page: number;
  pageSize: number;
  total: number;
  href: (page: number) => string;
}) {
  if (total === 0) return null;
  const first = (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <nav className="flex items-center justify-between gap-2 pt-3 text-sm text-muted-foreground" aria-label="Pagination">
      <span data-testid="pager-range">
        {first}–{last} of {total.toLocaleString("en-US")}
      </span>
      <span className="flex gap-2">
        {page > 1 ? (
          <Link className="rounded-md border bg-card px-3 py-1 hover:text-foreground" href={href(page - 1)}>
            Previous
          </Link>
        ) : null}
        {page < pages ? (
          <Link className="rounded-md border bg-card px-3 py-1 hover:text-foreground" href={href(page + 1)}>
            Next
          </Link>
        ) : null}
      </span>
    </nav>
  );
}

const REVIEW_TONES: Record<ReviewStatus, string> = {
  open: "bg-sky-50 text-sky-700 ring-sky-600/20",
  in_progress: "bg-amber-50 text-amber-700 ring-amber-600/25",
  closed: "bg-slate-50 text-slate-700 ring-slate-600/20",
};

export function ReviewStatusBadge({ status }: { status: ReviewStatus }) {
  return (
    <span
      data-status={status}
      className={cn("inline-flex items-center rounded-md px-1.5 py-0.5 text-xs font-medium ring-1 ring-inset", REVIEW_TONES[status])}
    >
      {REVIEW_STATUS_LABELS[status]}
    </span>
  );
}

export function OutcomeBadge({ outcome }: { outcome: ReviewOutcome | null }) {
  if (!outcome) return null;
  return (
    <span className="inline-flex items-center rounded-md bg-violet-50 px-1.5 py-0.5 text-xs font-medium text-violet-700 ring-1 ring-violet-600/20 ring-inset">
      {REVIEW_OUTCOME_LABELS[outcome]}
    </span>
  );
}

/** Engine-detected vs manually recorded (manual / roadside / audit). */
export function SourceBadge({ source }: { source: keyof typeof VIOLATION_SOURCE_LABELS }) {
  const engine = source === "hos_engine";
  return (
    <span
      data-source={source}
      className={cn(
        "inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset",
        engine ? "bg-indigo-50 text-indigo-700 ring-indigo-600/20" : "bg-zinc-50 text-zinc-700 ring-zinc-500/25",
      )}
    >
      {engine ? "Engine" : VIOLATION_SOURCE_LABELS[source]}
    </span>
  );
}

export function VerifyWithSafety({ children }: { children?: ReactNode }) {
  return (
    <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid="verify-with-safety">
      <span className="font-semibold">Verify with Safety:</span>{" "}
      {children ?? "these rules are configurable defaults, not a regulatory determination."}
    </p>
  );
}

/** `2026-12-22` → `Dec 22, 2026` (calendar day, no timezone shift). */
export function formatDay(day: string | null): string {
  if (!day) return "—";
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}
