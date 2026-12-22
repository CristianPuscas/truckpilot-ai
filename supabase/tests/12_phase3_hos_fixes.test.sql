begin;
create extension if not exists pgtap with schema extensions;

create function pg_temp.mk_user(p_id uuid, p_email text, p_role text default null, p_active boolean default true)
returns uuid language plpgsql as $$
begin
  insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', p_id, 'authenticated', 'authenticated', p_email,
          case when p_role is null then '{}'::jsonb else jsonb_build_object('app_role', p_role) end,
          jsonb_build_object('full_name', 'Test ' || split_part(p_email, '@', 1)), now(), now());
  if not p_active then
    update public.profiles set is_active = false where id = p_id;
  end if;
  return p_id;
end $$;

-- Act as a signed-in user (PostgREST-style): role authenticated + JWT claims.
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

-- Back to the test runner (postgres), no JWT.
create function pg_temp.as_postgres() returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
end $$;

-- Rows affected by a statement, executed with the CURRENT role (RLS applies).
create function pg_temp.affected(p_sql text) returns integer language plpgsql as $$
declare n integer;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end $$;

-- Rows visible with the CURRENT role.
create function pg_temp.visible(p_sql text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute 'select count(*) from (' || p_sql || ') q' into n;
  return n;
end $$;


-- 12_phase3_hos_fixes: superseded engine violations are closed and never counted as open
-- (violations_superseded_not_open, get_dashboard_stats.open_violations), the migration left
-- no superseded row open, duty_event_corrections.cancelled_at, duty_correction.requested audit.
select plan(14);

select pg_temp.mk_user('a1200000-0000-4000-8000-000000000001', 'p3f.admin@tests.truckpilot.test', 'admin');
select pg_temp.mk_user('a1200000-0000-4000-8000-000000000002', 'p3f.dispatcher@tests.truckpilot.test', 'dispatcher');

insert into public.drivers (id, driver_code, full_name, cdl_number, cdl_state, cdl_expires_on, dispatcher_id)
values ('d1200000-0000-4000-8000-000000000001', 'TST-P3F-1', 'Phase Three Fix Driver', 'TSTP3F001', 'TX', current_date + 400,
        'a1200000-0000-4000-8000-000000000002');
insert into public.duty_status_events (id, driver_id, status, started_at, origin)
values ('f1200000-0000-4000-8000-000000000001', 'd1200000-0000-4000-8000-000000000001', 'driving', now() - interval '5 hours', 'manual');

-- ---------------------------------------------------------------------------
-- Superseded engine violations
-- ---------------------------------------------------------------------------
select is((select count(*)::int from public.violations
            where source = 'hos_engine' and status in ('open','under_review')
              and coalesce(details ->> 'superseded_by_recalc', 'false') = 'true'),
          0, 'no superseded engine violation is open (migration closed them)');

select pg_temp.as_user('a1200000-0000-4000-8000-000000000001');
create temp table stats_before as select (public.get_dashboard_stats('all') ->> 'open_violations')::int as n;
select pg_temp.as_postgres();

select pg_temp.as_service();
select throws_ok($$insert into public.violations (driver_id, rule, severity, status, source, occurred_at, ended_at,
                                                  over_by_min, hos_ruleset_version, description, details)
                   values ('d1200000-0000-4000-8000-000000000001', 'hos_11_hour_driving', 'low', 'open', 'hos_engine',
                           now() - interval '3 hours', now() - interval '2 hours', 60, 'test', 'superseded but open',
                           '{"superseded_by_recalc": true}')$$,
                 '23514', null, 'an open engine violation cannot carry superseded_by_recalc');
select lives_ok($$insert into public.violations (id, driver_id, rule, severity, status, source, occurred_at, ended_at,
                                                 over_by_min, hos_ruleset_version, description, details)
                  values ('e1200000-0000-4000-8000-000000000001', 'd1200000-0000-4000-8000-000000000001', 'hos_11_hour_driving',
                          'medium', 'open', 'hos_engine', now() - interval '3 hours', now() - interval '2 hours', 60,
                          'test', 'engine violation', '{"superseded_by_recalc": false}'),
                         ('e1200000-0000-4000-8000-000000000002', 'd1200000-0000-4000-8000-000000000001', 'hos_30_min_break',
                          'medium', 'open', 'hos_engine', now() - interval '3 hours', now() - interval '2 hours', 30,
                          'test', 'engine violation 2', '{}')$$,
                'the service role records engine violations');
select throws_ok($$update public.violations set details = details || '{"superseded_by_recalc": true}'
                    where id = 'e1200000-0000-4000-8000-000000000001'$$,
                 '23514', null, 'flagging superseded without closing is refused');
select lives_ok($$update public.violations
                     set status = 'resolved',
                         resolution_note = 'Auto-resolved: the HOS engine no longer detects this violation.',
                         details = details || '{"superseded_by_recalc": true, "resolution": "superseded_by_recalc"}'
                   where id = 'e1200000-0000-4000-8000-000000000001'$$,
                'the service closes a superseded violation as resolved with a note');
select pg_temp.as_postgres();
select ok((select resolved_at is not null from public.violations where id = 'e1200000-0000-4000-8000-000000000001'),
          'resolved_at is stamped');
select ok(exists (select 1 from public.audit_logs
                   where table_name = 'violations' and record_id = 'e1200000-0000-4000-8000-000000000001'
                     and action = 'update' and 'status' = any (changed_fields)),
          'closing the violation is audited');

select pg_temp.as_user('a1200000-0000-4000-8000-000000000001');
select is((public.get_dashboard_stats('all') ->> 'open_violations')::int, (select n from stats_before) + 1,
          'open_violations counts the open engine violation but not the superseded (resolved) one');
select pg_temp.as_postgres();

-- ---------------------------------------------------------------------------
-- Corrections: duty_correction.requested audit + cancelled_at
-- ---------------------------------------------------------------------------
select pg_temp.as_user('a1200000-0000-4000-8000-000000000002');
select lives_ok($$insert into public.duty_event_corrections (id, driver_id, kind, target_event_id, proposed_status, proposed_started_at, reason)
                  values ('c1200000-0000-4000-8000-000000000001', 'd1200000-0000-4000-8000-000000000001', 'edit',
                          'f1200000-0000-4000-8000-000000000001', 'on_duty_not_driving', now() - interval '5 hours',
                          'Driver was fueling, not driving')$$,
                'dispatcher requests a correction');
select pg_temp.as_postgres();
select results_eq($$select action, actor_id, context ->> 'kind' from public.audit_logs
                     where record_id = 'c1200000-0000-4000-8000-000000000001' and action = 'duty_correction.requested'$$,
                  $$values ('duty_correction.requested'::text, 'a1200000-0000-4000-8000-000000000002'::uuid, 'edit'::text)$$,
                  'a request writes a duty_correction.requested audit entry with the requester');
select is((select cancelled_at from public.duty_event_corrections where id = 'c1200000-0000-4000-8000-000000000001'),
          null, 'a pending request has no cancelled_at');

select pg_temp.as_user('a1200000-0000-4000-8000-000000000002');
select lives_ok($$select public.cancel_duty_correction('c1200000-0000-4000-8000-000000000001')$$, 'requester cancels');
select pg_temp.as_postgres();
select ok((select status = 'cancelled' and cancelled_at is not null and cancelled_at <= now()
             from public.duty_event_corrections where id = 'c1200000-0000-4000-8000-000000000001'),
          'cancelling stamps cancelled_at');
select throws_ok($$insert into public.duty_event_corrections (driver_id, kind, target_event_id, reason, status, requested_by)
                   values ('d1200000-0000-4000-8000-000000000001', 'void', 'f1200000-0000-4000-8000-000000000001',
                           'cancelled without a time', 'cancelled', 'a1200000-0000-4000-8000-000000000002')$$,
                 '23514', null, 'a cancelled correction must have cancelled_at');

select * from finish();
rollback;
