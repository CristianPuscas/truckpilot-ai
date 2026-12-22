begin;
create extension if not exists pgtap with schema extensions;

-- ---------------------------------------------------------------------------
-- 22_i18n_locale: profiles.locale (migration 20261227000100_i18n_locale.sql)
--   - default 'en', CHECK in ('en','ro','ru')
--   - every staff role may change its OWN language
--   - nobody (admins included) may change someone else's language
--   - the service role may (backend maintenance)
-- Own fixtures, fixed UUIDs, rolled back.
-- ---------------------------------------------------------------------------
create function pg_temp.mk_user(p_id uuid, p_email text, p_role text) returns uuid language plpgsql as $$
begin
  insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', p_id, 'authenticated', 'authenticated', p_email,
          jsonb_build_object('app_role', p_role), jsonb_build_object('full_name', 'Test ' || split_part(p_email, '@', 1)), now(), now());
  return p_id;
end $$;
create function pg_temp.as_user(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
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
create function pg_temp.affected(p_sql text) returns integer language plpgsql as $$
declare n integer;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end $$;

select plan(14);

select pg_temp.mk_user('a8000000-0000-4000-8000-000000000001', 'i18n.admin@tests.truckpilot.test', 'admin');
select pg_temp.mk_user('a8000000-0000-4000-8000-000000000002', 'i18n.dispatcher@tests.truckpilot.test', 'dispatcher');
select pg_temp.mk_user('a8000000-0000-4000-8000-000000000003', 'i18n.safety@tests.truckpilot.test', 'safety');

-- schema
select has_column('public', 'profiles', 'locale', 'profiles.locale exists');
select col_not_null('public', 'profiles', 'locale', 'profiles.locale is NOT NULL');
select is((select locale from public.profiles where id = 'a8000000-0000-4000-8000-000000000002'), 'en',
          'new profiles default to English');
select throws_ok($$update public.profiles set locale = 'de' where id = 'a8000000-0000-4000-8000-000000000002'$$,
                 '23514', null, 'unsupported locales are rejected by the CHECK');

-- self-service, every role
select pg_temp.as_user('a8000000-0000-4000-8000-000000000002');
select is(pg_temp.affected($$update public.profiles set locale = 'ro' where id = 'a8000000-0000-4000-8000-000000000002'$$), 1,
          'dispatcher can set own language');
select pg_temp.as_user('a8000000-0000-4000-8000-000000000003');
select is(pg_temp.affected($$update public.profiles set locale = 'ru' where id = 'a8000000-0000-4000-8000-000000000003'$$), 1,
          'safety can set own language');
select pg_temp.as_user('a8000000-0000-4000-8000-000000000001');
select is(pg_temp.affected($$update public.profiles set locale = 'ru' where id = 'a8000000-0000-4000-8000-000000000001'$$), 1,
          'admin can set own language');

-- nobody else's language
select pg_temp.as_user('a8000000-0000-4000-8000-000000000002');
select is(pg_temp.affected($$update public.profiles set locale = 'en' where id = 'a8000000-0000-4000-8000-000000000003'$$), 0,
          'dispatcher cannot change another user''s language (RLS filters the row)');
select pg_temp.as_user('a8000000-0000-4000-8000-000000000001');
select throws_ok($$update public.profiles set locale = 'en' where id = 'a8000000-0000-4000-8000-000000000003'$$,
                 '42501', 'Only the user can change their own language',
                 'admin cannot change another user''s language');
select is(pg_temp.affected($$update public.profiles set full_name = 'Renamed Safety' where id = 'a8000000-0000-4000-8000-000000000003'$$), 1,
          'admin can still edit another profile without touching its language');

-- a dispatcher still can't sneak other columns in with a language change
select pg_temp.as_user('a8000000-0000-4000-8000-000000000002');
select throws_ok($$update public.profiles set locale = 'en', role = 'admin' where id = 'a8000000-0000-4000-8000-000000000002'$$,
                 '42501', null, 'a language change does not open role escalation');

-- service role
select pg_temp.as_service();
select is(pg_temp.affected($$update public.profiles set locale = 'en' where id = 'a8000000-0000-4000-8000-000000000003'$$), 1,
          'service role can change a language');

select pg_temp.as_postgres();
select is((select locale from public.profiles where id = 'a8000000-0000-4000-8000-000000000002'), 'ro',
          'dispatcher language persisted');
select is((select locale from public.profiles where id = 'a8000000-0000-4000-8000-000000000003'), 'en',
          'safety language set by the service role');

select * from finish();
rollback;
