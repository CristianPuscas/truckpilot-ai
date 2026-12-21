import { StatusBadge } from "@/components/shared/status-badge";
import type { EquipmentStatus } from "@/lib/validation/fleet";

import type { StatusChangeView } from "./types";

/**
 * Equipment status badge with the latest status-change reason and time as a
 * secondary line (visible to every staff role; the full text is in `title`
 * when the line is truncated).
 */
export function EquipmentStatusWithReason({
  status,
  change,
  layout = "stacked",
}: {
  status: EquipmentStatus;
  change: StatusChangeView | null;
  layout?: "stacked" | "full";
}) {
  const when = change?.changedAtLabel ? ` · ${change.changedAtLabel}` : "";
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <StatusBadge domain="equipment" value={status} />
      {change ? (
        <div
          className={layout === "stacked" ? "max-w-[14rem] text-xs text-muted-foreground" : "text-sm text-muted-foreground"}
          title={`${change.reason}${when}`}
          data-testid="equipment-status-reason"
        >
          <p className={layout === "stacked" ? "truncate text-foreground/80" : "whitespace-pre-wrap text-foreground/80"}>
            “{change.reason}”
          </p>
          {change.changedAtLabel ? <p>Changed {change.changedAtLabel}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
