/**
 * Tiny scripted stand-in for the Supabase client used by the jobs tests: rpc()
 * handlers by name, a chainable from() whose terminal result comes from a handler,
 * and storage.from(bucket).remove(paths). Test-only.
 */
type Result = { data: unknown; error: { message: string; code?: string } | null };

export type MockDb = {
  client: never;
  rpcCalls: { name: string; args: Record<string, unknown> }[];
  queries: { table: string; ops: { op: string; args: unknown[] }[] }[];
  removed: string[][];
};

export function mockDb(opts: {
  rpc?: Record<string, (args: Record<string, unknown>, call: number) => Result>;
  from?: (table: string, ops: { op: string; args: unknown[] }[]) => Result;
  remove?: (paths: string[]) => Result;
}): MockDb {
  const db: MockDb = { client: undefined as never, rpcCalls: [], queries: [], removed: [] };
  const counts: Record<string, number> = {};

  const chain = (table: string) => {
    const ops: { op: string; args: unknown[] }[] = [];
    db.queries.push({ table, ops });
    const handler: ProxyHandler<object> = {
      get(_t, prop) {
        if (prop === "then") {
          const result = opts.from ? opts.from(table, ops) : { data: null, error: null };
          return (resolve: (r: Result) => unknown, reject?: (e: unknown) => unknown) =>
            Promise.resolve(result).then(resolve, reject);
        }
        return (...args: unknown[]) => {
          ops.push({ op: String(prop), args });
          return proxy;
        };
      },
    };
    const proxy: object = new Proxy({}, handler);
    return proxy;
  };

  const client = {
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      db.rpcCalls.push({ name, args });
      counts[name] = (counts[name] ?? 0) + 1;
      const h = opts.rpc?.[name];
      if (!h) return { data: null, error: { message: `unexpected rpc ${name}` } };
      return h(args, counts[name]);
    },
    from: (table: string) => chain(table),
    storage: {
      from: () => ({
        remove: async (paths: string[]) => {
          db.removed.push(paths);
          return opts.remove ? opts.remove(paths) : { data: paths.map((name) => ({ name })), error: null };
        },
      }),
    },
  };
  db.client = client as never;
  return db;
}

export const PATH_A = "drivers/d0000000-0000-4000-8000-000000000001/e0000000-0000-4000-8000-000000000001/a.pdf";
export const PATH_B = "loads/d0000000-0000-4000-8000-000000000002/e0000000-0000-4000-8000-000000000002/b.pdf";
