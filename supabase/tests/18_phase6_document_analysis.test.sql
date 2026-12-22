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


-- 18_phase6_document_analysis: Phase 6 AI document analysis — document_analyses RLS (read like
-- documents; written only by the server / service role, never via REST), server-set type/requester,
-- append-only history (no UPDATE/DELETE, also for the owner role), cascade with the document,
-- and the documents UPDATE path used by the human "Apply" action (RLS + expiry/issue check).
select plan(30);

select pg_temp.mk_user('a6000000-0000-4000-8000-000000000001', 'da.admin@tests.truckpilot.test', 'admin');
select pg_temp.mk_user('a6000000-0000-4000-8000-000000000002', 'da.dispatcher@tests.truckpilot.test', 'dispatcher');
select pg_temp.mk_user('a6000000-0000-4000-8000-000000000003', 'da.safety@tests.truckpilot.test', 'safety');
select pg_temp.mk_user('a6000000-0000-4000-8000-000000000004', 'da.inactive@tests.truckpilot.test', 'safety', false);
select pg_temp.mk_user('a6000000-0000-4000-8000-000000000005', 'da.dispatcher2@tests.truckpilot.test', 'dispatcher');

insert into public.drivers (id, driver_code, full_name, cdl_number, cdl_state, cdl_expires_on)
values ('d6000000-0000-4000-8000-000000000001', 'TST-DA-1', 'Analysis Driver', 'TSTDA0001', 'TX', current_date + 400);

-- 0d..61: dispatcher's pending CDL; 0d..62: safety's insurance (company).
insert into public.documents (id, document_type, title, storage_path, file_name, mime_type, size_bytes,
                              driver_id, issued_on, expires_on, uploaded_by)
values
  ('0d600000-0000-4000-8000-000000000061', 'cdl', 'DA CDL',
   'drivers/d6000000-0000-4000-8000-000000000001/0d600000-0000-4000-8000-000000000061/cdl.pdf', 'cdl.pdf', 'application/pdf', 1000,
   'd6000000-0000-4000-8000-000000000001', '2024-01-01', '2026-01-01', 'a6000000-0000-4000-8000-000000000002'),
  ('0d600000-0000-4000-8000-000000000062', 'insurance', 'DA Insurance',
   'company/00000000-0000-0000-0000-000000000000/0d600000-0000-4000-8000-000000000062/ins.pdf', 'ins.pdf', 'application/pdf', 1000,
   null, null, '2026-06-01', 'a6000000-0000-4000-8000-000000000003');

select ok((select relrowsecurity from pg_class where oid = 'public.document_analyses'::regclass), 'RLS is enabled on document_analyses');

-- --- REST insert is closed for every role (an analysis can't be forged) ------------------------
select pg_temp.as_user('a6000000-0000-4000-8000-000000000001');
select throws_ok($$insert into public.document_analyses (document_id, document_type, status, model, extracted)
                   values ('0d600000-0000-4000-8000-000000000061', 'cdl', 'completed', 'claude-opus-5-5',
                           '{"kind":"cdl","fields":{"expiration_date":"2099-01-01"},"summary":null,"issues":[]}')$$,
                 '42501', null, 'admin cannot REST-insert (forge) an analysis');
select pg_temp.as_user('a6000000-0000-4000-8000-000000000002');
select throws_ok($$insert into public.document_analyses (document_id, document_type, status, model, extracted)
                   values ('0d600000-0000-4000-8000-000000000061', 'cdl', 'completed', 'claude-opus-5-5',
                           '{"kind":"cdl","fields":{"expiration_date":"2099-01-01"},"summary":null,"issues":[]}')$$,
                 '42501', null, 'dispatcher cannot REST-insert (forge) an analysis');
select pg_temp.as_user('a6000000-0000-4000-8000-000000000003');
select throws_ok($$insert into public.document_analyses (document_id, document_type, status, model, error_code)
                   values ('0d600000-0000-4000-8000-000000000061', 'cdl', 'failed', 'claude-opus-5-5', 'UPSTREAM')$$,
                 '42501', null, 'safety cannot REST-insert an analysis');
select pg_temp.as_user('a6000000-0000-4000-8000-000000000004');
select throws_ok($$insert into public.document_analyses (document_id, document_type, status, model)
                   values ('0d600000-0000-4000-8000-000000000061', 'cdl', 'failed', 'claude-opus-5-5')$$,
                 '42501', null, 'an inactive user cannot insert an analysis');
select ok(not has_table_privilege('authenticated', 'public.document_analyses', 'insert'), 'no INSERT grant for authenticated');

-- --- the server path (service role, after the model call) ----------------------------------------
select pg_temp.as_service();
select lives_ok($$insert into public.document_analyses (id, document_id, document_type, status, model, extracted, requested_by)
                  values ('0a600000-0000-4000-8000-000000000001', '0d600000-0000-4000-8000-000000000061', 'other', 'completed',
                          'claude-opus-5-5', '{"kind":"cdl","fields":{"expiration_date":"2028-01-01"},"summary":null,"issues":[]}',
                          'a6000000-0000-4000-8000-000000000001')$$,
                'the server records an analysis for the admin');
select lives_ok($$insert into public.document_analyses (document_id, document_type, status, model, error_code, requested_by)
                  values ('0d600000-0000-4000-8000-000000000062', 'insurance', 'refused', 'claude-opus-5-5', 'REFUSAL',
                          'a6000000-0000-4000-8000-000000000002')$$,
                'the server records a dispatcher''s analysis');
select lives_ok($$insert into public.document_analyses (document_id, document_type, status, model, error_code, requested_by)
                  values ('0d600000-0000-4000-8000-000000000061', 'cdl', 'failed', 'claude-opus-5-5', 'UPSTREAM',
                          'a6000000-0000-4000-8000-000000000003')$$,
                'the server records a safety user''s analysis');
select throws_ok($$insert into public.document_analyses (document_id, document_type, status, model, requested_by)
                   values ('0d600000-0000-4000-8000-000000000061', 'cdl', 'completed', 'claude-opus-5-5', 'a6000000-0000-4000-8000-000000000001')$$,
                 '23514', null, 'a completed analysis needs extracted data');
select throws_ok($$insert into public.document_analyses (document_id, document_type, status, model, requested_by)
                   values ('0d600000-0000-4000-8000-000000000999', 'cdl', 'failed', 'claude-opus-5-5', 'a6000000-0000-4000-8000-000000000001')$$,
                 'P0002', null, 'an analysis needs an existing document');
select throws_ok($$insert into public.document_analyses (document_id, document_type, status, model, requested_by)
                   values ('0d600000-0000-4000-8000-000000000061', 'cdl', 'failed', 'claude-opus-5-5', 'a6000000-0000-4000-8000-000000000004')$$,
                 '42501', null, 'the requester must be active staff with AI access');
select throws_ok($$insert into public.document_analyses (document_id, document_type, status, model)
                   values ('0d600000-0000-4000-8000-000000000061', 'cdl', 'failed', 'claude-opus-5-5')$$,
                 '42501', null, 'the server must name the requester');
select pg_temp.as_postgres();
select is((select document_type::text from public.document_analyses where id = '0a600000-0000-4000-8000-000000000001'),
          'cdl', 'document_type is copied from the document (client value ignored)');
select is((select requested_by from public.document_analyses where id = '0a600000-0000-4000-8000-000000000001'),
          'a6000000-0000-4000-8000-000000000001'::uuid, 'requested_by is the authorized caller');

select pg_temp.as_user('a6000000-0000-4000-8000-000000000004');
select is(pg_temp.visible('select 1 from public.document_analyses'), 0::bigint, 'an inactive user sees no analyses');

select pg_temp.as_anon();
select throws_ok($$select 1 from public.document_analyses$$, '42501', null, 'anon has no access');

-- --- read: every staff role sees the history (like documents) ---------------------------------
select pg_temp.as_user('a6000000-0000-4000-8000-000000000005');
select is(pg_temp.visible('select 1 from public.document_analyses'), 3::bigint, 'another dispatcher sees all analyses');
select pg_temp.as_user('a6000000-0000-4000-8000-000000000003');
select is(pg_temp.visible('select 1 from public.document_analyses'), 3::bigint, 'safety sees all analyses');

-- --- append-only -------------------------------------------------------------------------------
select pg_temp.as_user('a6000000-0000-4000-8000-000000000001');
select throws_ok($$update public.document_analyses set status = 'failed' where id = '0a600000-0000-4000-8000-000000000001'$$,
                 '42501', null, 'admin cannot update an analysis');
select throws_ok($$delete from public.document_analyses where id = '0a600000-0000-4000-8000-000000000001'$$,
                 '42501', null, 'admin cannot delete an analysis');
select pg_temp.as_postgres();
select throws_ok($$update public.document_analyses set model = 'x' where id = '0a600000-0000-4000-8000-000000000001'$$,
                 '42501', null, 'analyses are append-only even for the owner role');

-- --- the "Apply" path: a normal documents UPDATE under the documents RLS ------------------------
select pg_temp.as_user('a6000000-0000-4000-8000-000000000002');
select is(pg_temp.affected($$update public.documents set expires_on = '2028-01-01' where id = '0d600000-0000-4000-8000-000000000061'$$),
          1, 'dispatcher applies a date to their own pending upload');
select is(pg_temp.affected($$update public.documents set expires_on = '2028-01-01' where id = '0d600000-0000-4000-8000-000000000062'$$),
          0, 'dispatcher cannot apply a date to someone else''s upload');
select pg_temp.as_user('a6000000-0000-4000-8000-000000000003');
select is(pg_temp.affected($$update public.documents set issued_on = '2025-06-01' where id = '0d600000-0000-4000-8000-000000000062'$$),
          1, 'safety applies a date to any document');
select throws_ok($$update public.documents set expires_on = '2023-01-01' where id = '0d600000-0000-4000-8000-000000000061'$$,
                 '23514', null, 'an expiry before the issued date is rejected');
select throws_ok($$update public.documents set document_type = 'other' where id = '0d600000-0000-4000-8000-000000000061'$$,
                 '42501', null, 'applying never changes the document type');
select pg_temp.as_postgres();
select is((select expires_on from public.documents where id = '0d600000-0000-4000-8000-000000000061'),
          '2028-01-01'::date, 'the applied expiry is stored');
select is((select review_status::text from public.documents where id = '0d600000-0000-4000-8000-000000000061'),
          'pending', 'applying a date does not review the document');

-- --- cascade: analyses go with their document ---------------------------------------------------
delete from public.documents where id = '0d600000-0000-4000-8000-000000000061';
select is((select count(*) from public.document_analyses where document_id = '0d600000-0000-4000-8000-000000000061'),
          0::bigint, 'deleting the document removes its analyses');

select * from finish();
rollback;
