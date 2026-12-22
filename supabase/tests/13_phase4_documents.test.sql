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


-- 13_phase4_documents: Phase 4 documents — the documents RLS matrix per role, upload
-- intents, storage policies (signed-upload path rules, anon/inactive denied, no update,
-- admin-only delete), v_documents_list (labels + expiry_state) and the deduped
-- sync_document_expiry_alerts notifications.
select plan(73);

select pg_temp.mk_user('a0000000-0000-4000-8000-000000000001', 'dc.admin@tests.truckpilot.test', 'admin');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000002', 'dc.dispatcher@tests.truckpilot.test', 'dispatcher');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000003', 'dc.safety@tests.truckpilot.test', 'safety');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000004', 'dc.inactive@tests.truckpilot.test', 'safety', false);
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000005', 'dc.dispatcher2@tests.truckpilot.test', 'dispatcher');

-- ---------------------------------------------------------------------------
-- Fixture (as postgres). "today" = the company's home-terminal date.
-- ---------------------------------------------------------------------------
update public.company_settings
   set home_terminal_timezone = 'America/Chicago', doc_expiry_alert_days = 30, cdl_expiry_alert_days = 60
 where id = 1;
create temp table t as select (now() at time zone 'America/Chicago')::date as today;

insert into public.drivers (id, driver_code, full_name, cdl_number, cdl_state, cdl_expires_on)
values ('d0000000-0000-4000-8000-000000000001', 'TST-DC-1', 'Docs Driver', 'TSTDC0001', 'TX', (select today + 500 from t)),
       ('d0000000-0000-4000-8000-000000000002', 'TST-DC-2', 'Docs Expiring', 'TSTDC0002', 'TX', (select today + 10 from t));
insert into public.trucks (id, unit_number) values ('c0000000-0000-4000-8000-000000000001', 'TST-DC-T1');

-- documents: 0d..01 dispatcher's pending CDL (expires in 45 d: expiring by the 60-day CDL rule),
-- 0d..02 safety's "other" (45 d: valid by the 30-day rule), 0d..03 company insurance (5 d),
-- 0d..04 expired insurance on a truck, 0d..05 no expiry.
insert into public.documents (id, document_type, title, storage_path, file_name, mime_type, size_bytes,
                              driver_id, truck_id, expires_on, uploaded_by)
values
  ('0d000000-0000-4000-8000-000000000001', 'cdl', 'Docs CDL',
   'drivers/d0000000-0000-4000-8000-000000000001/0d000000-0000-4000-8000-000000000001/cdl.pdf', 'cdl.pdf', 'application/pdf', 1000,
   'd0000000-0000-4000-8000-000000000001', null, (select today + 45 from t), 'a0000000-0000-4000-8000-000000000002'),
  ('0d000000-0000-4000-8000-000000000002', 'other', 'Docs Other',
   'drivers/d0000000-0000-4000-8000-000000000001/0d000000-0000-4000-8000-000000000002/o.png', 'o.png', 'image/png', 1000,
   'd0000000-0000-4000-8000-000000000001', null, (select today + 45 from t), 'a0000000-0000-4000-8000-000000000003'),
  ('0d000000-0000-4000-8000-000000000003', 'insurance', 'Docs Insurance',
   'company/00000000-0000-0000-0000-000000000000/0d000000-0000-4000-8000-000000000003/ins.pdf', 'ins.pdf', 'application/pdf', 1000,
   null, null, (select today + 5 from t), 'a0000000-0000-4000-8000-000000000001'),
  ('0d000000-0000-4000-8000-000000000004', 'insurance', 'Docs Truck insurance',
   'trucks/c0000000-0000-4000-8000-000000000001/0d000000-0000-4000-8000-000000000004/reg.pdf', 'reg.pdf', 'application/pdf', 1000,
   null, 'c0000000-0000-4000-8000-000000000001', (select today - 3 from t), 'a0000000-0000-4000-8000-000000000001'),
  ('0d000000-0000-4000-8000-000000000005', 'pod', 'Docs POD',
   'drivers/d0000000-0000-4000-8000-000000000001/0d000000-0000-4000-8000-000000000005/pod.jpg', 'pod.jpg', 'image/jpeg', 1000,
   'd0000000-0000-4000-8000-000000000001', null, null, 'a0000000-0000-4000-8000-000000000002');

-- ===========================================================================
-- 1. documents RLS matrix
-- ===========================================================================
select has_table('public', 'document_upload_intents', 'upload intents table exists');
select policies_are('public', 'documents',
  array['documents_select','documents_update_admin_safety','documents_update_dispatcher_own','documents_delete'],
  'documents has exactly the §3.2 policies');

-- SELECT
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select is(pg_temp.visible($$select 1 from public.documents where title like 'Docs %'$$), 5::bigint, 'admin sees all documents');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select is(pg_temp.visible($$select 1 from public.documents where title like 'Docs %'$$), 5::bigint, 'dispatcher sees all documents');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select is(pg_temp.visible($$select 1 from public.documents where title like 'Docs %'$$), 5::bigint, 'safety sees all documents');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000004');
select is(pg_temp.visible($$select 1 from public.documents$$), 0::bigint, 'inactive user sees no documents');
select pg_temp.as_anon();
select throws_ok($$select 1 from public.documents$$, '42501', null, 'anon cannot read documents');
select throws_ok($$select 1 from public.v_documents_list$$, '42501', null, 'anon cannot read v_documents_list');

-- INSERT: staff, only as themselves
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
-- Phase 4 fixes: documents rows come only from finalize_document_upload (14_phase4_fixes).
select throws_ok($$insert into public.documents (id, document_type, title, storage_path, file_name, mime_type, size_bytes)
                  values ('0d000000-0000-4000-8000-000000000011', 'bol', 'Docs D insert',
                          'company/00000000-0000-0000-0000-000000000000/0d000000-0000-4000-8000-000000000011/b.pdf', 'b.pdf', 'application/pdf', 10)$$,
                '42501', null, 'dispatcher cannot insert a document row directly');
select pg_temp.as_postgres();
insert into public.documents (id, document_type, title, storage_path, file_name, mime_type, size_bytes, uploaded_by)
values ('0d000000-0000-4000-8000-000000000011', 'other', 'Docs D insert',
        'company/00000000-0000-0000-0000-000000000000/0d000000-0000-4000-8000-000000000011/b.pdf', 'b.pdf', 'application/pdf', 10,
        'a0000000-0000-4000-8000-000000000002');
select is((select uploaded_by from public.documents where id = '0d000000-0000-4000-8000-000000000011'),
          'a0000000-0000-4000-8000-000000000002'::uuid, 'fixture document 11 exists');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select throws_ok($$insert into public.documents (document_type, title, storage_path, file_name, mime_type, size_bytes, uploaded_by)
                   values ('bol', 'Docs spoof', 'company/00000000-0000-0000-0000-000000000000/0d000000-0000-4000-8000-000000000012/b.pdf',
                           'b.pdf', 'application/pdf', 10, 'a0000000-0000-4000-8000-000000000001')$$,
                 '42501', null, 'dispatcher cannot insert a document on behalf of someone else');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select throws_ok($$insert into public.documents (id, document_type, title, storage_path, file_name, mime_type, size_bytes)
                  values ('0d000000-0000-4000-8000-000000000013', 'other', 'Docs S insert',
                          'company/00000000-0000-0000-0000-000000000000/0d000000-0000-4000-8000-000000000013/s.pdf', 's.pdf', 'application/pdf', 10)$$,
                '42501', null, 'safety cannot insert a document row directly');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000004');
select throws_ok($$insert into public.documents (document_type, title, storage_path, file_name, mime_type, size_bytes)
                   values ('other', 'Docs inactive', 'company/00000000-0000-0000-0000-000000000000/0d000000-0000-4000-8000-000000000014/i.pdf',
                           'i.pdf', 'application/pdf', 10)$$,
                 '42501', null, 'inactive user cannot insert documents');
select pg_temp.as_anon();
select throws_ok($$insert into public.documents (document_type, title, storage_path, file_name, mime_type, size_bytes)
                   values ('other', 'Docs anon', 'company/00000000-0000-0000-0000-000000000000/0d000000-0000-4000-8000-000000000015/a.pdf',
                           'a.pdf', 'application/pdf', 10)$$,
                 '42501', null, 'anon cannot insert documents');

-- UPDATE: dispatcher only own + pending, never review; admin/safety review
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select is(pg_temp.affected($$update public.documents set title = 'Docs CDL renamed' where id = '0d000000-0000-4000-8000-000000000001'$$), 1,
          'dispatcher can edit/archive own pending upload');
select throws_ok($$update public.documents set review_status = 'approved' where id = '0d000000-0000-4000-8000-000000000001'$$,
                 '42501', null, 'dispatcher cannot approve documents');
select is(pg_temp.affected($$update public.documents set archived_at = now() where id = '0d000000-0000-4000-8000-000000000002'$$), 0,
          'dispatcher cannot change someone else''s upload');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select is(pg_temp.affected($$update public.documents set review_status = 'approved', review_note = 'ok' where id = '0d000000-0000-4000-8000-000000000001'$$), 1,
          'safety can approve documents');
select results_eq($$select review_status::text, reviewed_by, reviewed_at is not null from public.documents where id = '0d000000-0000-4000-8000-000000000001'$$,
                  $$values ('approved', 'a0000000-0000-4000-8000-000000000003'::uuid, true)$$,
                  'review stamps reviewed_by / reviewed_at from the reviewer');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select is(pg_temp.affected($$update public.documents set archived_at = now() where id = '0d000000-0000-4000-8000-000000000001'$$), 0,
          'dispatcher cannot change own upload once reviewed');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select is(pg_temp.affected($$update public.documents set review_status = 'rejected', review_note = 'blurry',
                                                     storage_path = 'company/00000000-0000-0000-0000-000000000000/0d000000-0000-4000-8000-000000000099/x.pdf',
                                                     uploaded_by = 'a0000000-0000-4000-8000-000000000001'
                                    where id = '0d000000-0000-4000-8000-000000000005'$$), 1,
          'admin can review documents');
select results_eq($$select review_status::text, storage_path, uploaded_by from public.documents where id = '0d000000-0000-4000-8000-000000000005'$$,
                  $$values ('rejected', 'drivers/d0000000-0000-4000-8000-000000000001/0d000000-0000-4000-8000-000000000005/pod.jpg',
                            'a0000000-0000-4000-8000-000000000002'::uuid)$$,
                  'storage_path and uploaded_by are immutable');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000004');
select is(pg_temp.affected($$update public.documents set title = 'x' where title like 'Docs %'$$), 0, 'inactive user cannot update documents');

-- DELETE: admin only
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select is(pg_temp.affected($$delete from public.documents where id = '0d000000-0000-4000-8000-000000000011'$$), 0, 'dispatcher cannot delete documents');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select is(pg_temp.affected($$delete from public.documents where id = '0d000000-0000-4000-8000-000000000011'$$), 0, 'safety cannot delete documents');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select is(pg_temp.affected($$delete from public.documents where id = '0d000000-0000-4000-8000-000000000011'$$), 1, 'admin can delete documents');
select pg_temp.as_postgres();
select ok(exists (select 1 from public.audit_logs where table_name = 'documents' and record_id = '0d000000-0000-4000-8000-000000000011'
                     and action = 'delete' and actor_id = 'a0000000-0000-4000-8000-000000000001'),
          'document deletion is audited with the actor');

-- ===========================================================================
-- 2. v_documents_list: labels and expiry_state (CDL 60-day rule, others 30)
-- ===========================================================================
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select results_eq(
  $$select title, expiry_state, driver_name, truck_unit, uploader_name from public.v_documents_list
     where id::text like '0d000000-0000-4000-8000-00000000000%' order by id$$,
  $$values ('Docs CDL renamed', 'expiring', 'Docs Driver', null::text, 'Test dc.dispatcher'),
           ('Docs Other', 'valid', 'Docs Driver', null, 'Test dc.safety'),
           ('Docs Insurance', 'expiring', null, null, 'Test dc.admin'),
           ('Docs Truck insurance', 'expired', null, 'TST-DC-T1', 'Test dc.admin'),
           ('Docs POD', 'none', 'Docs Driver', null, 'Test dc.dispatcher')$$,
  'v_documents_list: labels + expiry_state per type threshold');
select is((select expiry_days_remaining from public.v_documents_list where id = '0d000000-0000-4000-8000-000000000003'), 5,
          'expiry_days_remaining counts from the company date');
select is((select reviewer_name from public.v_documents_list where id = '0d000000-0000-4000-8000-000000000001'), 'Test dc.safety',
          'reviewer_name resolves the reviewer');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000004');
select is(pg_temp.visible($$select 1 from public.v_documents_list$$), 0::bigint, 'inactive user sees nothing in v_documents_list');

-- ===========================================================================
-- 3. upload intents: own rows only, server clock, immutable
-- ===========================================================================
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select lives_ok($$insert into public.document_upload_intents (id, storage_path, document_type, title, file_name, mime_type, size_bytes,
                                                              driver_id, created_by, created_at, expires_at)
                  values ('1a000000-0000-4000-8000-000000000001',
                          'drivers/d0000000-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000001/cdl.pdf',
                          'cdl', 'Intent', 'cdl.pdf', 'application/pdf', 100, 'd0000000-0000-4000-8000-000000000001',
                          'a0000000-0000-4000-8000-000000000001', now() + interval '30 days', now() + interval '31 days')$$,
                'dispatcher can create an upload intent');
select results_eq($$select created_by, created_at = now(), expires_at <= now() + interval '2 hours' from public.document_upload_intents
                     where id = '1a000000-0000-4000-8000-000000000001'$$,
                  $$values ('a0000000-0000-4000-8000-000000000002'::uuid, true, true)$$,
                  'intent owner and window are set by the server (no spoofing, max 2 h)');
select throws_ok($$insert into public.document_upload_intents (id, storage_path, document_type, title, file_name, mime_type, size_bytes)
                   values ('1a000000-0000-4000-8000-000000000002',
                           'drivers/d0000000-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000009/cdl.pdf',
                           'cdl', 'Intent', 'cdl.pdf', 'application/pdf', 100)$$,
                 '23514', null, 'intent id must be the document segment of the path');
select throws_ok($$insert into public.document_upload_intents (id, storage_path, document_type, title, file_name, mime_type, size_bytes)
                   values ('1a000000-0000-4000-8000-000000000003',
                           'secrets/d0000000-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000003/x.pdf',
                           'other', 'Intent', 'x.pdf', 'application/pdf', 100)$$,
                 '23514', null, 'intent path must use an allowed scope');
select throws_ok($$insert into public.document_upload_intents (id, storage_path, document_type, title, file_name, mime_type, size_bytes)
                   values ('1a000000-0000-4000-8000-000000000004',
                           'company/00000000-0000-0000-0000-000000000000/1a000000-0000-4000-8000-000000000004/x.gif',
                           'other', 'Intent', 'x.gif', 'image/gif', 100)$$,
                 '23514', null, 'intent MIME type must be allowed');
select throws_ok($$insert into public.document_upload_intents (id, storage_path, document_type, title, file_name, mime_type, size_bytes)
                   values ('1a000000-0000-4000-8000-000000000005',
                           'company/00000000-0000-0000-0000-000000000000/1a000000-0000-4000-8000-000000000005/x.pdf',
                           'other', 'Intent', 'x.pdf', 'application/pdf', 20971521)$$,
                 '23514', null, 'intent size must be at most 20 MB');
select is(pg_temp.visible($$select 1 from public.document_upload_intents$$), 1::bigint, 'dispatcher sees own intent');
select throws_ok($$update public.document_upload_intents set title = 'x'$$, '42501', null, 'intents are immutable');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000005');
select is(pg_temp.visible($$select 1 from public.document_upload_intents$$), 0::bigint, 'another dispatcher sees no foreign intents');
select is(pg_temp.affected($$delete from public.document_upload_intents$$), 0, 'another dispatcher cannot delete foreign intents');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select is(pg_temp.visible($$select 1 from public.document_upload_intents$$), 0::bigint, 'admin sees only own intents');
select pg_temp.as_anon();
select throws_ok($$select 1 from public.document_upload_intents$$, '42501', null, 'anon cannot read intents');

-- ===========================================================================
-- 4. storage policies: signed-upload path rules
-- ===========================================================================
select policies_are('storage', 'objects', array['docs_read','docs_insert','docs_delete'],
                    'storage.objects: read / insert / delete only (no update)');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select lives_ok($$insert into storage.objects (bucket_id, name, owner, owner_id)
                  values ('documents', 'drivers/d0000000-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000001/cdl.pdf',
                          'a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002')$$,
                'upload to the path of a live own intent is allowed');
select throws_ok($$insert into storage.objects (bucket_id, name, owner, owner_id)
                   values ('documents', 'drivers/d0000000-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000077/cdl.pdf',
                           'a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002')$$,
                 '42501', null, 'upload to a well-formed path without an intent is denied');
select throws_ok($$insert into storage.objects (bucket_id, name, owner, owner_id)
                   values ('documents', 'drivers/d0000000-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000001/a/b.pdf',
                           'a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002')$$,
                 '42501', null, 'upload outside {scope}/{entity}/{document}/{file} is denied');
select throws_ok($$insert into storage.objects (bucket_id, name, owner, owner_id)
                   values ('other-bucket', 'drivers/d0000000-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000001/cdl.pdf',
                           'a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002')$$,
                 '42501', null, 'the intent does not open other buckets');
select pg_temp.as_postgres();
insert into public.document_upload_intents (id, storage_path, document_type, title, file_name, mime_type, size_bytes, created_by)
values ('1a000000-0000-4000-8000-000000000006',
        'company/00000000-0000-0000-0000-000000000000/1a000000-0000-4000-8000-000000000006/x.pdf',
        'other', 'Other user intent', 'x.pdf', 'application/pdf', 100, 'a0000000-0000-4000-8000-000000000002'),
       ('1a000000-0000-4000-8000-000000000007',
        'company/00000000-0000-0000-0000-000000000000/1a000000-0000-4000-8000-000000000007/x.pdf',
        'other', 'Expired intent', 'x.pdf', 'application/pdf', 100, 'a0000000-0000-4000-8000-000000000003');
update public.document_upload_intents set created_at = now() - interval '1 hour', expires_at = now() - interval '30 minutes'
 where id = '1a000000-0000-4000-8000-000000000007';
select pg_temp.as_user('a0000000-0000-4000-8000-000000000005');
select throws_ok($$insert into storage.objects (bucket_id, name, owner, owner_id)
                   values ('documents', 'company/00000000-0000-0000-0000-000000000000/1a000000-0000-4000-8000-000000000006/x.pdf',
                           'a0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000005')$$,
                 '42501', null, 'another user cannot upload to someone else''s intent path');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select throws_ok($$insert into storage.objects (bucket_id, name, owner, owner_id)
                   values ('documents', 'company/00000000-0000-0000-0000-000000000000/1a000000-0000-4000-8000-000000000007/x.pdf',
                           'a0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000003')$$,
                 '42501', null, 'an expired intent no longer allows the upload');

-- read: staff only; the bucket is private (no public URLs; anon only via signed URLs)
select pg_temp.as_postgres();
select is((select public from storage.buckets where id = 'documents'), false, 'documents bucket is private');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select is(pg_temp.visible($$select 1 from storage.objects where bucket_id = 'documents' and name like '%1a000000-0000-4000-8000-000000000001%'$$),
          1::bigint, 'staff can read objects (server creates signed URLs on their behalf)');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000004');
select is(pg_temp.visible($$select 1 from storage.objects where bucket_id = 'documents'$$), 0::bigint, 'inactive user cannot read objects');
select pg_temp.as_anon();
select is(pg_temp.visible($$select 1 from storage.objects where bucket_id = 'documents'$$), 0::bigint, 'anon cannot read objects');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('documents',
                   'drivers/d0000000-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000001/cdl.pdf')$$,
                 '42501', null, 'anon cannot upload, even to an intent path');
select throws_ok($$select app.has_pending_document_upload('x')$$, '42501', null, 'anon cannot call the intent check');

-- update / delete
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select is(pg_temp.affected($$update storage.objects set name = name || '.bak' where bucket_id = 'documents'$$), 0,
          'objects are immutable, even for admin');
select set_config('storage.allow_delete_query', 'true', true);
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select is(pg_temp.affected($$delete from storage.objects where bucket_id = 'documents' and name like '%1a000000-0000-4000-8000-000000000001%'$$), 0,
          'the uploader (dispatcher) cannot delete objects');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select is(pg_temp.affected($$delete from storage.objects where bucket_id = 'documents' and name like '%1a000000-0000-4000-8000-000000000001%'$$), 1,
          'admin can delete objects');

-- ===========================================================================
-- 5. sync_document_expiry_alerts: deduped, admin + safety, throttled
-- ===========================================================================
select pg_temp.as_postgres();
select is((public.sync_document_expiry_alerts(0) ->> 'ran')::boolean, true, 'alerts run (service context, no throttle)');
select results_eq(
  $$select type::text, severity::text, link_path from public.notifications
     where recipient_id = 'a0000000-0000-4000-8000-000000000001' and entity_id = 'd0000000-0000-4000-8000-000000000002'$$,
  $$values ('cdl_expiring', 'warning', '/drivers/d0000000-0000-4000-8000-000000000002')$$,
  'expiring driver CDL → one cdl_expiring warning for admin');
select results_eq(
  $$select type::text, severity::text, link_path from public.notifications
     where recipient_id = 'a0000000-0000-4000-8000-000000000003' and entity_id = '0d000000-0000-4000-8000-000000000003'$$,
  $$values ('document_expiring', 'warning', '/documents?doc=0d000000-0000-4000-8000-000000000003')$$,
  'expiring company document → document_expiring for safety, linked to the preview');
select results_eq(
  $$select type::text, severity::text from public.notifications
     where recipient_id = 'a0000000-0000-4000-8000-000000000001' and entity_id = '0d000000-0000-4000-8000-000000000004'$$,
  $$values ('document_expiring', 'critical')$$,
  'expired truck document → critical');
select is((select count(*) from public.notifications where entity_id = '0d000000-0000-4000-8000-000000000002'), 0::bigint,
          'valid documents do not notify');
select is((select count(*) from public.notifications where entity_id = '0d000000-0000-4000-8000-000000000001'), 0::bigint,
          'driver CDL documents are tracked on the driver row (no double alert)');
select is((select count(*) from public.notifications
            where recipient_id in ('a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000004')
              and type in ('document_expiring', 'cdl_expiring')), 0::bigint,
          'dispatchers and inactive users are not notified');
select is((select count(*)::int from public.v_compliance_expirations x
            where x.state in ('expiring','expired')
              and (x.subject_id in ('d0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000001')
                   or x.document_id = '0d000000-0000-4000-8000-000000000003')),
          (select count(distinct entity_id)::int from public.notifications
            where recipient_id = 'a0000000-0000-4000-8000-000000000001'
              and entity_id in ('d0000000-0000-4000-8000-000000000002', '0d000000-0000-4000-8000-000000000004', '0d000000-0000-4000-8000-000000000003')),
          'one admin notification per expiring/expired item of v_compliance_expirations (dashboard count source)');

select public.sync_document_expiry_alerts(0);
select is((select count(*) from public.notifications where entity_id = 'd0000000-0000-4000-8000-000000000002'
             and recipient_id = 'a0000000-0000-4000-8000-000000000001'), 1::bigint, 'a second run does not duplicate');

update public.drivers set cdl_expires_on = (select today - 1 from t) where id = 'd0000000-0000-4000-8000-000000000002';
select public.sync_document_expiry_alerts(0);
select results_eq(
  $$select severity::text from public.notifications where recipient_id = 'a0000000-0000-4000-8000-000000000001'
     and entity_id = 'd0000000-0000-4000-8000-000000000002' order by (severity = 'critical')$$,
  $$values ('warning'), ('critical')$$,
  'the item expiring → expired notifies once more (critical)');

-- throttle + permissions
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select is((public.sync_document_expiry_alerts(0) ->> 'ran')::boolean, false, 'signed-in callers are throttled (min 5 minutes)');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select lives_ok($$select public.sync_document_expiry_alerts()$$, 'any staff member may trigger the sync (dashboard load)');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000004');
select throws_ok($$select public.sync_document_expiry_alerts()$$, '42501', null, 'inactive user cannot run the sync');
select pg_temp.as_anon();
select throws_ok($$select public.sync_document_expiry_alerts()$$, '42501', null, 'anon cannot run the sync');
select pg_temp.as_postgres();

select * from finish();
rollback;
