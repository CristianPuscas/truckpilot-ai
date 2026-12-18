import { CalendarClock, Check } from "lucide-react";

import { PageHeader } from "@/components/shared/page-header";
import { Skeleton } from "@/components/ui/skeleton";

import { getNavItem } from "./nav-config";

/**
 * Honest placeholder for modules that ship in a later phase (plan §7, 1.13):
 * real route, real access control, no fake buttons.
 */
export function ModulePlaceholder({
  href,
  planned,
}: {
  href: string;
  /** What the module will do, shown as a short checklist. */
  planned: string[];
}) {
  const item = getNavItem(href);
  const Icon = item.icon;

  return (
    <>
      <PageHeader title={item.title} description={item.description} />
      <section className="overflow-hidden rounded-lg border bg-card shadow-xs">
        <div className="flex flex-col items-center gap-4 border-b px-6 py-14 text-center">
          <div className="relative">
            <div className="flex size-12 items-center justify-center rounded-xl bg-accent text-accent-foreground ring-1 ring-primary/15">
              <Icon className="size-6" aria-hidden />
            </div>
            <span className="absolute -right-2 -bottom-2 flex size-6 items-center justify-center rounded-full bg-card text-muted-foreground ring-1 ring-border">
              <CalendarClock className="size-3.5" aria-hidden />
            </span>
          </div>
          <div className="max-w-lg space-y-1.5">
            <p className="text-xs font-semibold tracking-wide text-primary uppercase">
              Scheduled for Phase {item.phase}
            </p>
            <h2 className="text-lg font-semibold tracking-tight">
              {item.title} isn’t available yet
            </h2>
            <p className="text-sm text-muted-foreground">
              This module is scheduled for Phase {item.phase} of the TruckPilot AI
              rollout. Nothing here is simulated — the page will show live data
              from the database once the module ships.
            </p>
          </div>
        </div>
        <div className="bg-muted/30 px-6 py-5">
          <p className="mb-3 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Planned in this module
          </p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {planned.map((p) => (
              <li key={p} className="flex items-start gap-2 text-sm text-foreground/80">
                <Check className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                {p}
              </li>
            ))}
          </ul>
        </div>
      </section>
    </>
  );
}

export function ModulePlaceholderSkeleton() {
  return (
    <div aria-busy aria-label="Loading">
      <div className="space-y-2 pb-6">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      <div className="rounded-lg border bg-card p-6 shadow-xs">
        <div className="flex flex-col items-center gap-3 py-8">
          <Skeleton className="size-12 rounded-xl" />
          <Skeleton className="h-3 w-32" />
          <Skeleton className="h-5 w-64" />
          <Skeleton className="h-4 w-96 max-w-full" />
        </div>
      </div>
    </div>
  );
}
