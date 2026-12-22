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

-- 14_phase4_fixes: Phase 4 verification fixes, exercised as each role through the same
-- statements a REST client could send:
--   B1 a direct status change to available/cancelled closes the open assignment; admin
--      reopen does not resurrect it; new loads start available; loads are never deleted.
--   B2 load_assignments written directly obey assign_load's eligibility rules, the actor
--      and time are the server's, and status ⇔ open assignment holds at commit.
--   B5 documents rows come only from finalize_document_upload (live intent, stored object
--      of the declared size, type/link + path/link rules); type/links/file are immutable.
--   B6 a rejection needs a non-blank review note.
--   B3 get_dashboard_stats.completed_loads_30d counts from completed_since (local day).
select plan(61);

select pg_temp.mk_user('a0000000-0000-4000-8000-000000000001', 'fx.admin@tests.truckpilot.test', 'admin');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000002', 'fx.dispatcher@tests.truckpilot.test', 'dispatcher');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000003', 'fx.safety@tests.truckpilot.test', 'safety');
update public.company_settings set home_terminal_timezone = 'America/Denver' where id = 1;

insert into public.drivers (id, driver_code, full_name, cdl_number, cdl_state, cdl_expires_on, employment_status)
values ('d0000000-0000-4000-8000-000000000001', 'TST-FX-1', 'Fix One',      'TSTFX0001', 'TX', current_date + 400, 'active'),
       ('d0000000-0000-4000-8000-000000000002', 'TST-FX-2', 'Fix Two',      'TSTFX0002', 'TX', current_date + 400, 'active'),
       ('d0000000-0000-4000-8000-000000000003', 'TST-FX-3', 'Fix Inactive', 'TSTFX0003', 'TX', current_date + 400, 'inactive');
insert into public.trucks (id, unit_number, status) values
  ('c0000000-0000-4000-8000-000000000001', 'TST-FX-T1', 'active'),
  ('c0000000-0000-4000-8000-000000000002', 'TST-FX-T2', 'active');
update public.trucks set status = 'out_of_service', status_reason = 'Brakes' where id = 'c0000000-0000-4000-8000-000000000002';

create function pg_temp.mk_load(p_id uuid) returns uuid language sql as $$
  insert into public.loads (id, broker_name, pickup_address, pickup_city, pickup_state, pickup_at,
                            delivery_address, delivery_city, delivery_state, delivery_at, rate_cents, miles)
  values (p_id, 'Fix Broker', '1 Test St', 'Testville', 'TX', now() + interval '1 day',
          '2 Test St', 'Testtown', 'OK', now() + interval '2 days', 100000, 300)
  returning id
$$;
create function pg_temp.open_assignments(p_load uuid) returns bigint language sql as $$
  select count(*) from public.load_assignments where load_id = p_load and unassigned_at is null
$$;

select pg_temp.mk_load('b0000000-0000-4000-8000-000000000001');
select pg_temp.mk_load('b0000000-0000-4000-8000-000000000002');
select pg_temp.mk_load('b0000000-0000-4000-8000-000000000003');
select pg_temp.mk_load('b0000000-0000-4000-8000-000000000004');
select pg_temp.mk_load('b0000000-0000-4000-8000-000000000005');

-- ===========================================================================
-- B1: direct status changes close the open assignment
-- ===========================================================================
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select lives_ok($$select public.assign_load('b0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001')$$,
                'dispatcher assigns L1 through the RPC');
select lives_ok($$update public.loads set status = 'available' where id = 'b0000000-0000-4000-8000-000000000001'$$,
                'dispatcher REST PATCH assigned → available is accepted');
select is(pg_temp.open_assignments('b0000000-0000-4000-8000-000000000001'), 0::bigint,
          'B1: REST assigned → available leaves no open assignment');
select is((select unassigned_by from public.load_assignments where load_id = 'b0000000-0000-4000-8000-000000000001'),
          'a0000000-0000-4000-8000-000000000002'::uuid, 'B1: the assignment is closed by the actor');

select lives_ok($$select public.assign_load('b0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000001')$$,
                'dispatcher assigns L2');
select lives_ok($$select public.change_load_status('b0000000-0000-4000-8000-000000000002', 'dispatched')$$, 'dispatcher dispatches L2');
select lives_ok($$update public.loads set status = 'cancelled', cancelled_reason = 'Shipper cancelled' where id = 'b0000000-0000-4000-8000-000000000002'$$,
                'dispatcher REST PATCH dispatched → cancelled is accepted');
select is(pg_temp.open_assignments('b0000000-0000-4000-8000-000000000002'), 0::bigint,
          'B1: REST dispatched → cancelled leaves no open assignment');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select lives_ok($$update public.loads set status = 'available', cancelled_reason = null where id = 'b0000000-0000-4000-8000-000000000002'$$,
                'admin REST reopen cancelled → available');
select is(pg_temp.open_assignments('b0000000-0000-4000-8000-000000000002'), 0::bigint,
          'B1: admin reopen does not resurrect the stale assignment');
select throws_ok($$update public.load_assignments set unassigned_at = null, unassigned_by = null where load_id = 'b0000000-0000-4000-8000-000000000002'$$,
                 '23514', null, 'a closed assignment cannot be reopened directly');

-- New loads start available; loads are never deleted.
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select throws_ok($$insert into public.loads (broker_name, pickup_address, pickup_city, pickup_state, pickup_at, delivery_address,
                                             delivery_city, delivery_state, delivery_at, rate_cents, status, cancelled_reason)
                   values ('B', 'a', 'b', 'TX', now() + interval '1 day', 'c', 'd', 'TX', now() + interval '2 days', 1, 'cancelled', 'Created cancelled')$$,
                 '23514', null, 'a load cannot be created as cancelled');
select throws_ok($$insert into public.loads (broker_name, pickup_address, pickup_city, pickup_state, pickup_at, delivery_address,
                                             delivery_city, delivery_state, delivery_at, rate_cents, cancelled_reason)
                   values ('B', 'a', 'b', 'TX', now() + interval '1 day', 'c', 'd', 'TX', now() + interval '2 days', 1, 'Pre-cancelled')$$,
                 '23514', null, 'a new load cannot carry a cancellation reason');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select throws_ok($$delete from public.loads where id = 'b0000000-0000-4000-8000-000000000005'$$, '42501', null,
                 'admin cannot delete an available load (DELETE revoked)');
select is((select count(*) from pg_policies where schemaname = 'public' and tablename = 'loads' and cmd = 'DELETE'), 0::bigint,
          'the dead loads_delete policy is gone');

-- ===========================================================================
-- B2: direct load_assignments writes obey assign_load's rules
-- ===========================================================================
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
set constraints all immediate;
select throws_ok($$insert into public.load_assignments (load_id, driver_id) values ('b0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000003')$$,
                 'P0001', 'Fix Inactive is inactive and can''t be assigned to a load', 'B2: dispatcher REST insert with an inactive driver is refused');
select throws_ok($$insert into public.load_assignments (load_id, driver_id, truck_id) values ('b0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002')$$,
                 'P0001', 'Truck TST-FX-T2 is out of service and can''t be dispatched', 'B2: REST insert with an out-of-service truck is refused');
select throws_ok($$insert into public.load_assignments (load_id, driver_id, co_driver_id) values ('b0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000003')$$,
                 'P0001', 'Co-driver Fix Inactive is inactive and can''t be assigned', 'B2: REST insert with an inactive co-driver is refused');
select throws_ok($$insert into public.load_assignments (load_id, driver_id, co_driver_id) values ('b0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001')$$,
                 'P0001', 'The co-driver must be a different driver', 'B2: REST insert with co-driver = driver is refused');
select throws_ok($$insert into public.load_assignments (load_id, driver_id) values ('b0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000001')$$,
                 '23514', null, 'B2: REST insert of an open assignment on an available load fails (status ⇔ assignment)');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select throws_ok($$insert into public.load_assignments (load_id, driver_id) values ('b0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000003')$$,
                 'P0001', null, 'B2: admin REST insert with an inactive driver is refused too');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select throws_ok($$insert into public.load_assignments (load_id, driver_id) values ('b0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000001')$$,
                 '42501', null, 'safety cannot insert load assignments');
set constraints all deferred;

-- A REST client that pairs the insert with the status change (one transaction) gets the
-- server's actor and time, not the ones it sent.
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
insert into public.load_assignments (load_id, driver_id, assigned_by, assigned_at)
values ('b0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-000000000001', '2020-01-01T00:00:00Z');
update public.loads set status = 'assigned' where id = 'b0000000-0000-4000-8000-000000000003';
set constraints all immediate;
select pg_temp.as_postgres();
select results_eq($$select assigned_by, assigned_at > now() - interval '1 minute' from public.load_assignments
                     where load_id = 'b0000000-0000-4000-8000-000000000003' and unassigned_at is null$$,
                  $$values ('a0000000-0000-4000-8000-000000000002'::uuid, true)$$,
                  'B2: assigned_by / assigned_at are the actor and server time');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select throws_ok($$update public.load_assignments set unassigned_at = now() where load_id = 'b0000000-0000-4000-8000-000000000003' and unassigned_at is null$$,
                 '23514', null, 'B2: closing the assignment of an assigned load directly fails (needs unassign)');
select lives_ok($$update public.loads set status = 'cancelled', cancelled_reason = 'Reopened then cancelled' where id = 'b0000000-0000-4000-8000-000000000002'$$,
                'available → cancelled via REST (no assignment to close)');
set constraints all deferred;
select pg_temp.as_postgres();
-- cancelled load: direct insert refused
update public.loads set status = 'cancelled', cancelled_reason = 'Fixture cancel' where id = 'b0000000-0000-4000-8000-000000000004';
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select throws_ok($$insert into public.load_assignments (load_id, driver_id) values ('b0000000-0000-4000-8000-000000000004', 'd0000000-0000-4000-8000-000000000001')$$,
                 'P0001', 'A cancelled load must be reopened before it can be assigned', 'B2: REST insert on a cancelled load is refused');

-- RPC flow still works end to end (relay, unassign, cancel, reopen)
select lives_ok($$select public.assign_load('b0000000-0000-4000-8000-000000000005', 'd0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001')$$,
                'RPC assign with truck');
select lives_ok($$select public.assign_load('b0000000-0000-4000-8000-000000000005', 'd0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000001')$$,
                'RPC reassign to another driver');
select is(pg_temp.open_assignments('b0000000-0000-4000-8000-000000000005'), 1::bigint, 'reassign keeps exactly one open assignment');
select lives_ok($$select public.unassign_load('b0000000-0000-4000-8000-000000000005')$$, 'RPC unassign');
select results_eq($$select l.status::text, pg_temp.open_assignments(l.id) from public.loads l where l.id = 'b0000000-0000-4000-8000-000000000005'$$,
                  $$values ('available', 0::bigint)$$, 'unassign → available, no open assignment');
set constraints all immediate;
set constraints all deferred;
select pass('status ⇔ assignment pairing holds after the RPC flow');

-- ===========================================================================
-- B5: documents only through finalize_document_upload
-- ===========================================================================
select pg_temp.as_postgres();
create temp table fx_doc (k text primary key, id uuid, path text);
grant all on fx_doc to authenticated;
insert into fx_doc values
  ('nolink',  '0e000000-0000-4000-8000-000000000001', 'company/00000000-0000-0000-0000-000000000000/0e000000-0000-4000-8000-000000000001/bol.pdf'),
  ('size',    '0e000000-0000-4000-8000-000000000002', 'loads/b0000000-0000-4000-8000-000000000001/0e000000-0000-4000-8000-000000000002/bol.pdf'),
  ('ok',      '0e000000-0000-4000-8000-000000000003', 'loads/b0000000-0000-4000-8000-000000000001/0e000000-0000-4000-8000-000000000003/bol.pdf'),
  ('wrongdir','0e000000-0000-4000-8000-000000000004', 'drivers/d0000000-0000-4000-8000-000000000001/0e000000-0000-4000-8000-000000000004/bol.pdf'),
  ('expired', '0e000000-0000-4000-8000-000000000005', 'loads/b0000000-0000-4000-8000-000000000001/0e000000-0000-4000-8000-000000000005/bol.pdf'),
  ('missing', '0e000000-0000-4000-8000-000000000006', 'loads/b0000000-0000-4000-8000-000000000001/0e000000-0000-4000-8000-000000000006/bol.pdf'),
  ('safety',  '0e000000-0000-4000-8000-000000000007', 'company/00000000-0000-0000-0000-000000000000/0e000000-0000-4000-8000-000000000007/ins.pdf');

select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
insert into public.document_upload_intents (id, storage_path, document_type, title, file_name, mime_type, size_bytes, load_id)
select f.id, f.path, 'bol', 'Fix BOL ' || f.k, 'bol.pdf', 'application/pdf', 10,
       case when f.k = 'nolink' then null else 'b0000000-0000-4000-8000-000000000001'::uuid end
  from fx_doc f where f.k <> 'safety';
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
insert into public.document_upload_intents (id, storage_path, document_type, title, file_name, mime_type, size_bytes)
select f.id, f.path, 'insurance', 'Fix insurance', 'ins.pdf', 'application/pdf', 10 from fx_doc f where f.k = 'safety';

select pg_temp.as_postgres();
insert into storage.objects (bucket_id, name, metadata)
select 'documents', f.path, jsonb_build_object('size', case when f.k = 'size' then 11 else 10 end, 'mimetype', 'application/pdf')
  from fx_doc f where f.k <> 'missing';
update public.document_upload_intents set created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour'
 where id = (select id from fx_doc where k = 'expired');

-- Direct INSERT is refused for every role.
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select throws_ok($$insert into public.documents (id, document_type, title, storage_path, file_name, mime_type, size_bytes)
                   values ('0e000000-0000-4000-8000-000000000001', 'bol', 'x', 'company/00000000-0000-0000-0000-000000000000/0e000000-0000-4000-8000-000000000001/bol.pdf',
                           'bol.pdf', 'application/pdf', 10)$$, '42501', null, 'B5: dispatcher REST insert into documents is refused');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select throws_ok($$insert into public.documents (id, document_type, title, storage_path, file_name, mime_type, size_bytes)
                   values ('0e000000-0000-4000-8000-000000000009', 'other', 'x', 'company/00000000-0000-0000-0000-000000000000/0e000000-0000-4000-8000-000000000009/x.pdf',
                           'x.pdf', 'application/pdf', 10)$$, '42501', null, 'B5: safety REST insert into documents is refused');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select throws_ok($$insert into public.documents (id, document_type, title, storage_path, file_name, mime_type, size_bytes)
                   values ('0e000000-0000-4000-8000-000000000009', 'other', 'x', 'company/00000000-0000-0000-0000-000000000000/0e000000-0000-4000-8000-000000000009/x.pdf',
                           'x.pdf', 'application/pdf', 10)$$, '42501', null, 'B5: admin REST insert into documents is refused');
select throws_ok($$select public.finalize_document_upload('0e000000-0000-4000-8000-000000000003', repeat('a', 64))$$,
                 'P0002', null, 'B5: finalize needs the caller''s own intent');

select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select throws_ok($$select public.finalize_document_upload('0e000000-0000-4000-8000-000000000001', repeat('a', 64))$$,
                 '22023', 'Link the document to a load', 'B5: a BOL without a load link is refused');
select throws_ok($$select public.finalize_document_upload('0e000000-0000-4000-8000-000000000002', repeat('a', 64))$$,
                 '22023', null, 'B5: stored object size must match the intent');
select throws_ok($$select public.finalize_document_upload('0e000000-0000-4000-8000-000000000006', repeat('a', 64))$$,
                 'P0002', null, 'B5: a missing storage object is refused');
select throws_ok($$select public.finalize_document_upload('0e000000-0000-4000-8000-000000000005', repeat('a', 64))$$,
                 'P0001', null, 'B5: an expired intent is refused');
select throws_ok($$select public.finalize_document_upload('0e000000-0000-4000-8000-000000000003', 'not-a-hash')$$,
                 '22023', null, 'B5: the checksum must be a sha256 hex digest');
select is(public.finalize_document_upload('0e000000-0000-4000-8000-000000000003', repeat('b', 64)),
          '0e000000-0000-4000-8000-000000000003'::uuid, 'B5: dispatcher finalizes a valid upload');
select is(public.finalize_document_upload('0e000000-0000-4000-8000-000000000003', repeat('b', 64)),
          '0e000000-0000-4000-8000-000000000003'::uuid, 'B5: finalize is idempotent for the uploader');
select results_eq($$select uploaded_by, load_id, sha256, (select count(*) from public.document_upload_intents i where i.id = d.id)
                     from public.documents d where d.id = '0e000000-0000-4000-8000-000000000003'$$,
                  $$values ('a0000000-0000-4000-8000-000000000002'::uuid, 'b0000000-0000-4000-8000-000000000001'::uuid, repeat('b', 64), 0::bigint)$$,
                  'B5: the row carries the intent''s links, the uploader and the checksum; the intent is gone');
-- 'wrongdir': a BOL intent linked to a load but stored under the driver's folder.
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select throws_ok($$select public.finalize_document_upload('0e000000-0000-4000-8000-000000000004', repeat('a', 64))$$,
                 '22023', null, 'B5: the storage folder must match the document''s links');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select lives_ok($$select public.finalize_document_upload('0e000000-0000-4000-8000-000000000007', repeat('c', 64))$$,
                'B5: safety finalizes its own upload');
select pg_temp.as_anon();
select throws_ok($$select public.finalize_document_upload('0e000000-0000-4000-8000-000000000007', repeat('c', 64))$$,
                 '42501', null, 'anon cannot call finalize_document_upload');

-- Type, links and file facts are immutable; review notes are the reviewers'.
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select throws_ok($$update public.documents set document_type = 'other' where id = '0e000000-0000-4000-8000-000000000003'$$,
                 '42501', null, 'B5: dispatcher cannot change the type of an own pending document');
select throws_ok($$update public.documents set load_id = 'b0000000-0000-4000-8000-000000000002' where id = '0e000000-0000-4000-8000-000000000003'$$,
                 '42501', null, 'B5: dispatcher cannot relink an own pending document');
select throws_ok($$update public.documents set size_bytes = 99, mime_type = 'image/png' where id = '0e000000-0000-4000-8000-000000000003'$$,
                 '42501', null, 'B5: file facts are immutable');
select throws_ok($$update public.documents set review_note = 'looks fine' where id = '0e000000-0000-4000-8000-000000000003'$$,
                 '42501', null, 'B5: dispatcher cannot write review notes');
select is(pg_temp.affected($$update public.documents set title = 'Fix BOL renamed' where id = '0e000000-0000-4000-8000-000000000003'$$), 1,
          'dispatcher can still rename an own pending upload');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select throws_ok($$update public.documents set document_type = 'pod' where id = '0e000000-0000-4000-8000-000000000003'$$,
                 '42501', null, 'B5: admin cannot change a document''s type either');

-- ===========================================================================
-- B6: a rejection needs a note
-- ===========================================================================
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select throws_ok($$update public.documents set review_status = 'rejected' where id = '0e000000-0000-4000-8000-000000000003'$$,
                 '23514', null, 'B6: reject without a note is refused');
select throws_ok($$update public.documents set review_status = 'rejected', review_note = '   ' where id = '0e000000-0000-4000-8000-000000000003'$$,
                 '23514', null, 'B6: reject with a blank note is refused');
select is(pg_temp.affected($$update public.documents set review_status = 'rejected', review_note = 'Unreadable scan' where id = '0e000000-0000-4000-8000-000000000003'$$), 1,
          'B6: reject with a note is accepted');
select throws_ok($$update public.documents set review_note = null where id = '0e000000-0000-4000-8000-000000000003'$$,
                 '23514', null, 'B6: the note cannot be cleared while rejected');
select is(pg_temp.affected($$update public.documents set review_status = 'approved', review_note = null where id = '0e000000-0000-4000-8000-000000000003'$$), 1,
          'B6: approving needs no note');

-- ===========================================================================
-- B3: completed loads window = local days from completed_since
-- ===========================================================================
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
create temp table fx_stats as select public.get_dashboard_stats('all') as s;
select is((select (s ->> 'completed_since')::date from fx_stats),
          (now() at time zone 'America/Denver')::date - 29, 'B3: completed_since = local today - 29 (company timezone)');
select pg_temp.as_postgres();
select pg_temp.mk_load('b0000000-0000-4000-8000-000000000011');
select pg_temp.mk_load('b0000000-0000-4000-8000-000000000012');
insert into public.load_assignments (load_id, driver_id)
values ('b0000000-0000-4000-8000-000000000011', 'd0000000-0000-4000-8000-000000000001'),
       ('b0000000-0000-4000-8000-000000000012', 'd0000000-0000-4000-8000-000000000002');
update public.loads set status = 'assigned' where id in ('b0000000-0000-4000-8000-000000000011', 'b0000000-0000-4000-8000-000000000012');
update public.loads set status = 'dispatched' where id in ('b0000000-0000-4000-8000-000000000011', 'b0000000-0000-4000-8000-000000000012');
update public.loads set status = 'picked_up' where id in ('b0000000-0000-4000-8000-000000000011', 'b0000000-0000-4000-8000-000000000012');
update public.loads set status = 'delivered' where id in ('b0000000-0000-4000-8000-000000000011', 'b0000000-0000-4000-8000-000000000012');
-- one minute inside / outside the window start
update public.loads
   set actual_pickup_at = null,
       actual_delivery_at = (((now() at time zone 'America/Denver')::date - 29)::timestamp at time zone 'America/Denver')
                            + case when id = 'b0000000-0000-4000-8000-000000000011' then interval '1 minute' else interval '-1 minute' end
 where id in ('b0000000-0000-4000-8000-000000000011', 'b0000000-0000-4000-8000-000000000012');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select is((public.get_dashboard_stats('all') ->> 'completed_loads_30d')::int,
          (select (s ->> 'completed_loads_30d')::int + 1 from fx_stats),
          'B3: a delivery just after the window start counts, one just before does not');
select is((select count(*)::int from public.v_loads_list
            where status = 'delivered'
              and actual_delivery_at >= ((now() at time zone 'America/Denver')::date - 29)::timestamp at time zone 'America/Denver'),
          (public.get_dashboard_stats('all') ->> 'completed_loads_30d')::int,
          'B3: the /loads delivered_from filter (same instant) lists exactly the counted loads');

select pg_temp.as_postgres();
select * from finish();
rollback;
