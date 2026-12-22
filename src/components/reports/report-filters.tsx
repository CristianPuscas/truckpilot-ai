import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { addDays } from "@/domain/compliance/expiry";
import type { ReportRange } from "@/lib/validation/reports";
import { cn } from "@/lib/utils";

const PRESETS = [7, 30, 90] as const;

/**
 * From/to filter as a plain GET form (works without JavaScript). The server
 * validates the values with zod (lib/validation/reports.ts); an invalid range
 * shows `error` and falls back to the default range.
 */
export function ReportFilters({
  basePath,
  range,
  today,
  maxDays,
  timeZone,
  error,
}: {
  basePath: string;
  range: ReportRange;
  today: string;
  maxDays: number;
  timeZone: string;
  error: string | null;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-xl border bg-card p-3 shadow-xs">
      <div className="flex flex-wrap items-end gap-3">
        <form method="get" action={basePath} className="flex flex-wrap items-end gap-2" aria-label="Report date range">
          <div className="flex flex-col gap-1">
            <Label htmlFor="report-from" className="text-xs">
              From
            </Label>
            <Input id="report-from" name="from" type="date" defaultValue={range.from} required className="h-8 w-40" />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="report-to" className="text-xs">
              To
            </Label>
            <Input id="report-to" name="to" type="date" defaultValue={range.to} required className="h-8 w-40" />
          </div>
          <Button type="submit" size="sm" className="h-8">
            Apply
          </Button>
        </form>
        <nav aria-label="Quick ranges" className="flex flex-wrap items-center gap-1">
          {PRESETS.filter((d) => d <= maxDays).map((d) => {
            const from = addDays(today, -(d - 1));
            const active = range.from === from && range.to === today;
            return (
              <Button key={d} asChild variant={active ? "secondary" : "ghost"} size="sm" className={cn("h-8", active && "font-semibold")}>
                <Link href={`${basePath}?from=${from}&to=${today}`} aria-current={active ? "true" : undefined}>
                  Last {d} days
                </Link>
              </Button>
            );
          })}
        </nav>
        <p className="ml-auto text-xs text-muted-foreground">
          Local dates in {timeZone} · up to {maxDays} days
        </p>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive" data-testid="report-range-error">
          {error}. Showing the default range instead.
        </p>
      ) : null}
    </div>
  );
}
