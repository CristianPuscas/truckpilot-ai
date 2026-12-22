import { ArrowUpRight, Info, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export type StatTone =
  | "blue"
  | "green"
  | "amber"
  | "indigo"
  | "sky"
  | "violet"
  | "slate"
  | "red"
  | "orange";

const ICON_TONES: Record<StatTone, string> = {
  blue: "bg-blue-50 text-blue-600 ring-blue-600/15",
  green: "bg-green-50 text-green-600 ring-green-600/15",
  amber: "bg-amber-50 text-amber-600 ring-amber-600/20",
  indigo: "bg-indigo-50 text-indigo-600 ring-indigo-600/15",
  sky: "bg-sky-50 text-sky-600 ring-sky-600/15",
  violet: "bg-violet-50 text-violet-600 ring-violet-600/15",
  slate: "bg-slate-100 text-slate-600 ring-slate-600/15",
  red: "bg-red-50 text-red-600 ring-red-600/15",
  orange: "bg-orange-50 text-orange-600 ring-orange-600/15",
};

type StatCardProps = {
  label: string;
  /** `null` renders "—" (value not available, e.g. HOS engine not active). */
  value: number | string | null;
  icon: LucideIcon;
  tone?: StatTone;
  /** Secondary line under the value. */
  hint?: ReactNode;
  /** Explanation shown in a tooltip next to the label (required when value is null). */
  info?: string;
  /** Filtered list this number drills into. */
  href?: string;
  /** BCP 47 locale for the number (pass `format.intlLocale`); default en-US. */
  intlLocale?: string;
  className?: string;
};

export function StatCard({
  label,
  value,
  icon: Icon,
  tone = "blue",
  hint,
  info,
  href,
  intlLocale = "en-US",
  className,
}: StatCardProps) {
  const display =
    value === null
      ? "—"
      : typeof value === "number"
        ? new Intl.NumberFormat(intlLocale).format(value)
        : value;

  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1">
          <span className="line-clamp-2 text-[13px] leading-snug font-medium break-words text-muted-foreground" title={label}>
            {label}
          </span>
          {info ? (
            <Info className="size-3 shrink-0 text-muted-foreground/70" aria-hidden />
          ) : null}
        </div>
        <span
          className={cn(
            "flex size-7 shrink-0 items-center justify-center rounded-md ring-1 ring-inset",
            ICON_TONES[tone],
          )}
        >
          <Icon className="size-3.5" aria-hidden />
        </span>
      </div>
      <div className="mt-2 flex items-baseline gap-2">
        <span
          className={cn(
            "text-[26px] leading-none font-semibold tracking-tight tabular-nums",
            value === null ? "text-muted-foreground" : "text-foreground",
          )}
          data-slot="stat-value"
        >
          {display}
        </span>
      </div>
      <div className="mt-2 flex min-h-4 items-start justify-between gap-2 text-xs text-muted-foreground">
        <span className="line-clamp-2 break-words" title={typeof hint === "string" ? hint : undefined}>
          {hint}
        </span>
        {href ? (
          <ArrowUpRight
            className="size-3.5 shrink-0 opacity-0 transition-opacity group-hover/stat:opacity-100 group-focus-visible/stat:opacity-100"
            aria-hidden
          />
        ) : null}
      </div>
    </>
  );

  const frame = cn(
    "group/stat relative block rounded-lg border bg-card p-4 shadow-xs transition-[border-color,box-shadow]",
    href &&
      "outline-none hover:border-primary/40 hover:shadow-sm focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30",
    className,
  );

  const card = href ? (
    <Link href={href} className={frame} aria-label={`${label}: ${display}`}>
      {body}
    </Link>
  ) : (
    <div className={frame} tabIndex={info ? 0 : undefined}>
      {body}
    </div>
  );

  if (!info) return card;

  return (
    <Tooltip>
      <TooltipTrigger asChild>{card}</TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-64">
        {info}
      </TooltipContent>
    </Tooltip>
  );
}
