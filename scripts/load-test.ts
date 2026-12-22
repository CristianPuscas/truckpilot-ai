/**
 * LOCAL load test (ARCHITECTURE_PLAN §7 PHASE 7: dashboard with 500 drivers and 90
 * days of events, target p95 < 1.5 s). Run against a production build:
 *
 *   npx tsx scripts/load-test-data.ts --create          # synthetic data (local only)
 *   npm run build && npx next start -p 4320              # in another shell, CRON_SECRET set
 *   NO_PROXY=127.0.0.1,localhost npx tsx scripts/load-test.ts --base http://127.0.0.1:4320 \
 *       [--iterations 30] [--concurrency 3] [--out results.json]
 *   npx tsx scripts/load-test-data.ts --remove          # always clean up
 *
 * Phases:
 *   1. refresh  — GET /api/cron/hourly once (needs CRON_SECRET; measures the cron path),
 *                 then recompute the remaining stale snapshots directly (same core code).
 *   2. pages    — signed-in GETs of /dashboard and /hos (full body), p50/p95/max.
 *   3. rpc      — get_dashboard_stats, report_hos_usage (30 / 90 days) and
 *                 v_driver_hos_latest through PostgREST as the signed-in user.
 *   4. stale    — ages the synthetic drivers' latest snapshots by 20 minutes and times
 *                 /dashboard while it recomputes stale drivers inline (worst case).
 *   5. queries  — pg_stat_statements top statements for phases 2–4 and auto_explain
 *                 plans (EXPLAIN ANALYZE of nested statements) for the slowest RPCs.
 *
 * Signs in as LOADTEST_EMAIL (default demo.admin@truckpilot-demo.test) with
 * DEMO_USER_PASSWORD from .env.local; the password is never printed. Refuses
 * non-localhost targets (app, Supabase and database).
 */
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";

import { createServerClient } from "@supabase/ssr";

import { ensureFreshSnapshots } from "../src/server/services/hos-core";

import { createScriptAdminClient, loadEnv, main, requireEnv } from "./_lib";
import { assertLocalTargets, isLocalUrl, LOADTEST_CODE_PREFIX, psql } from "./load-test-data";

type Stats = { n: number; ok: number; p50: number; p95: number; max: number; mean: number; bytes?: number };

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
}

function stats(samples: number[], ok: number, bytes?: number): Stats {
  const s = [...samples].sort((a, b) => a - b);
  const pct = (p: number) => (s.length ? s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]! : NaN);
  const round = (x: number) => Math.round(x);
  return {
    n: s.length,
    ok,
    p50: round(pct(0.5)),
    p95: round(pct(0.95)),
    max: round(s.at(-1) ?? NaN),
    mean: round(s.reduce((a, b) => a + b, 0) / (s.length || 1)),
    ...(bytes !== undefined ? { bytes } : {}),
  };
}

async function measure(
  iterations: number,
  concurrency: number,
  fn: () => Promise<{ ok: boolean; bytes?: number }>,
): Promise<Stats> {
  const samples: number[] = [];
  let ok = 0;
  let bytes = 0;
  let next = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < iterations) {
        next += 1;
        const t0 = performance.now();
        const r = await fn().catch(() => ({ ok: false, bytes: 0 }));
        samples.push(performance.now() - t0);
        if (r.ok) ok += 1;
        bytes = r.bytes ?? bytes;
      }
    }),
  );
  return stats(samples, ok, bytes || undefined);
}

/** Signs in through @supabase/ssr so the cookies are exactly what the app expects. */
async function signIn(supabaseUrl: string, publishableKey: string, email: string, password: string) {
  const jar = new Map<string, string>();
  const client = createServerClient(supabaseUrl, publishableKey, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (cookies) => {
        for (const c of cookies) {
          if (c.value) jar.set(c.name, c.value);
          else jar.delete(c.name);
        }
      },
    },
  });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw new Error(`Sign-in failed for ${email}: ${error?.message ?? "no session"}`);
  const cookie = [...jar].map(([n, v]) => `${n}=${v}`).join("; ");
  return { client, cookie, userId: data.user.id };
}

void main(async () => {
  loadEnv();
  const dbUrl = assertLocalTargets();
  const base = arg("--base", "http://127.0.0.1:4320").replace(/\/+$/, "");
  if (!isLocalUrl(base)) throw new Error("Refusing: --base must be a localhost URL.");
  const iterations = Number(arg("--iterations", "30"));
  const concurrency = Number(arg("--concurrency", "3"));
  const out = arg("--out", "");
  const email = process.env.LOADTEST_EMAIL || "demo.admin@truckpilot-demo.test";
  const password = requireEnv("DEMO_USER_PASSWORD");
  const supabaseUrl = requireEnv("NEXT_PUBLIC_SUPABASE_URL");
  const publishableKey = requireEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY");

  const counts = JSON.parse(
    psql(
      dbUrl,
      `select json_build_object('drivers', (select count(*) from public.drivers where employment_status = 'active'),
        'synthetic', (select count(*) from public.drivers where driver_code like '${LOADTEST_CODE_PREFIX}%'),
        'events', (select count(*) from public.duty_status_events),
        'snapshots', (select count(*) from public.hos_calculations))`,
    ).trim(),
  );
  console.log("dataset", counts);
  const results: Record<string, unknown> = { dataset: counts, iterations, concurrency };

  // 1. refresh ----------------------------------------------------------------
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    const t0 = performance.now();
    const res = await fetch(`${base}/api/cron/hourly`, { headers: { authorization: `Bearer ${cronSecret}` } });
    const body = (await res.json().catch(() => ({}))) as { status?: string; jobs?: Record<string, unknown> };
    results.cronHourly = { http: res.status, ms: Math.round(performance.now() - t0), status: body.status, jobs: body.jobs };
    console.log("cron hourly", results.cronHourly);
  } else {
    console.log("cron hourly skipped (CRON_SECRET not set in this shell)");
  }
  const { client: admin } = createScriptAdminClient();
  let refreshed = 0;
  const tRefresh = performance.now();
  for (let round = 0; round < 10; round += 1) {
    const r = await ensureFreshSnapshots(admin, { maxAgeMinutes: 30, limit: 200, nowMs: Date.now() });
    refreshed += r.computed;
    if (r.failed.length) console.warn(`refresh: ${r.failed.length} failures, first: ${r.failed[0]?.error}`);
    if (r.stale === 0 || r.computed === 0) break;
  }
  const refreshMs = performance.now() - tRefresh;
  results.directRefresh = { computed: refreshed, ms: Math.round(refreshMs), perDriverMs: refreshed ? Math.round(refreshMs / refreshed) : null };
  console.log("direct refresh", results.directRefresh);

  // 2–4 with pg_stat_statements reset --------------------------------------------
  psql(dbUrl, "select pg_stat_statements_reset();");
  const session = await signIn(supabaseUrl, publishableKey, email, password);

  // A 200 is not enough: error.tsx pages ("… could not be loaded") and failed streamed
  // sections (React's data-dgst error template) also answer 200. Each page must render its
  // real content: the /hos board needs at least one driver row with an engine data-as-of.
  const ERROR_MARKERS = ["Something went wrong", "could not be loaded", "couldn't load", "Couldn't load", "data-dgst="];
  const REQUIRED: Record<string, RegExp[]> = {
    "/dashboard": [/Total drivers/, /Drivers right now/],
    "/hos": [/data-testid="hos-board-driver"[^>]*data-as-of="\d{4}-/],
  };
  const page = (path: string) => async () => {
    const res = await fetch(`${base}${path}`, { headers: { cookie: session.cookie }, redirect: "manual" });
    const text = await res.text();
    const ok =
      res.status === 200 &&
      !ERROR_MARKERS.some((m) => text.includes(m)) &&
      (REQUIRED[path] ?? []).every((re) => re.test(text));
    return { ok, bytes: text.length };
  };
  for (const p of ["/dashboard", "/hos"]) await page(p)(); // warm-up (compile caches, connections)
  const pages = {
    dashboard: await measure(iterations, concurrency, page("/dashboard")),
    hos: await measure(Math.max(5, Math.floor(iterations / 2)), concurrency, page("/hos")),
  };
  results.pages = pages;
  console.log("pages", pages);

  const today = new Date();
  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  const daysAgo = (n: number) => ymd(new Date(today.getTime() - n * 86_400_000));
  const rpcCall = (fn: () => PromiseLike<{ error: unknown }>) => async () => {
    const { error } = await fn();
    return { ok: !error };
  };
  const sb = session.client;
  const rpc = {
    get_dashboard_stats: await measure(iterations, concurrency, rpcCall(() => sb.rpc("get_dashboard_stats", { p_scope: "all" }))),
    report_hos_usage_30d: await measure(10, 2, rpcCall(() => sb.rpc("report_hos_usage", { p_from: daysAgo(29), p_to: ymd(today) }))),
    report_hos_usage_90d: await measure(5, 1, rpcCall(() => sb.rpc("report_hos_usage", { p_from: daysAgo(89), p_to: ymd(today) }))),
    v_driver_hos_latest: await measure(10, 2, rpcCall(() => sb.from("v_driver_hos_latest").select("driver_id, alert_level, computed_at"))),
  };
  results.rpc = rpc;
  console.log("rpc", rpc);

  // 4. stale dashboard (inline recompute of up to 100 drivers) -----------------
  const staleSamples: number[] = [];
  for (let i = 0; i < 3; i += 1) {
    psql(
      dbUrl,
      `update public.hos_calculations h set computed_at = h.computed_at - interval '20 minutes'
        where h.id in (select distinct on (driver_id) id from public.hos_calculations
                        where driver_id in (select id from public.drivers where driver_code like '${LOADTEST_CODE_PREFIX}%')
                        order by driver_id, computed_at desc);`,
    );
    const t0 = performance.now();
    await page("/dashboard")();
    staleSamples.push(performance.now() - t0);
  }
  results.staleDashboard = stats(staleSamples, staleSamples.length);
  console.log("stale dashboard (recomputes up to 100 drivers inline)", results.staleDashboard);
  // Bring snapshots back to fresh for anything that follows.
  await ensureFreshSnapshots(admin, { maxAgeMinutes: 15, limit: 1000, nowMs: Date.now() });

  // 5. top statements + plans --------------------------------------------------
  const top = psql(
    dbUrl,
    `select json_agg(t) from (
       select calls, round(total_exec_time)::int as total_ms, round(mean_exec_time::numeric, 1) as mean_ms,
              round(max_exec_time::numeric, 1) as max_ms, rows,
              left(regexp_replace(query, '\\s+', ' ', 'g'), 220) as query
         from extensions.pg_stat_statements
        where dbid = (select oid from pg_database where datname = current_database())
          and query not ilike '%pg_stat_statements%'
        order by total_exec_time desc limit 12) t;`,
  ).trim();
  results.topStatements = JSON.parse(top || "[]");
  console.log("top statements by total time");
  for (const s of results.topStatements as { calls: number; total_ms: number; mean_ms: number; max_ms: number; query: string }[]) {
    console.log(`  ${String(s.total_ms).padStart(7)} ms total  ${String(s.mean_ms).padStart(7)} ms mean  ${String(s.calls).padStart(5)} calls  ${s.query}`);
  }

  // auto_explain reports plans as LOG messages (stderr) when client_min_messages = log.
  const plans: Record<string, string> = {};
  for (const [label, sql] of [
    ["get_dashboard_stats", "select public.get_dashboard_stats('all') is not null"],
    ["report_hos_usage_90d", `select count(*) from public.report_hos_usage('${daysAgo(89)}', '${ymd(today)}')`],
    ["v_driver_hos_latest", "select count(*) from public.v_driver_hos_latest"],
  ] as const) {
    plans[label] = explainWithStderr(dbUrl, session.userId, sql);
  }
  results.plans = plans;
  for (const [label, plan] of Object.entries(plans)) {
    console.log(`\n=== auto_explain: ${label} (statements >= 25 ms) ===\n${plan.slice(0, 6000)}`);
  }

  if (out) {
    writeFileSync(out, JSON.stringify(results, null, 2));
    console.log(`\nresults written to ${out}`);
  }
});

/** Runs the statement as the signed-in user's role with auto_explain and returns the LOG output. */
function explainWithStderr(dbUrl: string, userId: string, sql: string): string {
  // auto_explain is preloaded on Supabase Postgres (shared_preload_libraries); LOAD is not allowed.
  const script = `set auto_explain.log_min_duration = 25;
set auto_explain.log_analyze = on;
set auto_explain.log_buffers = on;
set auto_explain.log_nested_statements = on;
set client_min_messages = log;
begin;
select set_config('request.jwt.claims', json_build_object('sub', '${userId}', 'role', 'authenticated')::text, true);
set local role authenticated;
${sql};
rollback;`;
  const res = spawnSync("psql", [dbUrl, "-X", "-q", "-At", "-f", "-"], { input: script, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  return (res.stderr || "")
    .split("\n")
    .filter((l) => !/^psql:<stdin>:\d+: LOG: {2}duration: [\d.]+ ms {2}statement:/.test(l))
    .join("\n")
    .replace(/psql:<stdin>:\d+: /g, "");
}
