import { Container, Truck } from "lucide-react";
import Link from "next/link";

import { cn } from "@/lib/utils";
import type { FleetTab } from "@/lib/validation/fleet";

/** Trucks | Trailers switch driven by `?tab=` (links, so filters reset per tab). */
export function FleetTabs({ active, counts }: { active: FleetTab; counts: { trucks: number; trailers: number } }) {
  const tabs = [
    { value: "trucks" as const, label: "Trucks", href: "/trucks", icon: Truck, count: counts.trucks },
    { value: "trailers" as const, label: "Trailers", href: "/trucks?tab=trailers", icon: Container, count: counts.trailers },
  ];
  return (
    <nav aria-label="Fleet sections" className="inline-flex h-9 w-fit items-center self-start rounded-lg bg-muted p-[3px] text-muted-foreground">
      {tabs.map(({ value, label, href, icon: Icon, count }) => {
        const isActive = value === active;
        return (
          <Link
            key={value}
            href={href}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              "inline-flex h-full items-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap transition-colors",
              isActive ? "bg-background text-foreground shadow-sm" : "hover:text-foreground",
            )}
          >
            <Icon className="size-4" aria-hidden />
            {label}
            <span
              className={cn(
                "rounded px-1.5 text-xs tabular-nums",
                isActive ? "bg-muted text-muted-foreground" : "bg-background/60",
              )}
            >
              {count}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
