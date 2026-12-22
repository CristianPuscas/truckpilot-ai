"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";

import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

import type { HosDriverOption } from "./types";

/** Driver selector that writes `?driver=<id>` (cycle calculator). Dispatchers see their drivers first. */
export function DriverPicker({
  drivers,
  value,
  groupMine,
  className,
}: {
  drivers: HosDriverOption[];
  value: string | null;
  /** Dispatcher: "My drivers" / "Other drivers" groups. */
  groupMine: boolean;
  className?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();

  function change(id: string) {
    const next = new URLSearchParams(searchParams.toString());
    next.set("driver", id);
    startTransition(() => router.push(`${pathname}?${next.toString()}`, { scroll: false }));
  }

  const groups = groupMine
    ? [
        { label: "My drivers", items: drivers.filter((d) => d.mine) },
        { label: "Other drivers", items: drivers.filter((d) => !d.mine) },
      ].filter((g) => g.items.length > 0)
    : [{ label: "Drivers", items: drivers }];

  return (
    <Select value={value ?? undefined} onValueChange={change}>
      <SelectTrigger id="cycle-driver" aria-label="Driver" className={cn("w-72 bg-card", pending && "opacity-70", className)}>
        <SelectValue placeholder="Choose a driver…" />
      </SelectTrigger>
      <SelectContent>
        {groups.map((g) => (
          <SelectGroup key={g.label}>
            <SelectLabel>{g.label}</SelectLabel>
            {g.items.map((d) => (
              <SelectItem key={d.id} value={d.id}>
                {d.fullName} <span className="font-mono text-xs text-muted-foreground">{d.driverCode}</span>
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}
