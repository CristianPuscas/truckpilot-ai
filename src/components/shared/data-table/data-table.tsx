"use client";

import { ArrowDown, ArrowUp, ChevronsUpDown, MoreHorizontal, SearchX } from "lucide-react";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/utils";

import { EmptyState } from "../empty-state";
import { DataTablePagination } from "./data-table-pagination";
import { serializeSort, type SortState } from "./search-params";
import { useTableUrl } from "./use-table-url";

/**
 * Column definition. Deliberately close to @tanstack/react-table's `ColumnDef`
 * (id / header / cell / enableSorting / meta) so the implementation can move to
 * TanStack Table without touching call sites.
 */
export type DataTableColumn<T> = {
  id: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  enableSorting?: boolean;
  align?: "left" | "right" | "center";
  /** Classes applied to both header and cells (width, visibility at breakpoints). */
  className?: string;
};

type DataTableProps<T> = {
  columns: DataTableColumn<T>[];
  data: T[];
  getRowId: (row: T) => string;
  /** Total rows matching the current filters (from `count: 'exact'`). */
  total: number;
  page: number;
  pageSize: number;
  sort: SortState | null;
  /** Row click navigates here (e.g. detail page). */
  getRowHref?: (row: T) => string | null;
  /** DropdownMenu items for a row; only real, permitted actions. */
  rowActions?: (row: T) => ReactNode;
  /** Shown when there is no data at all (no filters active). */
  emptyState?: ReactNode;
  /** Whether the current URL has search/filters applied (switches the empty state). */
  isFiltered?: boolean;
  /** Where "Clear filters" in the no-results state goes (default `?`). Use it to keep e.g. `?tab=`. */
  clearFiltersHref?: string;
  className?: string;
};

export function DataTable<T>({
  columns,
  data,
  getRowId,
  total,
  page,
  pageSize,
  sort,
  getRowHref,
  rowActions,
  emptyState,
  isFiltered = false,
  clearFiltersHref = "?",
  className,
}: DataTableProps<T>) {
  const router = useRouter();
  const t = useT("common");
  const { update, isPending } = useTableUrl();

  function toggleSort(id: string) {
    let next: SortState | null;
    if (!sort || sort.id !== id) next = { id, desc: false };
    else if (!sort.desc) next = { id, desc: true };
    else next = null;
    update({ sort: serializeSort(next) });
  }

  const colCount = columns.length + (rowActions ? 1 : 0);

  return (
    <div className={cn("flex flex-col gap-3", className)}>
      <div
        className={cn(
          "overflow-hidden rounded-lg border bg-card shadow-xs transition-opacity",
          isPending && "opacity-60",
        )}
      >
        <div className="max-h-[calc(100svh-16rem)] overflow-auto scrollbar-thin">
          <Table>
            <TableHeader className="sticky top-0 z-10 bg-muted/80 backdrop-blur supports-[backdrop-filter]:bg-muted/70">
              <TableRow className="hover:bg-transparent">
                {columns.map((col) => {
                  const sorted = sort?.id === col.id ? (sort.desc ? "desc" : "asc") : false;
                  return (
                    <TableHead
                      key={col.id}
                      aria-sort={
                        sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined
                      }
                      className={cn(
                        "h-9 text-xs font-medium text-muted-foreground",
                        col.align === "right" && "text-right",
                        col.align === "center" && "text-center",
                        col.className,
                      )}
                    >
                      {col.enableSorting ? (
                        <button
                          type="button"
                          onClick={() => toggleSort(col.id)}
                          className={cn(
                            "-mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 hover:bg-secondary hover:text-foreground",
                            sorted && "text-foreground",
                          )}
                        >
                          {col.header}
                          {sorted === "asc" ? (
                            <ArrowUp className="size-3" aria-hidden />
                          ) : sorted === "desc" ? (
                            <ArrowDown className="size-3" aria-hidden />
                          ) : (
                            <ChevronsUpDown className="size-3 opacity-50" aria-hidden />
                          )}
                        </button>
                      ) : (
                        col.header
                      )}
                    </TableHead>
                  );
                })}
                {rowActions ? <TableHead className="w-10" aria-label={t("table.actions")} /> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.length === 0 ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={colCount} className="p-0">
                    {isFiltered ? (
                      <EmptyState
                        icon={SearchX}
                        title={t("table.noResultsTitle")}
                        description={t("table.noResultsDescription")}
                        action={
                          <Button variant="outline" size="sm" onClick={() => router.replace(clearFiltersHref)}>
                            {t("table.clearFilters")}
                          </Button>
                        }
                      />
                    ) : (
                      (emptyState ?? <EmptyState title={t("table.emptyTitle")} />)
                    )}
                  </TableCell>
                </TableRow>
              ) : (
                data.map((row) => {
                  const href = getRowHref?.(row) ?? null;
                  return (
                    <TableRow
                      key={getRowId(row)}
                      className={cn(href && "cursor-pointer")}
                      onClick={
                        href
                          ? (e) => {
                              const target = e.target as HTMLElement;
                              if (target.closest("a,button,[role=menuitem],input")) return;
                              router.push(href);
                            }
                          : undefined
                      }
                    >
                      {columns.map((col) => (
                        <TableCell
                          key={col.id}
                          className={cn(
                            "py-2.5",
                            col.align === "right" && "text-right tabular-nums",
                            col.align === "center" && "text-center",
                            col.className,
                          )}
                        >
                          {col.cell(row)}
                        </TableCell>
                      ))}
                      {rowActions ? (
                        <TableCell className="py-1.5 text-right">
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon-sm" aria-label={t("table.rowActions")}>
                                <MoreHorizontal />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-44">
                              {rowActions(row)}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      ) : null}
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </div>
      {total > 0 ? <DataTablePagination page={page} pageSize={pageSize} total={total} /> : null}
    </div>
  );
}
