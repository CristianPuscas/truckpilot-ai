import { cn } from "@/lib/utils";
import { TONE_CLASSES } from "@/lib/utils/status-styles";

import { ORIGIN_STYLES } from "./hos-format";

/** Where a duty event came from: manual entry, ELD import or an approved correction. */
export function OriginBadge({ origin, className }: { origin: string; className?: string }) {
  const style = ORIGIN_STYLES[origin] ?? { label: origin, tone: "zinc" as const, description: origin };
  return (
    <span
      data-slot="origin-badge"
      data-origin={origin}
      title={style.description}
      className={cn(
        "inline-flex h-5 shrink-0 items-center rounded-md px-1.5 text-[11px] font-medium whitespace-nowrap ring-1 ring-inset",
        TONE_CLASSES[style.tone].badge,
        className,
      )}
    >
      {style.label}
    </span>
  );
}
