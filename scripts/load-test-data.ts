/**
 * SYNTHETIC load-test data for the LOCAL Supabase stack only (ARCHITECTURE_PLAN §7
 * PHASE 7: "500 drivers and 90 days of events").
 *
 *   npx tsx scripts/load-test-data.ts --create [--drivers 500] [--days 90]
 *   npx tsx scripts/load-test-data.ts --remove
 *   npx tsx scripts/load-test-data.ts --status
 *
 * Everything it creates is labelled: driver codes `LOADTEST-0001…`, names
 * "Synthetic Loadtest Driver 0001", CDL numbers `LOADTEST0001` (fictitious), notes
 * "SYNTHETIC LOAD-TEST DATA …". Duty events follow a compliant 5-on / 2-off pattern
 * (8 h driving, 9.5 h on duty per shift, 34 h+ weekend restart), and a synthetic
 * snapshot history (every 6 h for the whole period, ~5 % warning level) fills
 * hos_calculations the way months of dashboard/cron refreshes would.
 *
 * Refuses to run unless BOTH the Supabase URL and the database URL point at
 * localhost, and never when NODE_ENV=production or VERCEL_ENV is set. Rows are
 * written over a direct Postgres connection (psql) as the local superuser with
 * triggers disabled (session_replication_role = replica) so 200k events load in
 * seconds without audit noise; --remove deletes exactly the labelled rows plus
 * what the app derived from them (snapshots, violations, notifications, audit rows)
 * and verifies nothing referencing them is left.
 */
import { spawnSync } from "node:child_process";

import { loadEnv, main } from "./_lib";

export const LOADTEST_CODE_PREFIX = "LOADTEST-";
export const LOADTEST_NOTE = "SYNTHETIC LOAD-TEST DATA — fictitious, remove with scripts/load-test-data.ts --remove";
const DEFAULT_DB_URL = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function isLocalUrl(url: string): boolean {
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Throws unless every target is local. Returns the database URL to use. */
export function assertLocalTargets(): string {
  if (process.env.NODE_ENV === "production" || process.env.VERCEL_ENV) {
    throw new Error("Refusing: NODE_ENV=production / VERCEL_ENV is set. Load-test data is local-only.");
  }
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  if (!isLocalUrl(supabaseUrl)) {
    throw new Error("Refusing: NEXT_PUBLIC_SUPABASE_URL is not a localhost URL. Load-test data is local-only.");
  }
  const dbUrl = process.env.LOADTEST_DB_URL || DEFAULT_DB_URL;
  if (!isLocalUrl(dbUrl)) throw new Error("Refusing: LOADTEST_DB_URL is not a localhost URL.");
  return dbUrl;
}

/** Runs SQL through psql (ON_ERROR_STOP); returns stdout. */
export function psql(dbUrl: string, sql: string, opts: { quiet?: boolean } = {}): string {
  const res = spawnSync("psql", [dbUrl, "-X", "-v", "ON_ERROR_STOP=1", "-At", ...(opts.quiet ? ["-q"] : []), "-f", "-"], {
    input: sql,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, PGCONNECT_TIMEOUT: "10" },
  });
  if (res.error) throw new Error(`psql not runnable: ${res.error.message}`);
  if (res.status !== 0) throw new Error(`psql failed:\n${res.stderr.trim()}`);
  return res.stdout;
}

const LT_DRIVERS = `select id from public.drivers where driver_code like '${LOADTEST_CODE_PREFIX}%' and notes like 'SYNTHETIC LOAD-TEST DATA%'`;

export function createSql(drivers: number, days: number): string {
  return `
begin;
set local session_replication_role = replica;

insert into public.drivers (driver_code, full_name, cdl_number, cdl_state, cdl_class, cdl_expires_on,
                            medical_card_expires_on, employment_status, hire_date, timezone, notes,
                            created_at, updated_at)
select '${LOADTEST_CODE_PREFIX}' || lpad(i::text, 4, '0'),
       'Synthetic Loadtest Driver ' || lpad(i::text, 4, '0'),
       'LOADTEST' || lpad(i::text, 4, '0'), 'TX', 'A',
       current_date + 3650, current_date + 3650, 'active', current_date - 400,
       (array['America/Chicago','America/New_York','America/Denver','America/Los_Angeles'])[1 + i % 4],
       '${LOADTEST_NOTE}',
       now() - make_interval(days => ${days + 10}), now() - make_interval(days => ${days + 10})
  from generate_series(1, ${drivers}) i;

create temp table lt on commit drop as
  select id, row_number() over (order by driver_code) as idx from public.drivers
   where driver_code like '${LOADTEST_CODE_PREFIX}%' and notes like 'SYNTHETIC LOAD-TEST DATA%';

-- 5 working days / 2 consecutive days off per week (staggered per driver), shift start
-- 10:00–17:00 UTC; every event is in the past.
insert into public.duty_status_events (driver_id, status, started_at, origin, created_at)
select lt.id, s.status::public.duty_status, t.ts, 'eld_import', t.ts
  from lt
 cross join generate_series(0, ${days}) as day
 cross join (values (0.0, 'on_duty_not_driving'), (0.5, 'driving'), (4.5, 'off_duty'),
                    (5.0, 'driving'), (9.0, 'on_duty_not_driving'), (9.5, 'off_duty')) as s(h, status)
 cross join lateral (
   select date_trunc('day', now()) - make_interval(days => day)
          + make_interval(hours => 10 + (lt.idx % 8)::int) + make_interval(mins => (s.h * 60)::int) as ts
 ) t
 where ((day + lt.idx) % 7) not in (0, 1)
   and t.ts <= now() - interval '5 minutes';

-- Snapshot history: every 6 hours over the period (~5 % warning level).
insert into public.hos_calculations (driver_id, computed_at, as_of, ruleset_version, input_hash, can_drive,
                                     alert_level, drive_remaining_min, shift_remaining_min, break_remaining_min,
                                     cycle_remaining_min, cycle_used_min, violation_count, result)
select lt.id, t, t, 'loadtest-synthetic', 'loadtest-' || md5(lt.id::text || t::text), true,
       case when random() < 0.05 then 'warning' else 'ok' end::public.hos_alert_level,
       300, 400, 240, 2400, 1800, 0, '{"synthetic": true}'::jsonb
  from lt
 cross join generate_series(now() - make_interval(days => ${days}), now() - interval '6 hours', interval '6 hours') t;

commit;
analyze public.drivers;
analyze public.duty_status_events;
analyze public.hos_calculations;
`;
}

export const REMOVE_SQL = `
begin;
create temp table lt_d on commit drop as ${LT_DRIVERS};
create temp table lt_v on commit drop as
  select v.id from public.violations v where v.driver_id in (select id from lt_d);

set local session_replication_role = replica;
delete from public.notifications n
 where n.entity_id in (select id from lt_d union all select id from lt_v)
    or exists (select 1 from lt_d where n.link_path like '%' || lt_d.id::text || '%');
delete from public.audit_logs a
 where a.record_id in (select id::text from lt_d union all select id::text from lt_v);
delete from public.violations where id in (select id from lt_v);
delete from public.hos_calculations where driver_id in (select id from lt_d);
delete from public.duty_status_events where driver_id in (select id from lt_d);

-- Drivers with triggers back on: foreign keys are enforced, so anything still
-- referencing a synthetic driver makes this fail (and the transaction roll back).
set local session_replication_role = origin;
delete from public.drivers where id in (select id from lt_d);
set local session_replication_role = replica;
delete from public.audit_logs a where a.table_name = 'drivers' and a.record_id in (select id::text from lt_d);
select count(*) from lt_d;
commit;
analyze public.drivers;
analyze public.duty_status_events;
analyze public.hos_calculations;
`;

export const STATUS_SQL = `
with d as (${LT_DRIVERS})
select json_build_object(
  'drivers', (select count(*) from d),
  'events', (select count(*) from public.duty_status_events where driver_id in (select id from d)),
  'snapshots', (select count(*) from public.hos_calculations where driver_id in (select id from d)),
  'violations', (select count(*) from public.violations where driver_id in (select id from d)),
  'all_drivers', (select count(*) from public.drivers),
  'all_events', (select count(*) from public.duty_status_events),
  'all_snapshots', (select count(*) from public.hos_calculations));
`;

function intArg(name: string, fallback: number, max: number): number {
  const i = process.argv.indexOf(name);
  if (i < 0) return fallback;
  const n = Number(process.argv[i + 1]);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${name} must be an integer 1..${max}`);
  return n;
}

if (require.main === module) {
  void main(async () => {
    loadEnv();
    const dbUrl = assertLocalTargets();
    if (process.argv.includes("--create")) {
      const existing = JSON.parse(psql(dbUrl, STATUS_SQL).trim()) as { drivers: number };
      if (existing.drivers > 0) throw new Error(`${existing.drivers} synthetic drivers already exist. Run --remove first.`);
      const drivers = intArg("--drivers", 500, 2000);
      const days = intArg("--days", 90, 400);
      const t0 = Date.now();
      psql(dbUrl, createSql(drivers, days), { quiet: true });
      console.log(`✓ created synthetic data in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
      console.log(psql(dbUrl, STATUS_SQL).trim());
    } else if (process.argv.includes("--remove")) {
      const out = psql(dbUrl, REMOVE_SQL, { quiet: true }).trim();
      console.log(`✓ removed ${out.split("\n").pop()} synthetic drivers and everything derived from them`);
      console.log(psql(dbUrl, STATUS_SQL).trim());
    } else if (process.argv.includes("--status")) {
      console.log(psql(dbUrl, STATUS_SQL).trim());
    } else {
      console.log("Usage: npx tsx scripts/load-test-data.ts --create [--drivers 500] [--days 90] | --remove | --status");
      process.exitCode = 2;
    }
  });
}
