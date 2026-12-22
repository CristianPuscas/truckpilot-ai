"use client";

import { Search, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/utils";

import { DataTableFacetedFilter, type FacetedFilterConfig } from "./data-table-faceted-filter";
import { useTableUrl } from "./use-table-url";

type DataTableToolbarProps = {
  searchPlaceholder?: string;
  /** Omit to hide the search box. */
  searchable?: boolean;
  filters?: FacetedFilterConfig[];
  /** Right-aligned slot for real actions (e.g. "Add driver" when the role allows). */
  actions?: ReactNode;
  className?: string;
};

const SEARCH_DEBOUNCE_MS = 300;

export function DataTableToolbar({
  searchPlaceholder,
  searchable = true,
  filters = [],
  actions,
  className,
}: DataTableToolbarProps) {
  const { searchParams, update, isPending } = useTableUrl();
  const t = useT("common");
  const urlQuery = searchParams.get("q") ?? "";
  const [query, setQuery] = useState(urlQuery);
  const lastPushed = useRef(urlQuery);

  // Keep the input in sync when the URL changes from elsewhere (back button, clear).
  useEffect(() => {
    if (urlQuery !== lastPushed.current) {
      lastPushed.current = urlQuery;
      setQuery(urlQuery);
    }
  }, [urlQuery]);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed === lastPushed.current) return;
    const handle = window.setTimeout(() => {
      lastPushed.current = trimmed;
      update({ q: trimmed || null });
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [query, update]);

  const activeFilterKeys = filters.filter((f) => searchParams.get(f.param));
  const hasActive = Boolean(urlQuery) || activeFilterKeys.length > 0;

  function clearAll() {
    const changes: Record<string, null> = { q: null };
    for (const f of filters) changes[f.param] = null;
    lastPushed.current = "";
    setQuery("");
    update(changes);
  }

  return (
    <div
      className={cn("flex flex-wrap items-center gap-2", className)}
      data-pending={isPending || undefined}
    >
      {searchable ? (
        <InputGroup className="h-8 w-full bg-card sm:w-64">
          <InputGroupAddon>
            <Search aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={searchPlaceholder ?? t("table.searchPlaceholder")}
            aria-label={t("table.search")}
          />
        </InputGroup>
      ) : null}
      {filters.map((filter) => (
        <DataTableFacetedFilter key={filter.param} {...filter} />
      ))}
      {hasActive ? (
        <Button variant="ghost" size="sm" onClick={clearAll}>
          {t("table.clearFilters")}
          <X aria-hidden />
        </Button>
      ) : null}
      {actions ? <div className="ml-auto flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}
