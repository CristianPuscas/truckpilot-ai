"use client";

import { Check, ChevronsUpDown, Globe } from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/** The usual US home-terminal zones, shown first. */
const COMMON_US = [
  { id: "America/New_York", label: "Eastern" },
  { id: "America/Chicago", label: "Central" },
  { id: "America/Denver", label: "Mountain" },
  { id: "America/Phoenix", label: "Arizona (no DST)" },
  { id: "America/Los_Angeles", label: "Pacific" },
  { id: "America/Anchorage", label: "Alaska" },
  { id: "Pacific/Honolulu", label: "Hawaii" },
];

function offsetLabel(tz: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "shortOffset" }).formatToParts(
      new Date(),
    );
    return parts.find((p) => p.type === "timeZoneName")?.value ?? "";
  } catch {
    return "";
  }
}

function allZones(): string[] {
  return typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : COMMON_US.map((z) => z.id);
}

export function TimezoneCombobox({
  id,
  value,
  onChange,
  invalid,
}: {
  id?: string;
  value: string;
  onChange: (tz: string) => void;
  invalid?: boolean;
}) {
  const [open, setOpen] = useState(false);

  const groups = useMemo(() => {
    const byRegion = new Map<string, string[]>();
    for (const tz of allZones()) {
      const region = tz.includes("/") ? tz.split("/")[0]! : "Other";
      if (!byRegion.has(region)) byRegion.set(region, []);
      byRegion.get(region)!.push(tz);
    }
    const order = ["America", "Pacific", "Europe", "Asia", "Africa", "Atlantic", "Australia", "Indian", "Antarctica", "Arctic", "Etc", "Other"];
    return [...byRegion.entries()].sort(([a], [b]) => {
      const ia = order.indexOf(a);
      const ib = order.indexOf(b);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.localeCompare(b);
    });
  }, []);

  const offset = value ? offsetLabel(value) : "";

  function select(tz: string) {
    onChange(tz);
    setOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-invalid={invalid}
          className="w-full justify-between font-normal"
        >
          <span className="flex min-w-0 items-center gap-2">
            <Globe className="text-muted-foreground" aria-hidden />
            <span className="truncate">{value || "Select a timezone"}</span>
            {offset ? <span className="text-xs text-muted-foreground tabular-nums">{offset}</span> : null}
          </span>
          <ChevronsUpDown className="text-muted-foreground" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-72 p-0" align="start">
        <Command>
          <CommandInput placeholder="Search timezones…" />
          <CommandList className="max-h-72">
            <CommandEmpty>No timezone found.</CommandEmpty>
            <CommandGroup heading="Common US timezones">
              {COMMON_US.map((z) => (
                <CommandItem key={`common-${z.id}`} value={`${z.id} ${z.label} us`} onSelect={() => select(z.id)}>
                  <Check className={cn(value === z.id ? "opacity-100" : "opacity-0")} aria-hidden />
                  <span className="flex-1">
                    {z.label} <span className="text-muted-foreground">· {z.id}</span>
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandSeparator />
            {groups.map(([region, zones]) => (
              <CommandGroup key={region} heading={region}>
                {zones.map((tz) => (
                  <CommandItem key={tz} value={tz} onSelect={() => select(tz)}>
                    <Check className={cn(value === tz ? "opacity-100" : "opacity-0")} aria-hidden />
                    <span className="flex-1 truncate">{tz.replaceAll("_", " ")}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
