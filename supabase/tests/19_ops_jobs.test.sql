begin;
create extension if not exists pgtap with schema extensions;

-- Phase 7 operations helpers (20261226000500_ops_jobs.sql). Own fixtures, rolled back.

create function pg_temp.mk_user(p_id uuid, p_email text, p_role text default null)
returns uuid language plpgsql as $$
begin
  insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', p_id, 'authenticated', 'authenticated', p_email,
          case when p_role is null then '{}'::jsonb else jsonb_build_object('app_role', p_role) end,
          jsonb_build_object('full_name', 'Test ' || split_part(p_email, '@', 1)), now(), now());
  return p_id;
end $$;

create function pg_temp.as_user(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

create function pg_temp.as_anon() returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('role', 'anon', true);
end $$;

create function pg_temp.as_service() returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('role', 'service_role', true);
end $$;

create function pg_temp.as_postgres() returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
end $$;

create function pg_temp.snap(p_driver uuid, p_age interval, p_level public.hos_alert_level, p_vcount int default 0)
returns uuid language sql as $$
  insert into public.hos_calculations (driver_id, as_of, ruleset_version, input_hash, can_drive, alert_level,
                                       drive_remaining_min, shift_remaining_min, break_remaining_min,
                                       cycle_remaining_min, cycle_used_min, result, computed_at, violation_count)
  values (p_driver, now() - p_age, 'test', 'h' || gen_random_uuid(), true, p_level, 60, 60, 60, 600, 100, '{}',
          now() - p_age, p_vcount)
  returning id
$$;

select plan(33);

select pg_temp.mk_user('a7000000-0000-4000-8000-000000000001', 'p7.admin@tests.truckpilot.test', 'admin');
insert into public.drivers (id, driver_code, full_name, cdl_number, cdl_state, cdl_expires_on)
values ('d7000000-0000-4000-8000-000000000001', 'TST-P7-1', 'Phase Seven Driver One', 'TSTP70001', 'TX', current_date + 400),
       ('d7000000-0000-4000-8000-000000000002', 'TST-P7-2', 'Phase Seven Driver Two', 'TSTP70002', 'TX', current_date + 400),
       ('d7000000-0000-4000-8000-000000000003', 'TST-P7-3', 'Phase Seven Driver Three', 'TSTP70003', 'TX', current_date + 400);
update public.drivers set employment_status = 'inactive' where id = 'd7000000-0000-4000-8000-000000000003';

-- ---------------------------------------------------------------------------
-- Grants: service_role only
-- ---------------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.ops_job_begin(text, integer)', 'execute'), 'anon cannot run ops_job_begin');
select ok(not has_function_privilege('authenticated', 'public.ops_job_begin(text, integer)', 'execute'), 'authenticated cannot run ops_job_begin');
select ok(not has_function_privilege('authenticated', 'public.ops_job_finish(bigint, text, jsonb)', 'execute'), 'authenticated cannot run ops_job_finish');
select ok(not has_function_privilege('authenticated', 'public.ops_prune_hos_snapshots(integer, integer, integer)', 'execute'), 'authenticated cannot prune snapshots');
select ok(not has_function_privilege('authenticated', 'public.ops_orphan_storage_objects(integer, integer)', 'execute'), 'authenticated cannot list orphan objects');
select ok(not has_function_privilege('authenticated', 'public.ops_prune_ai_request_log(integer, integer)', 'execute'), 'authenticated cannot prune the AI log');
select ok(not has_function_privilege('authenticated', 'public.ops_hos_recheck_candidates(integer)', 'execute'), 'authenticated cannot list recheck candidates');
select ok(not has_function_privilege('anon', 'public.ops_prune_hos_snapshots(integer, integer, integer)', 'execute'), 'anon cannot prune snapshots');
select ok(has_function_privilege('service_role', 'public.ops_prune_hos_snapshots(integer, integer, integer)', 'execute'), 'service_role can prune snapshots');
select ok(has_function_privilege('service_role', 'public.ops_job_begin(text, integer)', 'execute'), 'service_role can begin a job');
select ok(not has_table_privilege('service_role', 'app.job_run_log', 'select'), 'job_run_log is not directly readable by service_role');
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'ops\_%' and p.prosecdef
      and coalesce(array_to_string(p.proconfig, ','), '') like '%search_path=""%'),
  6, 'all six ops_* functions are SECURITY DEFINER with an empty search_path');

select pg_temp.as_user('a7000000-0000-4000-8000-000000000001');
select throws_ok($$ select public.ops_job_begin('cron:test', 60) $$, '42501', null, 'an admin session cannot call ops_job_begin');
select pg_temp.as_anon();
select throws_ok($$ select public.ops_prune_hos_snapshots() $$, '42501', null, 'anon cannot call ops_prune_hos_snapshots');

-- ---------------------------------------------------------------------------
-- ops_job_begin / ops_job_finish
-- ---------------------------------------------------------------------------
select pg_temp.as_service();
create temp table t_run on commit drop as select public.ops_job_begin('cron:test', 60) as r;
grant select on t_run to service_role;
select is((select (r->>'claimed')::boolean from t_run), true, 'first begin claims the run');
select is((select (public.ops_job_begin('cron:test', 60)->>'claimed')::boolean), false, 'a second begin within the interval is not claimed');
select lives_ok($$ select public.ops_job_finish((select (r->>'run_id')::bigint from t_run), 'ok', '{"jobs":{}}') $$, 'finish records the run');
select throws_ok($$ select public.ops_job_finish(1, 'bogus', '{}') $$, '22023', null, 'finish rejects an unknown status');
select throws_ok($$ select public.ops_job_begin('Bad Name!', 60) $$, '22023', null, 'begin rejects an invalid job name');
select pg_temp.as_postgres();
select is((select status from app.job_run_log where id = (select (r->>'run_id')::bigint from t_run)), 'ok', 'run row closed as ok');
select ok((select duration_ms is not null and finished_at is not null from app.job_run_log
            where id = (select (r->>'run_id')::bigint from t_run)), 'run row has duration and finish time');
select is((select count(*)::int from app.job_run_log where job = 'cron:test' and status = 'skipped'), 1, 'the unclaimed call is logged as skipped');
-- a stale 'running' row is closed as failed by the next begin
insert into app.job_run_log (job, started_at) values ('cron:stale', now() - interval '2 hours');
select pg_temp.as_service();
select public.ops_job_begin('cron:stale', 60);
select pg_temp.as_postgres();
select is((select count(*)::int from app.job_run_log where job = 'cron:stale' and status = 'failed'), 1, 'a run stuck for > 1 h is closed as failed');

-- ---------------------------------------------------------------------------
-- ops_prune_hos_snapshots
-- ---------------------------------------------------------------------------
-- Isolation: snapshots already in the database (load-test / e2e data) must neither count
-- toward the prune results nor use up the per-call cap. Inside this rolled-back transaction
-- every non-fixture snapshot old enough to be prunable is moved to "now" (ineligible).
update public.hos_calculations set computed_at = now()
 where computed_at < now() - interval '7 days'
   and driver_id not in ('d7000000-0000-4000-8000-000000000001', 'd7000000-0000-4000-8000-000000000002',
                         'd7000000-0000-4000-8000-000000000003');
create temp table t_snap (label text, id uuid) on commit drop;
insert into t_snap values
  ('d1_old_ok',      pg_temp.snap('d7000000-0000-4000-8000-000000000001', interval '60 days', 'ok')),
  ('d1_old_warn',    pg_temp.snap('d7000000-0000-4000-8000-000000000001', interval '61 days', 'warning')),
  ('d1_ancient_warn',pg_temp.snap('d7000000-0000-4000-8000-000000000001', interval '500 days', 'warning')),
  ('d1_old_ref',     pg_temp.snap('d7000000-0000-4000-8000-000000000001', interval '62 days', 'ok')),
  ('d1_recent',      pg_temp.snap('d7000000-0000-4000-8000-000000000001', interval '5 days', 'ok')),
  ('d1_latest',      pg_temp.snap('d7000000-0000-4000-8000-000000000001', interval '1 hour', 'ok')),
  ('d2_only_old',    pg_temp.snap('d7000000-0000-4000-8000-000000000002', interval '90 days', 'ok'));
insert into public.violations (driver_id, rule, severity, source, occurred_at, description, hos_calculation_id)
values ('d7000000-0000-4000-8000-000000000001', 'other', 'low', 'manual', now() - interval '62 days', 'Test violation',
        (select id from t_snap where label = 'd1_old_ref'));
create temp table t_counts on commit drop as
  select (select count(*) from public.violations) as v, (select count(*) from public.audit_logs) as a;

select pg_temp.as_service();
select is(public.ops_prune_hos_snapshots(30, 400, 5000), 2, 'prunes the old ok snapshot and the ancient alert snapshot only');
select pg_temp.as_postgres();
select is((select array_agg(label order by label) from t_snap where exists (select 1 from public.hos_calculations h where h.id = t_snap.id)),
          array['d1_latest','d1_old_ref','d1_old_warn','d1_recent','d2_only_old'],
          'keeps latest per driver, recent, alert-level (< 400 d) and violation-referenced snapshots');
select is((select count(*) from public.violations), (select v from t_counts), 'violations untouched');
select is((select count(*) from public.audit_logs), (select a from t_counts), 'audit_logs untouched');
select pg_temp.as_service();
select is(public.ops_prune_hos_snapshots(1, 1, 5000), 1, 'alert retention never below keep-days: the 61-day warning goes; latest, referenced and 5-day-old stay');
select pg_temp.as_postgres();
select ok(exists (select 1 from public.hos_calculations where id = (select id from t_snap where label = 'd1_recent')),
          'a 5-day-old snapshot survives a keep_days below the 7-day floor');

-- ---------------------------------------------------------------------------
-- ops_hos_recheck_candidates: active drivers whose latest snapshot has violations
-- ---------------------------------------------------------------------------
-- Candidates come oldest first: 8 d 23 h keeps the fixtures ahead of other drivers' rows.
select pg_temp.snap('d7000000-0000-4000-8000-000000000002', interval '8 days 23 hours', 'violation', 2);
select pg_temp.snap('d7000000-0000-4000-8000-000000000003', interval '8 days 23 hours', 'violation', 1);
select pg_temp.as_service();
select is((select array_agg(driver_id::text) from public.ops_hos_recheck_candidates(1000)
            where driver_id::text like 'd7000000%'),
          array['d7000000-0000-4000-8000-000000000002'], 'only the active driver whose latest snapshot has violations');

-- ---------------------------------------------------------------------------
-- ops_orphan_storage_objects
-- ---------------------------------------------------------------------------
select pg_temp.as_postgres();
insert into storage.objects (bucket_id, name, created_at) values
  -- oldest first: a 20-year-old fixture is listed ahead of any other orphan in the bucket
  ('documents', 'drivers/d7000000-0000-4000-8000-000000000001/e7000000-0000-4000-8000-000000000001/orphan.pdf', now() - interval '20 years'),
  ('documents', 'drivers/d7000000-0000-4000-8000-000000000001/e7000000-0000-4000-8000-000000000002/young.pdf', now() - interval '2 hours');
select pg_temp.as_service();
select is((select array_agg(name) from public.ops_orphan_storage_objects(1, 1000) where name like '%/d7000000-%'),
          array['drivers/d7000000-0000-4000-8000-000000000001/e7000000-0000-4000-8000-000000000001/orphan.pdf'],
          'old object without a documents row is an orphan; a 2-hour-old one is not (24 h floor)');

-- ---------------------------------------------------------------------------
-- ops_prune_ai_request_log
-- ---------------------------------------------------------------------------
select pg_temp.as_postgres();
insert into public.ai_request_log (user_id, created_at) values
  ('a7000000-0000-4000-8000-000000000001', now() - interval '3 days'),
  ('a7000000-0000-4000-8000-000000000001', now() - interval '10 minutes');
select pg_temp.as_service();
select is(public.ops_prune_ai_request_log(24, 100000) >= 1, true, 'old AI log rows are pruned');
select pg_temp.as_postgres();
select is((select count(*)::int from public.ai_request_log where user_id = 'a7000000-0000-4000-8000-000000000001'), 1,
          'rows inside the window are kept');

select * from finish();
rollback;
