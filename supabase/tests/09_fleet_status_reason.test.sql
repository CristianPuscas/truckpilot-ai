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


-- Write outcome with the CURRENT role, always rolled back:
--   'ok' (rows written), 'none' (0 rows: RLS filtered), 'denied' (42501).
create function pg_temp.try_write(p_sql text) returns text language plpgsql as $$
declare n integer;
begin
  begin
    execute p_sql;
    get diagnostics n = row_count;
    raise exception using errcode = 'P0099', message = n::text;
  exception
    when sqlstate 'P0099' then return case when sqlerrm::int > 0 then 'ok' else 'none' end;
    when insufficient_privilege then return 'denied';
  end;
end $$;

-- 09_fleet_status_reason (Phase 2): trucks/trailers carry the latest status reason and
-- change time (status_reason ≤ 500 chars, status_changed_at). They follow the table RLS:
-- every staff role reads them (dispatchers included), fleet.write (admin, dispatcher)
-- writes them, safety and inactive users cannot.
select plan(18);

select pg_temp.mk_user('a0000000-0000-4000-8000-000000000001', 'p2sr.admin@tests.truckpilot.test', 'admin');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000002', 'p2sr.dispatcher@tests.truckpilot.test', 'dispatcher');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000003', 'p2sr.safety@tests.truckpilot.test', 'safety');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000004', 'p2sr.inactive@tests.truckpilot.test', 'admin', false);

-- Columns (4)
select has_column('public', 'trucks', 'status_reason', 'trucks.status_reason exists');
select has_column('public', 'trucks', 'status_changed_at', 'trucks.status_changed_at exists');
select has_column('public', 'trailers', 'status_reason', 'trailers.status_reason exists');
select has_column('public', 'trailers', 'status_changed_at', 'trailers.status_changed_at exists');

-- Fixture (as postgres)
insert into public.trucks (id, unit_number, status, status_reason, status_changed_at)
values ('c0000000-0000-4000-8000-000000000101', 'TST-SR-T1', 'in_shop', 'Brake job', now());
insert into public.trailers (id, unit_number, status, status_reason, status_changed_at)
values ('e0000000-0000-4000-8000-000000000101', 'TST-SR-R1', 'out_of_service', 'Failed inspection', now());

-- Length check (2)
select throws_ok($$update public.trucks set status_reason = repeat('x', 501) where id = 'c0000000-0000-4000-8000-000000000101'$$,
                 '23514', null, 'trucks.status_reason longer than 500 characters is rejected');
select throws_ok($$update public.trailers set status_reason = repeat('x', 501) where id = 'e0000000-0000-4000-8000-000000000101'$$,
                 '23514', null, 'trailers.status_reason longer than 500 characters is rejected');

-- Read: every active staff role sees the reason (6)
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select is((select status_reason from public.trucks where id = 'c0000000-0000-4000-8000-000000000101'), 'Brake job', 'dispatcher reads trucks.status_reason');
select is((select status_reason from public.trailers where id = 'e0000000-0000-4000-8000-000000000101'), 'Failed inspection', 'dispatcher reads trailers.status_reason');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select is((select status_reason from public.trucks where id = 'c0000000-0000-4000-8000-000000000101'), 'Brake job', 'safety reads trucks.status_reason');
select isnt((select status_changed_at from public.trucks where id = 'c0000000-0000-4000-8000-000000000101'), null, 'safety reads trucks.status_changed_at');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000004');
select is(pg_temp.visible($$select status_reason from public.trucks where id = 'c0000000-0000-4000-8000-000000000101'$$), 0::bigint, 'inactive user cannot read trucks');
select pg_temp.as_anon();
select throws_ok($$select status_reason from public.trucks$$, '42501', null, 'anon cannot read trucks');

-- Write: fleet.write (admin, dispatcher) only (6)
create temp table sr (tbl text, stmt text, primary key (tbl));
insert into sr values
  ('trucks',   $$update public.trucks set status = 'active', status_reason = 'Back from shop', status_changed_at = now() where id = 'c0000000-0000-4000-8000-000000000101'$$),
  ('trailers', $$update public.trailers set status = 'active', status_reason = 'Repaired', status_changed_at = now() where id = 'e0000000-0000-4000-8000-000000000101'$$);
grant select on sr to public;

select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select is(pg_temp.try_write(stmt), 'ok', format('dispatcher writes %s status reason', tbl)) from sr order by tbl;
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select isnt(pg_temp.try_write(stmt), 'ok', format('safety cannot write %s status reason', tbl)) from sr order by tbl;
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select is(pg_temp.try_write(stmt), 'ok', format('admin writes %s status reason', tbl)) from sr order by tbl;

select pg_temp.as_postgres();
select * from finish();
rollback;
