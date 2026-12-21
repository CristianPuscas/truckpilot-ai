import { StatusBadge } from "@/components/shared/status-badge";
import { describeExpiry, expiryState, shortExpiry } from "@/domain/compliance/expiry";
import { formatCalendarDate } from "@/domain/format";
import { cn } from "@/lib/utils";

/**
 * A compliance date with its expiry badge (valid / expiring / expired), using
 * the pure rules in `src/domain/compliance/expiry.ts`. Isomorphic.
 */
export function ExpiryDate({
  date,
  today,
  thresholdDays,
  layout = "stack",
  emptyLabel = "Not on file",
  className,
}: {
  date: string | null;
  today: string;
  thresholdDays: number;
  layout?: "stack" | "inline";
  emptyLabel?: string;
  className?: string;
}) {
  const info = expiryState(date, today, thresholdDays);
  if (!date || !info) {
    return <span className={cn("text-sm text-muted-foreground", className)}>{emptyLabel}</span>;
  }
  const badgeLabel =
    info.state === "valid"
      ? "Valid"
      : info.state === "expired"
        ? `Expired ${shortExpiry(info)}`
        : info.daysRemaining === 0
          ? "Expires today"
          : `Expires in ${shortExpiry(info)}`;
  return (
    <div
      className={cn(
        layout === "stack" ? "flex flex-col items-start gap-1" : "flex flex-wrap items-center gap-2",
        className,
      )}
      title={describeExpiry(info)}
    >
      <span className="text-sm tabular-nums">{formatCalendarDate(date)}</span>
      <StatusBadge domain="expiry" value={info.state} label={badgeLabel} />
    </div>
  );
}
