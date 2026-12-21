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

-- 10_cdl_normalization (Phase 2): drivers.cdl_number is stored in one canonical form
-- (spaces and hyphens removed, upper-case), the same as the app's cdlNumberSchema,
-- so the (cdl_state, cdl_number) unique constraint sees "AB-1234" and "ab 1234" as one CDL.
select plan(9);

select pg_temp.mk_user('a0000000-0000-4000-8000-000000000001', 'p2cdl.admin@tests.truckpilot.test', 'admin');

select has_trigger('public', 'drivers', 'normalize_cdl_number', 'drivers has the normalize_cdl_number trigger');

select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
insert into public.drivers (id, driver_code, full_name, cdl_number, cdl_state, cdl_expires_on)
values ('d0000000-0000-4000-8000-000000000001', 'TST-CDL-1', 'Cdl One', 'tstcdl-10001', 'TX', current_date + 400);
select is((select cdl_number from public.drivers where id = 'd0000000-0000-4000-8000-000000000001'), 'TSTCDL10001',
          'hyphens removed and letters upper-cased on insert');

select throws_ok($$insert into public.drivers (driver_code, full_name, cdl_number, cdl_state, cdl_expires_on)
                   values ('TST-CDL-2', 'Cdl Two', 'TSTCDL10001', 'TX', current_date + 400)$$,
                 '23505', null, 'same CDL without hyphen in the same state is a duplicate');
select throws_ok($$insert into public.drivers (driver_code, full_name, cdl_number, cdl_state, cdl_expires_on)
                   values ('TST-CDL-2', 'Cdl Two', 'TST CDL-1 0001', 'TX', current_date + 400)$$,
                 '23505', null, 'spaces and hyphens anywhere still collide');
select lives_ok($$insert into public.drivers (driver_code, full_name, cdl_number, cdl_state, cdl_expires_on)
                  values ('TST-CDL-3', 'Cdl Three', 'TSTCDL-10001', 'OK', current_date + 400)$$,
                'same number in another state is allowed');

select lives_ok($$update public.drivers set cdl_number = 'tst cdl 20001' where id = 'd0000000-0000-4000-8000-000000000001'$$,
                'update with spaces accepted');
select is((select cdl_number from public.drivers where id = 'd0000000-0000-4000-8000-000000000001'), 'TSTCDL20001',
          'normalised on update');
select throws_ok($$update public.drivers set cdl_number = 'TST*2001' where id = 'd0000000-0000-4000-8000-000000000001'$$,
                 '23514', null, 'only letters and digits are allowed');
select throws_ok($$update public.drivers set cdl_number = '1-2-3' where id = 'd0000000-0000-4000-8000-000000000001'$$,
                 '23514', null, 'at least 4 characters after normalisation');

select pg_temp.as_postgres();
select * from finish();
rollback;
