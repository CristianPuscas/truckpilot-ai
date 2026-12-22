import { formatDuration } from "@/domain/format";
import { cn } from "@/lib/utils";

import { BAR_TONES, clockTone } from "./hos-format";

type ClockBarProps = {
  /** Remaining minutes (engine `clocks.*RemainingMin`). */
  remainingMin: number;
  /** The limit the bar is measured against (engine `shift.driveLimitMin`, `cycle.limitMin`, …). */
  limitMin: number;
  /** Configured warning threshold for this clock (company settings). */
  thresholdMin: number;
  /** Accessible name, e.g. "Drive remaining". */
  label: string;
  size?: "sm" | "md";
  className?: string;
};

/** Remaining-time bar: the filled part is what is left of the limit. */
export function ClockBar({ remainingMin, limitMin, thresholdMin, label, size = "sm", className }: ClockBarProps) {
  const pct = limitMin > 0 ? Math.max(0, Math.min(100, (remainingMin / limitMin) * 100)) : 0;
  const tone = clockTone(remainingMin, thresholdMin);
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <span
        className={cn(
          "font-medium tabular-nums",
          size === "sm" ? "text-xs" : "text-sm",
          tone === "red" ? "text-red-700" : tone === "amber" ? "text-amber-700" : "text-foreground",
        )}
      >
        {formatDuration(remainingMin)}
      </span>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={limitMin}
        aria-valuenow={remainingMin}
        aria-valuetext={`${formatDuration(remainingMin)} of ${formatDuration(limitMin)} remaining`}
        className={cn("w-full overflow-hidden rounded-full bg-muted", size === "sm" ? "h-1.5" : "h-2")}
      >
        <div className={cn("h-full rounded-full", BAR_TONES[tone])} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
