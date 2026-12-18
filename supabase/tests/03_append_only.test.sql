begin;
create extension if not exists pgtap with schema extensions;

-- ---------------------------------------------------------------------------
-- Test helpers (session-local; everything is rolled back at the end).
-- Tests use their own fixtures with fixed UUIDs and never depend on seed data.
-- ---------------------------------------------------------------------------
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


-- 03_append_only: duty_status_events, audit_logs, load_status_history and
-- safety_review_notes cannot be updated/deleted/truncated by ANY role
-- (incl. service_role and postgres). Duty-event insert rules, corrections and the
-- effective view.
select plan(35);

select pg_temp.mk_user('a0000000-0000-4000-8000-000000000001', 'ao.admin@tests.truckpilot.test', 'admin');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000002', 'ao.dispatcher@tests.truckpilot.test', 'dispatcher');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000003', 'ao.safety@tests.truckpilot.test', 'safety');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000005', 'ao.safety2@tests.truckpilot.test', 'safety');

insert into public.drivers (id, driver_code, full_name, cdl_number, cdl_state, cdl_expires_on)
values ('d0000000-0000-4000-8000-000000000001', 'TST-AO-1', 'Append Only Driver', 'TSTAO0001', 'TX', current_date + 400);
insert into public.duty_status_events (id, driver_id, status, started_at, origin)
values ('f0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', 'driving', now() - interval '3 hours', 'manual');
insert into public.loads (id, broker_name, pickup_address, pickup_city, pickup_state, pickup_at,
                          delivery_address, delivery_city, delivery_state, delivery_at, rate_cents)
values ('b0000000-0000-4000-8000-000000000001', 'Test Broker', '1 Test St', 'Testville', 'TX', now() + interval '1 day',
        '2 Test St', 'Testtown', 'TX', now() + interval '2 days', 100000);
insert into public.safety_reviews (id, review_type, title, opened_by)
values ('50000000-0000-4000-8000-000000000001', 'log_review', 'Test review', 'a0000000-0000-4000-8000-000000000003');
insert into public.safety_review_notes (review_id, author_id, body)
values ('50000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000003', 'Test note');

-- postgres (migration owner)
select throws_ok($$update public.duty_status_events set status = 'off_duty' where id = 'f0000000-0000-4000-8000-000000000001'$$,
                 '42501', null, 'postgres: duty event UPDATE blocked');
select throws_ok($$delete from public.duty_status_events where id = 'f0000000-0000-4000-8000-000000000001'$$,
                 '42501', null, 'postgres: duty event DELETE blocked');
select throws_ok('truncate public.duty_status_events cascade', '42501', null, 'postgres: duty events TRUNCATE blocked');
select throws_ok($$update public.audit_logs set action = 'x'$$, '42501', null, 'postgres: audit_logs UPDATE blocked');
select throws_ok('delete from public.audit_logs', '42501', null, 'postgres: audit_logs DELETE blocked');
select throws_ok('truncate public.audit_logs', '42501', null, 'postgres: audit_logs TRUNCATE blocked');
select throws_ok($$update public.load_status_history set note = 'x'$$, '42501', null, 'postgres: load_status_history UPDATE blocked');
select throws_ok('delete from public.load_status_history', '42501', null, 'postgres: load_status_history DELETE blocked');
select throws_ok($$update public.safety_review_notes set body = 'x'$$, '42501', null, 'postgres: safety_review_notes UPDATE blocked');
select throws_ok('delete from public.safety_review_notes', '42501', null, 'postgres: safety_review_notes DELETE blocked');

-- service role (bypasses RLS, still blocked by triggers)
select pg_temp.as_service();
select throws_ok($$update public.duty_status_events set notes = 'x' where id = 'f0000000-0000-4000-8000-000000000001'$$,
                 '42501', null, 'service_role: duty event UPDATE blocked');
select throws_ok($$delete from public.duty_status_events where id = 'f0000000-0000-4000-8000-000000000001'$$,
                 '42501', null, 'service_role: duty event DELETE blocked');
select throws_ok($$update public.audit_logs set action = 'x'$$, '42501', null, 'service_role: audit_logs UPDATE blocked');
select throws_ok('delete from public.audit_logs', '42501', null, 'service_role: audit_logs DELETE blocked');

-- authenticated admin: no UPDATE/DELETE policies at all
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select is(pg_temp.affected($$update public.duty_status_events set notes = 'x'$$), 0, 'admin: duty events not updatable');
select is(pg_temp.affected('delete from public.duty_status_events'), 0, 'admin: duty events not deletable');
select throws_ok('truncate public.duty_status_events cascade', '42501', null, 'admin: no TRUNCATE privilege');
select throws_ok($$insert into public.audit_logs (action) values ('forged')$$, '42501', null, 'admin: cannot forge audit rows');

-- duty event INSERT rules
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select lives_ok($$insert into public.duty_status_events (id, driver_id, status, started_at, origin)
                  values ('f0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000001', 'off_duty', now() - interval '1 hour', 'manual')$$,
                'safety can insert a manual duty event');
select pg_temp.as_postgres();
select is((select created_by from public.duty_status_events where id = 'f0000000-0000-4000-8000-000000000002'),
          'a0000000-0000-4000-8000-000000000003'::uuid, 'created_by defaults to auth.uid()');
select ok(exists (select 1 from public.audit_logs where table_name = 'duty_status_events'
                   and record_id = 'f0000000-0000-4000-8000-000000000002'
                   and action = 'insert' and actor_id = 'a0000000-0000-4000-8000-000000000003'),
          'duty event insert is audited');

select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select throws_ok($$insert into public.duty_status_events (driver_id, status, started_at, origin, created_by)
                   values ('d0000000-0000-4000-8000-000000000001', 'off_duty', now() - interval '30 minutes', 'manual', 'a0000000-0000-4000-8000-000000000005')$$,
                 '42501', null, 'cannot insert an event on behalf of another user');
select throws_ok($$insert into public.duty_status_events (driver_id, status, started_at, origin)
                   values ('d0000000-0000-4000-8000-000000000001', 'off_duty', now() + interval '1 hour', 'manual')$$,
                 '23514', null, 'future-dated events are rejected');
select throws_ok($$insert into public.duty_status_events (driver_id, status, started_at, origin, correction_id)
                   values ('d0000000-0000-4000-8000-000000000001', 'off_duty', now() - interval '20 minutes', 'correction', gen_random_uuid())$$,
                 '42501', null, 'origin=correction cannot be inserted directly');
select throws_ok($$insert into public.duty_status_events (driver_id, status, started_at, origin, special_category)
                   values ('d0000000-0000-4000-8000-000000000001', 'driving', now() - interval '20 minutes', 'manual', 'yard_move')$$,
                 '23514', null, 'yard move must be on_duty_not_driving');

select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select throws_ok($$insert into public.duty_status_events (driver_id, status, started_at, origin)
                   values ('d0000000-0000-4000-8000-000000000001', 'off_duty', now() - interval '10 minutes', 'manual')$$,
                 '42501', null, 'dispatcher cannot insert duty events');

-- corrections: request, snapshot, supersede (as the Phase 3 RPC will), effective view
select lives_ok($$insert into public.duty_event_corrections (id, driver_id, kind, target_event_id, proposed_status, proposed_started_at, reason)
                  values ('c1000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', 'edit',
                          'f0000000-0000-4000-8000-000000000001', 'on_duty_not_driving', now() - interval '3 hours', 'Driver was fueling, not driving')$$,
                'any staff can request a correction');
select pg_temp.as_postgres();
select is((select original_snapshot ->> 'status' from public.duty_event_corrections where id = 'c1000000-0000-4000-8000-000000000001'),
          'driving', 'original_snapshot captured from the target event');
select throws_ok($$insert into public.duty_status_events (driver_id, status, started_at, origin, supersedes_event_id, correction_id)
                   values ('d0000000-0000-4000-8000-000000000001', 'on_duty_not_driving', now() - interval '3 hours', 'correction',
                           'f0000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001')$$,
                 '42501', null, 'even postgres cannot insert a correction event outside the review process');
select set_config('app.applying_correction', 'on', true);
insert into public.duty_status_events (id, driver_id, status, started_at, origin, supersedes_event_id, correction_id)
values ('f0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000001', 'on_duty_not_driving',
        now() - interval '3 hours', 'correction', 'f0000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001');
select set_config('app.applying_correction', 'off', true);
select is((select status::text from public.duty_status_events where id = 'f0000000-0000-4000-8000-000000000001'), 'driving',
          'original event row is untouched');
select results_eq($$select id from public.v_duty_events_effective where driver_id = 'd0000000-0000-4000-8000-000000000001' order by started_at$$,
                  $$values ('f0000000-0000-4000-8000-000000000003'::uuid), ('f0000000-0000-4000-8000-000000000002'::uuid)$$,
                  'effective view hides the superseded event');
select results_eq($$select superseded_by, is_effective from public.v_duty_events_history where id = 'f0000000-0000-4000-8000-000000000001'$$,
                  $$values ('f0000000-0000-4000-8000-000000000003'::uuid, false)$$,
                  'history view links original → superseding event');

-- the single allowed mutation: FK "on delete set null" of the author when a user is deleted
select lives_ok($$delete from auth.users where id = 'a0000000-0000-4000-8000-000000000005'$$,
                'deleting a user without authored history works');
insert into public.duty_status_events (id, driver_id, status, started_at, origin, created_by)
values ('f0000000-0000-4000-8000-000000000004', 'd0000000-0000-4000-8000-000000000001', 'sleeper_berth', now() - interval '5 minutes', 'manual',
        'a0000000-0000-4000-8000-000000000001');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000009', 'ao.admin2@tests.truckpilot.test', 'admin');
select lives_ok($$delete from auth.users where id = 'a0000000-0000-4000-8000-000000000001'$$,
                'deleting an event author nulls created_by instead of failing');
select is((select created_by from public.duty_status_events where id = 'f0000000-0000-4000-8000-000000000004'), null,
          'created_by is now null; nothing else changed');

select * from finish();
rollback;
