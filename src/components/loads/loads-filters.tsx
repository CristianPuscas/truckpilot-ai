"use client";

import { CalendarRange, X } from "lucide-react";

import { useTableUrl } from "@/components/shared/data-table/use-table-url";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ACTIVE_LOAD_STATUSES, LOAD_STATUS_LABELS, LOAD_STATUSES, type LoadStatus } from "@/domain/loads/status";
import { cn } from "@/lib/utils";

const ACTIVE_KEY = ACTIVE_LOAD_STATUSES.join(",");

/**
 * Quick status chips with counts (the counts follow the current search, scope,
 * driver and date filters). "Active" = assigned → in transit, the same set the
 * dashboard's "Active loads" card links to.
 */
export function LoadStatusChips({ counts, countAll }: { counts: Record<LoadStatus, number>; countAll: number }) {
  const { searchParams, update, isPending } = useTableUrl();
  const current = (searchParams.get("status") ?? "").split(",").filter(Boolean).sort().join(",");
  const activeCount = ACTIVE_LOAD_STATUSES.reduce((sum, s) => sum + (counts[s] ?? 0), 0);

  const chips: Array<{ key: string; label: string; count: number }> = [
    { key: "", label: "All", count: countAll },
    { key: ACTIVE_KEY, label: "Active", count: activeCount },
    ...LOAD_STATUSES.map((s) => ({ key: s, label: LOAD_STATUS_LABELS[s], count: counts[s] ?? 0 })),
  ];

  return (
    <div className={cn("flex flex-wrap gap-1.5", isPending && "opacity-70")} role="group" aria-label="Filter by status">
      {chips.map((c) => {
        const selected = current === c.key.split(",").filter(Boolean).sort().join(",");
        return (
          <button
            key={c.label}
            type="button"
            aria-pressed={selected}
            data-testid={`load-chip-${c.label.toLowerCase().replace(/\s+/g, "-")}`}
            onClick={() => update({ status: c.key || null })}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors",
              selected
                ? "border-primary bg-primary text-primary-foreground"
                : "bg-card text-muted-foreground hover:bg-secondary hover:text-foreground",
            )}
          >
            {c.label}
            <span
              className={cn(
                "rounded-full px-1.5 font-mono text-[11px] tabular-nums",
                selected ? "bg-primary-foreground/20" : "bg-muted",
              )}
            >
              {c.count}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Pickup date range (home-terminal calendar days, inclusive). */
export function PickupDateFilter({ timeZone }: { timeZone: string }) {
  const { searchParams, update } = useTableUrl();
  const from = searchParams.get("from") ?? "";
  const to = searchParams.get("to") ?? "";
  return (
    <div className="flex items-center gap-1.5" title={`Pickup date (${timeZone})`}>
      <CalendarRange className="size-4 text-muted-foreground" aria-hidden />
      <Input
        type="date"
        aria-label="Pickup from"
        className="h-8 w-[9.5rem] bg-card text-xs"
        value={from}
        max={to || undefined}
        onChange={(e) => update({ from: e.target.value || null })}
      />
      <span className="text-xs text-muted-foreground">–</span>
      <Input
        type="date"
        aria-label="Pickup to"
        className="h-8 w-[9.5rem] bg-card text-xs"
        value={to}
        min={from || undefined}
        onChange={(e) => update({ to: e.target.value || null })}
      />
      {from || to ? (
        <Button variant="ghost" size="icon-sm" aria-label="Clear pickup dates" onClick={() => update({ from: null, to: null })}>
          <X />
        </Button>
      ) : null}
      <DeliveredFromChip />
    </div>
  );
}

/** "Delivered since" filter set by the dashboard's "Completed loads" link (removable). */
function DeliveredFromChip() {
  const { searchParams, update } = useTableUrl();
  const deliveredFrom = searchParams.get("delivered_from");
  if (!deliveredFrom) return null;
  return (
    <span className="inline-flex h-8 items-center gap-1 rounded-md border bg-card pr-1 pl-2 text-xs">
      Delivered since {deliveredFrom}
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Clear delivered-since filter"
        onClick={() => update({ delivered_from: null })}
      >
        <X />
      </Button>
    </span>
  );
}
