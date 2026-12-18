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


-- 02_settings: company_settings is readable by staff, updatable only by admin.
select plan(13);

select pg_temp.mk_user('a0000000-0000-4000-8000-000000000001', 's.admin@tests.truckpilot.test', 'admin');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000002', 's.dispatcher@tests.truckpilot.test', 'dispatcher');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000003', 's.safety@tests.truckpilot.test', 'safety');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000004', 's.inactive@tests.truckpilot.test', 'admin', false);
update public.company_settings set company_name = 'Settings Test Co' where id = 1;

select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select is(pg_temp.visible('select 1 from public.company_settings'), 1::bigint, 'dispatcher can read settings');
select is(pg_temp.affected($$update public.company_settings set company_name = 'Dispatcher Co'$$), 0, 'dispatcher cannot update settings');

select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select is(pg_temp.visible('select 1 from public.company_settings'), 1::bigint, 'safety can read settings');
select is(pg_temp.affected($$update public.company_settings set hos_cycle_rule = 'us_60_7'$$), 0, 'safety cannot update settings');

select pg_temp.as_user('a0000000-0000-4000-8000-000000000004');
select is(pg_temp.affected($$update public.company_settings set company_name = 'Inactive Co'$$), 0, 'inactive admin cannot update settings');

select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select is(pg_temp.affected($$update public.company_settings set company_name = 'Admin Co', home_terminal_timezone = 'America/Denver'$$), 1,
          'admin can update settings');
select throws_ok($$update public.company_settings set home_terminal_timezone = 'Mars/Olympus_Mons'$$, '23514', null,
                 'invalid IANA timezone is rejected');
select throws_ok($$update public.company_settings set hos_warn_drive_min = 9999$$, '23514', null, 'range checks apply');
select throws_ok($$insert into public.company_settings (id, company_name) values (1, 'Second')$$, '42501', null,
                 'nobody can insert a second settings row');
select is(pg_temp.affected('delete from public.company_settings'), 0, 'nobody can delete the settings row');

select pg_temp.as_postgres();
select results_eq($$select company_name, home_terminal_timezone, hos_cycle_rule::text, updated_by from public.company_settings$$,
                  $$values ('Admin Co', 'America/Denver', 'us_70_8', 'a0000000-0000-4000-8000-000000000001'::uuid)$$,
                  'only the admin change was applied; updated_by stamped');
select is((select count(*) from public.company_settings), 1::bigint, 'still exactly one settings row');

select pg_temp.as_anon();
select throws_ok('select * from public.company_settings', '42501', null, 'anon cannot read settings');
select pg_temp.as_postgres();

select * from finish();
rollback;
