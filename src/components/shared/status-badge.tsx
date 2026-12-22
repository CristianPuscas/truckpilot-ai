"use client";

import { useT } from "@/i18n/client";
import { statusLabel } from "@/i18n/status";
import { cn } from "@/lib/utils";
import {
  getStatusStyle,
  TONE_CLASSES,
  type StatusDomain,
} from "@/lib/utils/status-styles";

type StatusBadgeProps = {
  domain: StatusDomain;
  value: string;
  /** Show the short code (e.g. "D", "SB") instead of the label where one exists. */
  short?: boolean;
  /** Override the label text (already translated). */
  label?: string;
  dot?: boolean;
  className?: string;
};

/**
 * Coloured status pill with a dot (§6.3). Colour comes from
 * `src/lib/utils/status-styles.ts` so every module uses the same mapping; the text
 * from common `status.<domain>.<value>` in the user's language (docs/I18N.md).
 * Short codes (D, ON, SB, OFF) are FMCSA codes and are never translated.
 */
export function StatusBadge({
  domain,
  value,
  short = false,
  label,
  dot = true,
  className,
}: StatusBadgeProps) {
  const t = useT("common");
  const style = getStatusStyle(domain, value);
  const tone = TONE_CLASSES[style.tone];
  const translated = statusLabel(t, domain, value);
  const text = label ?? (short && style.short ? style.short : translated);

  return (
    <span
      data-slot="status-badge"
      data-status={value}
      title={short ? translated : undefined}
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium whitespace-nowrap ring-1 ring-inset",
        style.outline
          ? "border border-dashed border-zinc-300 bg-transparent text-zinc-500 ring-0"
          : tone.badge,
        className,
      )}
    >
      {dot ? (
        <span
          aria-hidden
          className={cn("size-1.5 shrink-0 rounded-full", tone.dot)}
        />
      ) : null}
      {text}
    </span>
  );
}
