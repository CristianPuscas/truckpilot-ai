/**
 * Minimal in-memory stand-in for the Supabase JS client, covering exactly the
 * query-builder calls used by src/server/services/hos-core.ts. Test-only.
 */
type Row = Record<string, unknown>;
type Filter = (r: Row) => boolean;

export type FakeDb = {
  tables: Record<string, Row[]>;
  rpcCalls: { name: string; args: Record<string, unknown> }[];
  rpcHandlers: Record<string, (args: Record<string, unknown>, db: FakeDb) => unknown>;
  client: unknown;
};

let seq = 0;
const newId = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;

function cmp(a: unknown, b: unknown): number {
  const ta = typeof a === "string" && !Number.isNaN(Date.parse(a)) && /T/.test(a) ? Date.parse(a) : a;
  const tb = typeof b === "string" && !Number.isNaN(Date.parse(b)) && /T/.test(b) ? Date.parse(b) : b;
  if (ta === tb) return 0;
  if (ta === null || ta === undefined) return -1;
  if (tb === null || tb === undefined) return 1;
  return (ta as number) < (tb as number) ? -1 : 1;
}

class Query implements PromiseLike<{ data: unknown; error: unknown; count?: number | null }> {
  private filters: Filter[] = [];
  private orders: { col: string; asc: boolean }[] = [];
  private max: number | null = null;
  private mode: "select" | "insert" | "update" | "upsert" = "select";
  private payload: Row | Row[] | null = null;
  private singleMode: "one" | "maybe" | null = null;
  private head = false;
  private counted = false;
  private onConflict: string[] = [];

  constructor(
    private db: FakeDb,
    private table: string,
  ) {}

  select(_cols?: string, opts?: { count?: string; head?: boolean }) {
    if (opts?.head) this.head = true;
    if (opts?.count) this.counted = true;
    return this;
  }
  insert(rows: Row | Row[]) {
    this.mode = "insert";
    this.payload = rows;
    return this;
  }
  update(patch: Row) {
    this.mode = "update";
    this.payload = patch;
    return this;
  }
  upsert(row: Row, opts?: { onConflict?: string }) {
    this.mode = "upsert";
    this.payload = row;
    this.onConflict = (opts?.onConflict ?? "id").split(",");
    return this;
  }
  eq(col: string, v: unknown) {
    this.filters.push((r) => cmp(r[col], v) === 0);
    return this;
  }
  neq(col: string, v: unknown) {
    this.filters.push((r) => cmp(r[col], v) !== 0);
    return this;
  }
  gt(col: string, v: unknown) {
    this.filters.push((r) => cmp(r[col], v) > 0);
    return this;
  }
  gte(col: string, v: unknown) {
    this.filters.push((r) => cmp(r[col], v) >= 0);
    return this;
  }
  lt(col: string, v: unknown) {
    this.filters.push((r) => cmp(r[col], v) < 0);
    return this;
  }
  lte(col: string, v: unknown) {
    this.filters.push((r) => cmp(r[col], v) <= 0);
    return this;
  }
  in(col: string, vs: unknown[]) {
    this.filters.push((r) => vs.includes(r[col]));
    return this;
  }
  order(col: string, opts?: { ascending?: boolean }) {
    this.orders.push({ col, asc: opts?.ascending !== false });
    return this;
  }
  limit(n: number) {
    this.max = n;
    return this;
  }
  maybeSingle() {
    this.singleMode = "maybe";
    return this;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  then<T1 = any, T2 = never>(
    ok?: ((v: { data: unknown; error: unknown; count?: number | null }) => T1 | PromiseLike<T1>) | null,
    ko?: ((e: unknown) => T2 | PromiseLike<T2>) | null,
  ): PromiseLike<T1 | T2> {
    return Promise.resolve(this.run()).then(ok, ko);
  }
  single() {
    this.singleMode = "one";
    return this;
  }

  private rows(): Row[] {
    return (this.db.tables[this.table] ??= []);
  }

  private run(): { data: unknown; error: unknown; count?: number | null } {
    const all = this.rows();
    let out: Row[];
    if (this.mode === "insert") {
      const list = (Array.isArray(this.payload) ? this.payload : [this.payload!]).map((r) => ({ id: newId(), ...r }));
      all.push(...list);
      out = list;
    } else if (this.mode === "upsert") {
      const row = this.payload as Row;
      const found = all.find((r) => this.onConflict.every((k) => cmp(r[k], row[k]) === 0));
      if (found) {
        Object.assign(found, row);
        out = [found];
      } else {
        const created = { id: newId(), computed_at: new Date().toISOString(), ...row };
        all.push(created);
        out = [created];
      }
    } else if (this.mode === "update") {
      out = all.filter((r) => this.filters.every((f) => f(r)));
      for (const r of out) Object.assign(r, this.payload);
    } else {
      out = all.filter((r) => this.filters.every((f) => f(r)));
      for (const o of [...this.orders].reverse()) {
        out = [...out].sort((a, b) => (o.asc ? 1 : -1) * cmp(a[o.col], b[o.col]));
      }
      if (this.max !== null) out = out.slice(0, this.max);
    }
    const copy = out.map((r) => structuredClone(r));
    if (this.head) return { data: null, error: null, count: copy.length };
    if (this.singleMode === "maybe") return { data: copy[0] ?? null, error: null };
    if (this.singleMode === "one") {
      return copy.length === 1
        ? { data: copy[0], error: null }
        : { data: null, error: { code: "PGRST116", message: "not exactly one row" } };
    }
    return { data: copy, error: null, count: this.counted ? copy.length : null };
  }
}

export function createFakeDb(tables: Record<string, Row[]> = {}): FakeDb {
  const db: FakeDb = { tables, rpcCalls: [], rpcHandlers: {}, client: null };
  db.client = {
    from(table: string) {
      return new Query(db, table);
    },
    async rpc(name: string, args: Record<string, unknown>) {
      db.rpcCalls.push({ name, args });
      const h = db.rpcHandlers[name];
      if (!h) return { data: null, error: { message: `no rpc ${name}` } };
      return { data: h(args, db), error: null };
    },
  };
  return db;
}
