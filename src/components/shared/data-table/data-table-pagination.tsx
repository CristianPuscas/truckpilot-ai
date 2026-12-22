"use client";

import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { useFormatter, useT } from "@/i18n/client";

import { PAGE_SIZE_OPTIONS, pageCount } from "./search-params";
import { useTableUrl } from "./use-table-url";

type DataTablePaginationProps = {
  page: number;
  pageSize: number;
  total: number;
};

export function DataTablePagination({ page, pageSize, total }: DataTablePaginationProps) {
  const { update, isPending } = useTableUrl();
  const t = useT("common");
  const format = useFormatter();
  const pages = pageCount(total, pageSize);
  const current = Math.min(page, pages);
  const from = total === 0 ? 0 : (current - 1) * pageSize + 1;
  const to = Math.min(total, current * pageSize);

  const go = (p: number) => update({ page: p <= 1 ? null : String(p) });

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-1 text-sm text-muted-foreground">
      <div className="tabular-nums">
        {total === 0
          ? t("table.noRows")
          : t("table.range", { from: format.number(from), to: format.number(to), total: format.number(total) })}
      </div>
      <div className="flex items-center gap-4">
        <div className="flex items-center gap-2">
          <span className="hidden whitespace-nowrap sm:inline">{t("table.rowsPerPage")}</span>
          <Select
            value={String(pageSize)}
            onValueChange={(v) => update({ pageSize: v === "25" ? null : v })}
          >
            <SelectTrigger size="sm" className="h-8 w-[72px] bg-card" aria-label={t("table.rowsPerPage")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {PAGE_SIZE_OPTIONS.map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {n}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <span className="whitespace-nowrap tabular-nums">{t("table.page", { page: current, pages })}</span>
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon-sm" className="bg-card" disabled={current <= 1 || isPending} onClick={() => go(1)} aria-label={t("table.firstPage")}>
            <ChevronsLeft />
          </Button>
          <Button variant="outline" size="icon-sm" className="bg-card" disabled={current <= 1 || isPending} onClick={() => go(current - 1)} aria-label={t("table.previousPage")}>
            <ChevronLeft />
          </Button>
          <Button variant="outline" size="icon-sm" className="bg-card" disabled={current >= pages || isPending} onClick={() => go(current + 1)} aria-label={t("table.nextPage")}>
            <ChevronRight />
          </Button>
          <Button variant="outline" size="icon-sm" className="bg-card" disabled={current >= pages || isPending} onClick={() => go(pages)} aria-label={t("table.lastPage")}>
            <ChevronsRight />
          </Button>
        </div>
      </div>
    </div>
  );
}
