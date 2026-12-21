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


-- 01_profiles: self-service limits, role escalation, admin self-protection,
-- last-admin guard, email sync, anon/inactive denied, audit.
select plan(24);

select pg_temp.mk_user('a0000000-0000-4000-8000-000000000001', 'p.admin@tests.truckpilot.test', 'admin');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000002', 'p.dispatcher@tests.truckpilot.test', 'dispatcher');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000003', 'p.safety@tests.truckpilot.test', 'safety');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000004', 'p.inactive@tests.truckpilot.test', 'dispatcher', false);
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000008', 'p.admin2@tests.truckpilot.test', 'admin');

-- dispatcher: own name/phone OK
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select is(pg_temp.affected($$update public.profiles set full_name = 'Renamed Dispatcher', phone = '+1 555-0142'
                              where id = 'a0000000-0000-4000-8000-000000000002'$$), 1,
          'dispatcher can update own full_name and phone');
select throws_ok($$update public.profiles set role = 'admin' where id = 'a0000000-0000-4000-8000-000000000002'$$,
                 '42501', null, 'dispatcher cannot escalate own role');
select throws_ok($$update public.profiles set is_active = false where id = 'a0000000-0000-4000-8000-000000000002'$$,
                 '42501', null, 'dispatcher cannot change own active flag');
select throws_ok($$update public.profiles set email = 'x@tests.truckpilot.test' where id = 'a0000000-0000-4000-8000-000000000002'$$,
                 '42501', null, 'dispatcher cannot change own email');
select throws_ok($$update public.profiles set last_sign_in_at = now() where id = 'a0000000-0000-4000-8000-000000000002'$$,
                 '42501', null, 'dispatcher cannot change bookkeeping columns');
select is(pg_temp.affected($$update public.profiles set full_name = 'Hacked' where id = 'a0000000-0000-4000-8000-000000000003'$$), 0,
          'dispatcher cannot update another profile (RLS filters it)');
select throws_ok($$insert into public.profiles (id, email, full_name, role) values ('a0000000-0000-4000-8000-000000000009', 'n@tests.truckpilot.test', 'N', 'admin')$$,
                 '42501', null, 'nobody can insert profiles directly');
select is(pg_temp.affected($$delete from public.profiles where id = 'a0000000-0000-4000-8000-000000000002'$$), 0,
          'nobody can delete profiles through the API');

-- safety cannot touch others either
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select throws_ok($$update public.profiles set role = 'admin' where id = 'a0000000-0000-4000-8000-000000000003'$$,
                 '42501', null, 'safety cannot escalate own role');
select pg_temp.as_postgres();
select is((select role::text from public.profiles where id = 'a0000000-0000-4000-8000-000000000003'), 'safety', '... and the role is unchanged');
select is((select full_name from public.profiles where id = 'a0000000-0000-4000-8000-000000000003'), 'Test p.safety', 'other profile unchanged');

-- admin manages others
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select is(pg_temp.affected($$update public.profiles set role = 'safety' where id = 'a0000000-0000-4000-8000-000000000002'$$), 1,
          'admin can change another user''s role');
select is(pg_temp.affected($$update public.profiles set is_active = false where id = 'a0000000-0000-4000-8000-000000000002'$$), 1,
          'admin can deactivate another user');
select isnt((select deactivated_at from public.profiles where id = 'a0000000-0000-4000-8000-000000000002'), null,
            'deactivated_at is stamped');
select throws_ok($$update public.profiles set role = 'dispatcher' where id = 'a0000000-0000-4000-8000-000000000001'$$,
                 '42501', null, 'admin cannot demote self');
select throws_ok($$update public.profiles set is_active = false where id = 'a0000000-0000-4000-8000-000000000001'$$,
                 '42501', null, 'admin cannot deactivate self');
select is(pg_temp.affected($$update public.profiles set is_active = false where id = 'a0000000-0000-4000-8000-000000000008'$$), 1,
          'admin can deactivate another admin while one active admin remains');

-- audit trail for the role change
select pg_temp.as_postgres();
select ok(exists (select 1 from public.audit_logs
                   where table_name = 'profiles' and record_id = 'a0000000-0000-4000-8000-000000000002'
                     and actor_id = 'a0000000-0000-4000-8000-000000000001' and actor_role = 'admin'
                     and 'role' = any (changed_fields)),
          'role change is audited with actor and changed_fields');

-- last-admin guard (service role / backend too): leave exactly one active admin
update public.profiles set is_active = false
 where role = 'admin' and is_active and id <> 'a0000000-0000-4000-8000-000000000001';
select pg_temp.as_service();
select throws_ok($$update public.profiles set role = 'dispatcher' where id = 'a0000000-0000-4000-8000-000000000001'$$,
                 'P0001', 'Cannot remove the last active admin', 'service role cannot demote the last active admin');
select throws_ok($$update public.profiles set is_active = false where id = 'a0000000-0000-4000-8000-000000000001'$$,
                 'P0001', 'Cannot remove the last active admin', 'service role cannot deactivate the last active admin');
select pg_temp.as_postgres();
select throws_ok($$delete from auth.users where id = 'a0000000-0000-4000-8000-000000000001'$$,
                 'P0001', 'Cannot delete the last active admin', 'the last active admin cannot be deleted');

-- email sync from auth.users
update auth.users set email = 'p.renamed@tests.truckpilot.test' where id = 'a0000000-0000-4000-8000-000000000003';
select is((select email::text from public.profiles where id = 'a0000000-0000-4000-8000-000000000003'),
          'p.renamed@tests.truckpilot.test', 'auth email change syncs to profiles.email');

-- inactive and anon
select pg_temp.as_user('a0000000-0000-4000-8000-000000000004');
select is(pg_temp.affected($$update public.profiles set full_name = 'Still here' where id = 'a0000000-0000-4000-8000-000000000004'$$), 0,
          'inactive user cannot even update own profile');
select pg_temp.as_anon();
select throws_ok('select * from public.profiles', '42501', null, 'anon cannot read profiles');
select pg_temp.as_postgres();

select * from finish();
rollback;
