import { StatusBadge } from "@/components/shared/status-badge";
import { formatDuration, formatInTz } from "@/domain/format";
import type { HosViolation } from "@/domain/hos";

export const VIOLATION_LABELS: Record<HosViolation["rule"], string> = {
  DRIVE_11: "11-hour driving limit",
  WINDOW_14: "Driving after the 14-hour window",
  BREAK_30: "30-minute break not taken",
  CYCLE_60_7: "60-hour / 7-day limit",
  CYCLE_70_8: "70-hour / 8-day limit",
};

/** Engine violations (driving that ended in the last 8 days). */
export function HosViolationsList({ violations, timeZone }: { violations: HosViolation[]; timeZone: string }) {
  if (violations.length === 0) {
    return (
      <p className="px-4 py-6 text-center text-sm text-muted-foreground" data-testid="violations-empty">
        The engine found no HOS violations in the last 8 days of this log.
      </p>
    );
  }
  return (
    <ul className="divide-y" data-testid="violations-list">
      {violations.map((v) => (
        <li key={`${v.rule}-${v.startedAt}`} className="flex flex-col gap-1 px-4 py-3 text-sm sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <p className="font-medium">
              {VIOLATION_LABELS[v.rule]}
              {v.ongoing ? <span className="ml-2 text-xs font-medium text-red-700">ongoing</span> : null}
              {v.provisional ? (
                <span className="ml-2 rounded bg-amber-100 px-1.5 text-xs font-medium text-amber-800">
                  provisional — a pending split-sleeper period may cancel it
                </span>
              ) : null}
            </p>
            <p className="text-xs text-muted-foreground tabular-nums">
              {formatInTz(v.startedAt, timeZone, "short")} – {formatInTz(v.endedAt, timeZone, "short")} · over by{" "}
              {formatDuration(v.overByMin)} · {v.cfr}
            </p>
          </div>
          <StatusBadge domain="severity" value={v.severity} className="self-start" />
        </li>
      ))}
    </ul>
  );
}
