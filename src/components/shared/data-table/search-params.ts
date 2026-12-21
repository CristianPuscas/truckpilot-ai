import { z } from "zod";

/**
 * URL-driven table state (§6.4): `q`, `page`, `pageSize`, `sort`, plus one
 * comma-separated param per faceted filter. Isomorphic — parse in the page
 * (server) and write from the toolbar (client).
 */

export const DEFAULT_PAGE_SIZE = 25;
export const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

export type SortState = { id: string; desc: boolean };

export type TableParams<F extends string = string> = {
  q: string;
  page: number;
  pageSize: number;
  sort: SortState | null;
  filters: Record<F, string[]>;
};

type RawSearchParams = Record<string, string | string[] | undefined>;

export type TableParamsConfig<F extends string> = {
  /** Column ids that may be sorted. Anything else is ignored. */
  sortable?: readonly string[];
  defaultSort?: SortState | null;
  /** Allowed values per filter key. Unknown values are dropped. */
  filters?: Record<F, readonly string[]>;
  defaultPageSize?: number;
};

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const pageSchema = z.coerce.number().int().min(1).max(10_000).catch(1);

export function parseSort(value: string | undefined, sortable: readonly string[]): SortState | null {
  if (!value) return null;
  const desc = value.startsWith("-");
  const id = desc ? value.slice(1) : value;
  return sortable.includes(id) ? { id, desc } : null;
}

export function serializeSort(sort: SortState | null): string | null {
  if (!sort) return null;
  return sort.desc ? `-${sort.id}` : sort.id;
}

export function parseTableParams<F extends string = never>(
  raw: RawSearchParams,
  config: TableParamsConfig<F> = {},
): TableParams<F> {
  const defaultPageSize = config.defaultPageSize ?? DEFAULT_PAGE_SIZE;
  const q = (first(raw.q) ?? "").trim().slice(0, 100);
  const page = pageSchema.parse(first(raw.page) ?? 1);
  const sizeRaw = Number(first(raw.pageSize));
  const pageSize = (PAGE_SIZE_OPTIONS as readonly number[]).includes(sizeRaw)
    ? sizeRaw
    : defaultPageSize;
  const sort =
    parseSort(first(raw.sort), config.sortable ?? []) ?? config.defaultSort ?? null;

  const filters = {} as Record<F, string[]>;
  for (const key of Object.keys(config.filters ?? {}) as F[]) {
    const allowed = config.filters![key];
    const values = (first(raw[key]) ?? "")
      .split(",")
      .map((v) => v.trim())
      .filter((v) => v && allowed.includes(v));
    filters[key] = Array.from(new Set(values));
  }

  return { q, page, pageSize, sort, filters };
}

/** Inclusive PostgREST `range(from, to)` for a page. */
export function pageRange(page: number, pageSize: number): [number, number] {
  const from = (Math.max(1, page) - 1) * pageSize;
  return [from, from + pageSize - 1];
}

export function pageCount(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(Math.max(0, total) / pageSize));
}
