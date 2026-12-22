"use client";

import { Check, PlusCircle } from "lucide-react";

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
import { Separator } from "@/components/ui/separator";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/utils";

import { useTableUrl } from "./use-table-url";

export type FacetedFilterConfig = {
  /** URL search param key, e.g. "status". */
  param: string;
  title: string;
  options: Array<{ value: string; label: string; count?: number }>;
};

export function DataTableFacetedFilter({ param: paramKey, title, options }: FacetedFilterConfig) {
  const { searchParams, update } = useTableUrl();
  const t = useT("common");
  const selected = new Set(
    (searchParams.get(paramKey) ?? "").split(",").filter(Boolean),
  );

  function toggle(value: string) {
    const next = new Set(selected);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    update({ [paramKey]: next.size ? Array.from(next).join(",") : null });
  }

  const selectedOptions = options.filter((o) => selected.has(o.value));

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 border-dashed bg-card">
          <PlusCircle aria-hidden />
          {title}
          {selectedOptions.length ? (
            <>
              <Separator orientation="vertical" className="mx-1 h-4" />
              {selectedOptions.length > 2 ? (
                <span className="rounded-sm bg-secondary px-1 text-xs font-normal">
                  {t("table.selected", { count: selectedOptions.length })}
                </span>
              ) : (
                selectedOptions.map((o) => (
                  <span
                    key={o.value}
                    className="rounded-sm bg-secondary px-1 text-xs font-normal"
                  >
                    {o.label}
                  </span>
                ))
              )}
            </>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-56 p-0" align="start">
        <Command>
          <CommandInput placeholder={title} />
          <CommandList>
            <CommandEmpty>{t("table.noOptions")}</CommandEmpty>
            <CommandGroup>
              {options.map((option) => {
                const isSelected = selected.has(option.value);
                return (
                  <CommandItem
                    key={option.value}
                    value={option.label}
                    onSelect={() => toggle(option.value)}
                  >
                    <span
                      className={cn(
                        "flex size-4 items-center justify-center rounded-sm border",
                        isSelected
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-input",
                      )}
                    >
                      {isSelected ? <Check className="size-3" aria-hidden /> : null}
                    </span>
                    <span className="flex-1">{option.label}</span>
                    {option.count !== undefined ? (
                      <span className="font-mono text-xs text-muted-foreground tabular-nums">
                        {option.count}
                      </span>
                    ) : null}
                  </CommandItem>
                );
              })}
            </CommandGroup>
            {selected.size ? (
              <>
                <CommandSeparator />
                <CommandGroup>
                  <CommandItem
                    onSelect={() => update({ [paramKey]: null })}
                    className="justify-center text-center"
                  >
                    {t("actions.clear")}
                  </CommandItem>
                </CommandGroup>
              </>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
