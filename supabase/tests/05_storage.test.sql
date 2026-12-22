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


-- 05_storage: private `documents` bucket; staff read/upload under allowed scopes,
-- admin-only delete, no update; anon and inactive users denied.
select plan(18);

select pg_temp.mk_user('a0000000-0000-4000-8000-000000000001', 'st.admin@tests.truckpilot.test', 'admin');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000002', 'st.dispatcher@tests.truckpilot.test', 'dispatcher');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000003', 'st.safety@tests.truckpilot.test', 'safety');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000004', 'st.inactive@tests.truckpilot.test', 'safety', false);

select results_eq(
  $$select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'documents'$$,
  $$values (false, 20971520::bigint, array['application/pdf','image/jpeg','image/png','image/webp'])$$,
  'documents bucket is private, 20 MB, pdf/jpeg/png/webp only');
select policies_are('storage', 'objects', array['docs_read','docs_insert','docs_delete'],
                    'storage.objects has exactly the read/insert/delete policies (no update)');

-- Phase 4: uploads need a live upload intent for the exact path (issued by createDocumentUpload).
insert into public.document_upload_intents (id, storage_path, document_type, title, file_name, mime_type, size_bytes, created_by)
values ('e0000000-0000-4000-8000-000000000001', 'drivers/d0000000-0000-4000-8000-000000000001/e0000000-0000-4000-8000-000000000001/cdl.pdf',
        'cdl', 'CDL', 'cdl.pdf', 'application/pdf', 100, 'a0000000-0000-4000-8000-000000000002'),
       ('e0000000-0000-4000-8000-000000000002', 'company/00000000-0000-0000-0000-000000000000/e0000000-0000-4000-8000-000000000002/ins.pdf',
        'insurance', 'Insurance', 'ins.pdf', 'application/pdf', 100, 'a0000000-0000-4000-8000-000000000002');

-- upload as dispatcher
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select lives_ok($$insert into storage.objects (bucket_id, name, owner, owner_id)
                  values ('documents', 'drivers/d0000000-0000-4000-8000-000000000001/e0000000-0000-4000-8000-000000000001/cdl.pdf',
                          'a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002')$$,
                'dispatcher can upload under drivers/');
select lives_ok($$insert into storage.objects (bucket_id, name, owner, owner_id)
                  values ('documents', 'company/00000000-0000-0000-0000-000000000000/e0000000-0000-4000-8000-000000000002/ins.pdf',
                          'a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002')$$,
                'dispatcher can upload under company/');
select throws_ok($$insert into storage.objects (bucket_id, name, owner, owner_id)
                   values ('documents', 'secrets/x/y/z.pdf', 'a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002')$$,
                 '42501', null, 'upload outside the allowed top-level folders is denied');
select throws_ok($$insert into storage.objects (bucket_id, name, owner, owner_id)
                   values ('documents', 'evil.pdf', 'a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002')$$,
                 '42501', null, 'upload at the bucket root is denied');

-- read
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select is(pg_temp.visible($$select 1 from storage.objects where bucket_id = 'documents' and name like '%e0000000-0000-4000-8000-00000000000%'$$),
          2::bigint, 'safety can see the uploaded objects');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000004');
select is(pg_temp.visible($$select 1 from storage.objects where bucket_id = 'documents'$$), 0::bigint, 'inactive user sees no objects');
select throws_ok($$insert into storage.objects (bucket_id, name, owner, owner_id)
                   values ('documents', 'drivers/a/b/c.pdf', 'a0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000004')$$,
                 '42501', null, 'inactive user cannot upload');
select pg_temp.as_anon();
select is(pg_temp.visible($$select 1 from storage.objects where bucket_id = 'documents'$$), 0::bigint, 'anon sees no objects');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('documents', 'drivers/a/b/anon.pdf')$$,
                 '42501', null, 'anon cannot upload');

-- update: no policy for anyone
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select is(pg_temp.affected($$update storage.objects set name = name || '.bak' where bucket_id = 'documents'$$), 0,
          'objects are immutable (no UPDATE policy), even for admin');

-- delete: admin only (storage blocks direct SQL deletes unless this flag is set)
select set_config('storage.allow_delete_query', 'true', true);
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select is(pg_temp.affected($$delete from storage.objects where bucket_id = 'documents' and name like 'drivers/d0000000-0000-4000-8000-000000000001/%'$$), 0,
          'dispatcher cannot delete objects');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select is(pg_temp.affected($$delete from storage.objects where bucket_id = 'documents' and name like 'drivers/d0000000-0000-4000-8000-000000000001/%'$$), 0,
          'safety cannot delete objects');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select is(pg_temp.affected($$delete from storage.objects where bucket_id = 'documents' and name like 'drivers/d0000000-0000-4000-8000-000000000001/%'$$), 1,
          'admin can delete objects');

-- the documents table mirrors the path rules (as the table owner: users cannot insert
-- documents rows directly since Phase 4 fixes; finalize_document_upload does)
select pg_temp.as_postgres();
select throws_ok($$insert into public.documents (document_type, title, storage_path, file_name, mime_type, size_bytes, uploaded_by)
                   values ('other', 'Bad path', 'secrets/x/y/z.pdf', 'z.pdf', 'application/pdf', 100, 'a0000000-0000-4000-8000-000000000002')$$,
                 '23514', null, 'documents.storage_path must follow {scope}/{uuid}/{uuid}/{file}');
select throws_ok($$insert into public.documents (document_type, title, storage_path, file_name, mime_type, size_bytes, uploaded_by)
                   values ('other', 'Too big', 'company/00000000-0000-0000-0000-000000000000/e0000000-0000-4000-8000-000000000009/big.pdf',
                           'big.pdf', 'application/pdf', 20971521, 'a0000000-0000-4000-8000-000000000002')$$,
                 '23514', null, 'documents larger than 20 MB are rejected');
select throws_ok($$insert into public.documents (document_type, title, storage_path, file_name, mime_type, size_bytes, uploaded_by)
                   values ('other', 'Exe', 'company/00000000-0000-0000-0000-000000000000/e0000000-0000-4000-8000-000000000009/x.exe',
                           'x.exe', 'application/x-msdownload', 100, 'a0000000-0000-4000-8000-000000000002')$$,
                 '23514', null, 'disallowed MIME types are rejected');
select pg_temp.as_postgres();

select * from finish();
rollback;
