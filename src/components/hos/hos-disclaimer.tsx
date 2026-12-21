import { ShieldAlert } from "lucide-react";

import { HOS_DISCLAIMER, HOS_RULESET_VERSION } from "@/domain/hos";
import { cn } from "@/lib/utils";

/** The engine's disclaimer (HOS_DISCLAIMER). Shown wherever HOS numbers appear. */
export function HosDisclaimer({ className, compact = false }: { className?: string; compact?: boolean }) {
  return (
    <div
      data-slot="hos-disclaimer"
      role="note"
      className={cn(
        "flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/70 text-amber-900",
        compact ? "px-2.5 py-1.5 text-xs" : "px-3 py-2 text-xs sm:text-sm",
        className,
      )}
    >
      <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
      <p>
        {HOS_DISCLAIMER}{" "}
        <span className="whitespace-nowrap text-amber-800/80">Ruleset {HOS_RULESET_VERSION}.</span>
      </p>
    </div>
  );
}

/** "Times in America/Chicago (CST)" line required on every HOS view. */
export function TimezoneNote({
  timeZone,
  abbreviation,
  source,
  className,
}: {
  timeZone: string;
  abbreviation?: string;
  source: string;
  className?: string;
}) {
  return (
    <span className={cn("text-xs text-muted-foreground", className)} data-slot="timezone-note">
      Times in <span className="font-medium text-foreground">{timeZone}</span>
      {abbreviation ? ` (${abbreviation})` : ""} — {source}
    </span>
  );
}
