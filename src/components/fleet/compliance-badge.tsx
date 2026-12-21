import { StatusBadge } from "@/components/shared/status-badge";
import { cn } from "@/lib/utils";

import type { ComplianceDate } from "./types";

function relative(days: number): string {
  if (days === 0) return "Due today";
  if (days < 0) return `${Math.abs(days)}d overdue`;
  return `in ${days}d`;
}

/** Date + expiry badge (valid / expiring / expired), pre-computed on the server. */
export function ComplianceDateCell({
  value,
  className,
  layout = "stack",
}: {
  value: ComplianceDate;
  className?: string;
  layout?: "stack" | "inline";
}) {
  if (!value.date || !value.state || value.daysRemaining === null) {
    return <span className="text-sm text-muted-foreground">Not set</span>;
  }
  const label =
    value.state === "expired"
      ? value.daysRemaining === 0
        ? "Due today"
        : relative(value.daysRemaining)
      : value.state === "expiring"
        ? value.daysRemaining === 0
          ? "Due today"
          : `Due ${relative(value.daysRemaining)}`
        : "Valid";
  return (
    <div className={cn(layout === "stack" ? "flex flex-col items-start gap-1" : "flex flex-wrap items-center gap-2", className)}>
      <span className="text-sm tabular-nums">{value.label}</span>
      <StatusBadge domain="expiry" value={value.state} label={label} />
    </div>
  );
}
