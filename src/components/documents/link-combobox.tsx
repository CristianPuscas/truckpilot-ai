"use client";

import { Check, ChevronsUpDown, X } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

import type { LinkOption } from "./types";

/** Searchable single-select for a driver / load / truck / trailer link (clearable). */
export function LinkCombobox({
  id,
  value,
  onChange,
  options,
  placeholder,
  searchPlaceholder,
  emptyLabel,
  disabled,
  invalid,
  loading,
}: {
  id: string;
  value: string | null;
  onChange: (id: string | null) => void;
  options: LinkOption[];
  placeholder: string;
  searchPlaceholder: string;
  emptyLabel: string;
  disabled?: boolean;
  invalid?: boolean;
  loading?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const selected = value ? options.find((o) => o.id === value) : undefined;

  return (
    <div className="flex items-center gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            aria-invalid={invalid}
            disabled={disabled}
            className="min-w-0 flex-1 justify-between font-normal"
          >
            <span className={cn("truncate", !selected && "text-muted-foreground")}>
              {selected ? (
                <>
                  {selected.label}
                  {selected.detail ? <span className="text-muted-foreground"> · {selected.detail}</span> : null}
                </>
              ) : loading ? (
                "Loading…"
              ) : (
                placeholder
              )}
            </span>
            <ChevronsUpDown className="text-muted-foreground" aria-hidden />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-(--radix-popover-trigger-width) min-w-64 p-0" align="start">
          <Command>
            <CommandInput placeholder={searchPlaceholder} />
            <CommandList className="max-h-64">
              <CommandEmpty>{emptyLabel}</CommandEmpty>
              <CommandGroup>
                {options.map((o) => (
                  <CommandItem
                    key={o.id}
                    value={`${o.label} ${o.detail ?? ""} ${o.id}`}
                    onSelect={() => {
                      onChange(o.id);
                      setOpen(false);
                    }}
                  >
                    <Check className={cn(value === o.id ? "opacity-100" : "opacity-0")} aria-hidden />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate">
                        {o.label}
                        {o.inactive ? <span className="text-xs text-muted-foreground"> (inactive)</span> : null}
                      </span>
                      {o.detail ? <span className="truncate text-xs text-muted-foreground">{o.detail}</span> : null}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {value && !disabled ? (
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Clear" onClick={() => onChange(null)}>
          <X aria-hidden />
        </Button>
      ) : null}
    </div>
  );
}
