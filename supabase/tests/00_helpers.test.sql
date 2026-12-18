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


-- 00_helpers: app.current_app_role / is_staff / has_role per role, inactive users,
-- missing role, and how auth.users rows become profiles.
select plan(29);

select pg_temp.mk_user('a0000000-0000-4000-8000-000000000001', 'h.admin@tests.truckpilot.test', 'admin');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000002', 'h.dispatcher@tests.truckpilot.test', 'dispatcher');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000003', 'h.safety@tests.truckpilot.test', 'safety');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000004', 'h.inactive@tests.truckpilot.test', 'safety', false);
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000005', 'h.norole@tests.truckpilot.test', null);
-- role only in user_metadata (user-editable) must be ignored
insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', 'a0000000-0000-4000-8000-000000000006', 'authenticated', 'authenticated',
        'h.sneaky@tests.truckpilot.test', '{}', '{"app_role":"admin","role":"admin","full_name":"Sneaky"}', now(), now());
-- bogus role value in app_metadata
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000007', 'h.bogus@tests.truckpilot.test', 'superuser');

-- profile creation from auth.users
select results_eq(
  $$select role::text, is_active, full_name, email::text from public.profiles where id = 'a0000000-0000-4000-8000-000000000001'$$,
  $$values ('admin', true, 'Test h.admin', 'h.admin@tests.truckpilot.test')$$,
  'auth user with app_metadata.app_role=admin gets an active admin profile');
select results_eq(
  $$select role::text, is_active from public.profiles where id = 'a0000000-0000-4000-8000-000000000005'$$,
  $$values ('dispatcher', false)$$,
  'auth user without a role gets an INACTIVE profile (zero access)');
select results_eq(
  $$select role::text, is_active, full_name from public.profiles where id = 'a0000000-0000-4000-8000-000000000006'$$,
  $$values ('dispatcher', false, 'Sneaky')$$,
  'role in user_metadata is ignored');
select results_eq(
  $$select is_active from public.profiles where id = 'a0000000-0000-4000-8000-000000000007'$$,
  $$values (false)$$,
  'unknown app_role value gives an inactive profile');

-- admin
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select is(app.current_app_role(), 'admin'::public.app_role, 'admin: current_app_role');
select is(app.is_staff(), true, 'admin: is_staff');
select is(app.has_role('{admin}'), true, 'admin: has_role admin');
select is(app.has_role('{dispatcher,safety}'), false, 'admin: not dispatcher/safety');

-- dispatcher
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select is(app.current_app_role(), 'dispatcher'::public.app_role, 'dispatcher: current_app_role');
select is(app.is_staff(), true, 'dispatcher: is_staff');
select is(app.has_role('{dispatcher}'), true, 'dispatcher: has_role dispatcher');
select is(app.has_role('{admin}'), false, 'dispatcher: not admin');
select is(app.has_role('{admin,safety}'), false, 'dispatcher: not admin/safety');

-- safety
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select is(app.current_app_role(), 'safety'::public.app_role, 'safety: current_app_role');
select is(app.is_staff(), true, 'safety: is_staff');
select is(app.has_role('{admin,safety}'), true, 'safety: has_role admin/safety');
select is(app.has_role('{admin}'), false, 'safety: not admin');

-- inactive
select pg_temp.as_user('a0000000-0000-4000-8000-000000000004');
select is(app.current_app_role(), null, 'inactive: no role');
select is(app.is_staff(), false, 'inactive: not staff');
select is(app.has_role('{safety}'), false, 'inactive: has_role false even for own role');
select is(pg_temp.visible('select 1 from public.profiles'), 0::bigint, 'inactive: sees no profiles');

-- no role / unknown role
select pg_temp.as_user('a0000000-0000-4000-8000-000000000005');
select is(app.is_staff(), false, 'no-role user: not staff');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000006');
select is(app.has_role('{admin}'), false, 'user_metadata "admin": not admin');

-- authenticated but no such profile (deleted / foreign token)
select pg_temp.as_user('a0000000-0000-4000-8000-0000000000ff');
select is(app.is_staff(), false, 'unknown uid: not staff');

-- authenticated role with no JWT subject
select pg_temp.as_postgres();
select set_config('role', 'authenticated', true);
select is(app.is_staff(), false, 'no JWT sub: not staff');

-- deactivation takes effect immediately (same "JWT")
select pg_temp.as_postgres();
update public.profiles set is_active = false where id = 'a0000000-0000-4000-8000-000000000003';
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select is(app.is_staff(), false, 'deactivated user loses access immediately');
select is(pg_temp.visible('select 1 from public.company_settings'), 0::bigint, 'deactivated user sees nothing');

-- anon cannot even reach the app schema
select pg_temp.as_anon();
select throws_ok('select app.is_staff()', '42501', null, 'anon: app.is_staff() not executable');
select throws_ok('select app.has_role(''{admin}'')', '42501', null, 'anon: app.has_role() not executable');
select pg_temp.as_postgres();

select * from finish();
rollback;
