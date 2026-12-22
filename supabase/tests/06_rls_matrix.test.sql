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


-- 06_rls_matrix: the §3.2 policy matrix. SELECT visibility for every table/view per
-- role (admin, dispatcher, safety, inactive, anon) and the important write rules.
select plan(244);

select pg_temp.mk_user('a0000000-0000-4000-8000-000000000001', 'rm.admin@tests.truckpilot.test', 'admin');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000002', 'rm.dispatcher@tests.truckpilot.test', 'dispatcher');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000003', 'rm.safety@tests.truckpilot.test', 'safety');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000004', 'rm.inactive@tests.truckpilot.test', 'admin', false);

-- ---------------------------------------------------------------------------
-- Fixture (as postgres)
-- ---------------------------------------------------------------------------
insert into public.drivers (id, driver_code, full_name, cdl_number, cdl_state, cdl_expires_on)
values ('d0000000-0000-4000-8000-000000000001', 'TST-RM-1', 'Matrix Driver', 'TSTRM0001', 'TX', current_date + 500),
       ('d0000000-0000-4000-8000-000000000002', 'TST-RM-2', 'Matrix Driver Two', 'TSTRM0002', 'TX', current_date + 500);
insert into public.trucks (id, unit_number) values ('c0000000-0000-4000-8000-000000000001', 'TST-RM-T1');
insert into public.trailers (id, unit_number) values ('e0000000-0000-4000-8000-000000000001', 'TST-RM-TR1');
insert into public.driver_assignments (driver_id, truck_id, trailer_id, effective_from)
values ('d0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000001', now() - interval '1 day');
insert into public.duty_status_events (id, driver_id, status, started_at, origin)
values ('f0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', 'driving', now() - interval '1 hour', 'manual');
insert into public.duty_event_corrections (driver_id, kind, target_event_id, proposed_status, proposed_started_at, reason, requested_by)
values ('d0000000-0000-4000-8000-000000000001', 'edit', 'f0000000-0000-4000-8000-000000000001', 'off_duty',
        now() - interval '1 hour', 'Matrix correction reason', 'a0000000-0000-4000-8000-000000000002');
insert into public.hos_calculations (driver_id, as_of, ruleset_version, input_hash, can_drive, alert_level,
                                     drive_remaining_min, shift_remaining_min, break_remaining_min,
                                     cycle_remaining_min, cycle_used_min, result)
values ('d0000000-0000-4000-8000-000000000001', now(), 'test', 'rm', true, 'ok', 600, 800, 480, 3000, 1200, '{}');
insert into public.loads (id, broker_name, pickup_address, pickup_city, pickup_state, pickup_at,
                          delivery_address, delivery_city, delivery_state, delivery_at, rate_cents)
values ('b0000000-0000-4000-8000-000000000001', 'Matrix Broker', '1 Test St', 'Testville', 'TX', now() + interval '1 day',
        '2 Test St', 'Testtown', 'TX', now() + interval '2 days', 100000);
insert into public.load_assignments (id, load_id, driver_id)
values ('ab000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001');
insert into public.load_notes (load_id, author_id, body)
values ('b0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002', 'Matrix load note');
insert into public.documents (id, document_type, title, storage_path, file_name, mime_type, size_bytes, driver_id, uploaded_by)
values ('0d000000-0000-4000-8000-000000000001', 'cdl', 'Matrix CDL',
        'drivers/d0000000-0000-4000-8000-000000000001/0d000000-0000-4000-8000-000000000001/cdl.pdf', 'cdl.pdf', 'application/pdf', 1000,
        'd0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002');
-- Phase 6: an AI analysis of the matrix document (read like documents: every staff role).
insert into public.document_analyses (id, document_id, document_type, status, model, error_code, requested_by)
values ('0a000000-0000-4000-8000-000000000001', '0d000000-0000-4000-8000-000000000001', 'cdl', 'failed', 'claude-opus-5-5',
        'UPSTREAM', 'a0000000-0000-4000-8000-000000000002');
-- Phase 4 documents: a pending upload intent is visible only to its creator (the dispatcher).
insert into public.document_upload_intents (id, storage_path, document_type, title, file_name, mime_type, size_bytes, created_by)
values ('1a000000-0000-4000-8000-0000000000aa',
        'company/00000000-0000-0000-0000-000000000000/1a000000-0000-4000-8000-0000000000aa/x.pdf',
        'other', 'Matrix intent', 'x.pdf', 'application/pdf', 100, 'a0000000-0000-4000-8000-000000000002');
insert into public.violations (id, driver_id, rule, severity, source, occurred_at, description)
values ('0e000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', 'missing_log', 'low', 'manual', now() - interval '1 day', 'Matrix violation');
insert into public.safety_reviews (id, review_type, title, driver_id, opened_by)
values ('50000000-0000-4000-8000-000000000001', 'log_review', 'Matrix review', 'd0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000003');
insert into public.safety_review_notes (review_id, author_id, body)
values ('50000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000003', 'Matrix note');
insert into public.notifications (id, recipient_id, type, title)
values ('0f000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002', 'system', 'Matrix notification');
-- Phase 6 AI: a dispatcher's own conversation, message and rate-counter row (own rows only, admin included).
insert into public.ai_conversations (id, user_id, title)
values ('0c000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002', 'Matrix chat');
insert into public.ai_messages (conversation_id, role, content)
values ('0c000000-0000-4000-8000-000000000001', 'user', '[{"type":"text","text":"Matrix question"}]');
insert into public.ai_request_log (user_id) values ('a0000000-0000-4000-8000-000000000002');

-- object → filter → who sees the fixture row (a = admin, d = dispatcher, s = safety)
create temp table fx (obj text primary key, filter text not null, seen_by text not null);
insert into fx values
  ('profiles',                    $$id = 'a0000000-0000-4000-8000-000000000003'$$, 'ads'),
  ('company_settings',            'id = 1', 'ads'),
  ('drivers',                     $$id = 'd0000000-0000-4000-8000-000000000001'$$, 'ads'),
  ('trucks',                      $$id = 'c0000000-0000-4000-8000-000000000001'$$, 'ads'),
  ('trailers',                    $$id = 'e0000000-0000-4000-8000-000000000001'$$, 'ads'),
  ('driver_assignments',          $$driver_id = 'd0000000-0000-4000-8000-000000000001'$$, 'ads'),
  ('duty_status_events',          $$id = 'f0000000-0000-4000-8000-000000000001'$$, 'ads'),
  ('duty_event_corrections',      $$target_event_id = 'f0000000-0000-4000-8000-000000000001'$$, 'ads'),
  ('hos_calculations',            $$driver_id = 'd0000000-0000-4000-8000-000000000001'$$, 'ads'),
  ('loads',                       $$id = 'b0000000-0000-4000-8000-000000000001'$$, 'ads'),
  ('load_assignments',            $$load_id = 'b0000000-0000-4000-8000-000000000001'$$, 'ads'),
  ('load_status_history',         $$load_id = 'b0000000-0000-4000-8000-000000000001'$$, 'ads'),
  ('documents',                   $$id = '0d000000-0000-4000-8000-000000000001'$$, 'ads'),
  ('document_analyses',           $$id = '0a000000-0000-4000-8000-000000000001'$$, 'ads'),
  ('document_upload_intents',     $$id = '1a000000-0000-4000-8000-0000000000aa'$$, 'd'),
  ('v_documents_list',            $$id = '0d000000-0000-4000-8000-000000000001'$$, 'ads'),
  ('violations',                  $$id = '0e000000-0000-4000-8000-000000000001'$$, 'ads'),
  ('safety_reviews',              $$id = '50000000-0000-4000-8000-000000000001'$$, 'as'),
  ('safety_review_notes',         $$review_id = '50000000-0000-4000-8000-000000000001'$$, 'as'),
  ('audit_logs',                  $$table_name = 'drivers' and record_id = 'd0000000-0000-4000-8000-000000000001' and action = 'insert'$$, 'as'),
  ('notifications',               $$id = '0f000000-0000-4000-8000-000000000001'$$, 'd'),
  ('ai_conversations',            $$id = '0c000000-0000-4000-8000-000000000001'$$, 'd'),
  ('ai_messages',                 $$conversation_id = '0c000000-0000-4000-8000-000000000001'$$, 'd'),
  ('ai_request_log',              $$user_id = 'a0000000-0000-4000-8000-000000000002'$$, 'd'),
  ('v_driver_current_status',     $$driver_id = 'd0000000-0000-4000-8000-000000000001'$$, 'ads'),
  ('v_driver_current_assignment', $$driver_id = 'd0000000-0000-4000-8000-000000000001'$$, 'ads'),
  ('v_drivers_list',              $$id = 'd0000000-0000-4000-8000-000000000001'$$, 'ads'),
  ('v_duty_events_effective',     $$id = 'f0000000-0000-4000-8000-000000000001'$$, 'ads'),
  ('v_duty_events_history',       $$id = 'f0000000-0000-4000-8000-000000000001'$$, 'ads'),
  ('v_driver_hos_latest',         $$driver_id = 'd0000000-0000-4000-8000-000000000001'$$, 'ads'),
  ('v_loads_current',             $$id = 'b0000000-0000-4000-8000-000000000001'$$, 'ads'),
  ('v_loads_list',                $$id = 'b0000000-0000-4000-8000-000000000001'$$, 'ads'),
  ('load_notes',                  $$load_id = 'b0000000-0000-4000-8000-000000000001'$$, 'ads'),
  ('v_compliance_expirations',    $$subject_id = 'd0000000-0000-4000-8000-000000000001' and item = 'CDL'$$, 'ads'),
  ('v_recent_activity',           $$entity_id = 'f0000000-0000-4000-8000-000000000001'$$, 'ads');
grant select on fx to public;

-- every public table/view is covered by the matrix (fails if a new object is added without a row here).
-- Service-role-only tables (no SELECT grant for authenticated, e.g. auth_login_attempts) are
-- checked in 99_rls_coverage instead.
select set_eq(
  $$select c.relname::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r','v')
       and has_table_privilege('authenticated', c.oid, 'SELECT')$$,
  $$select obj from fx$$,
  'the SELECT matrix covers every public table and view');
select is((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity), 0::bigint,
          'RLS is enabled on every public table');
select is((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind = 'v'
              and not coalesce('security_invoker=true' = any (c.reloptions), false)), 0::bigint,
          'every public view is security_invoker');

-- SELECT matrix
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select is(pg_temp.visible(format('select 1 from public.%I where %s', obj, filter)),
          (case when seen_by like '%a%' then 1 else 0 end)::bigint, 'admin SELECT ' || obj)
  from fx order by obj;
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select is(pg_temp.visible(format('select 1 from public.%I where %s', obj, filter)),
          (case when seen_by like '%d%' then 1 else 0 end)::bigint, 'dispatcher SELECT ' || obj)
  from fx order by obj;
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select is(pg_temp.visible(format('select 1 from public.%I where %s', obj, filter)),
          (case when seen_by like '%s%' then 1 else 0 end)::bigint, 'safety SELECT ' || obj)
  from fx order by obj;
select pg_temp.as_user('a0000000-0000-4000-8000-000000000004');
select is(pg_temp.visible(format('select 1 from public.%I where %s', obj, filter)), 0::bigint, 'inactive SELECT ' || obj)
  from fx order by obj;
select pg_temp.as_anon();
select throws_ok(format('select 1 from public.%I', obj), '42501', null, 'anon SELECT ' || obj || ' denied')
  from fx order by obj;

-- ---------------------------------------------------------------------------
-- Write rules
-- ---------------------------------------------------------------------------
-- drivers: insert/update A,S; delete A
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select throws_ok($$insert into public.drivers (driver_code, full_name, cdl_number, cdl_state, cdl_expires_on)
                   values ('TST-RM-D', 'X', 'TSTRMD01', 'TX', current_date + 100)$$, '42501', null, 'dispatcher cannot create drivers');
select is(pg_temp.affected($$update public.drivers set notes = 'x' where id = 'd0000000-0000-4000-8000-000000000001'$$), 0, 'dispatcher cannot edit drivers');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select lives_ok($$insert into public.drivers (id, driver_code, full_name, cdl_number, cdl_state, cdl_expires_on)
                  values ('d0000000-0000-4000-8000-000000000003', 'TST-RM-S', 'Safety Made', 'TSTRMS01', 'TX', current_date + 100)$$, 'safety can create drivers');
select is(pg_temp.affected($$update public.drivers set notes = 'x' where id = 'd0000000-0000-4000-8000-000000000001'$$), 1, 'safety can edit drivers');
select is(pg_temp.affected($$delete from public.drivers where id = 'd0000000-0000-4000-8000-000000000003'$$), 0, 'safety cannot delete drivers');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select lives_ok($$insert into public.drivers (driver_code, full_name, cdl_number, cdl_state, cdl_expires_on)
                  values ('TST-RM-A', 'Admin Made', 'TSTRMA01', 'TX', current_date + 100)$$, 'admin can create drivers');
select is(pg_temp.affected($$delete from public.drivers where id = 'd0000000-0000-4000-8000-000000000003'$$), 1, 'admin can delete a driver without history');
select throws_ok($$delete from public.drivers where id = 'd0000000-0000-4000-8000-000000000001'$$, '23503', null,
                 'a driver with history cannot be hard-deleted (FK restrict)');

-- trucks / trailers: insert/update A,D (fleet.write); delete A (fleet.delete)
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select throws_ok($$insert into public.trucks (unit_number) values ('TST-RM-S1')$$, '42501', null, 'safety cannot create trucks');
select throws_ok($$insert into public.trailers (unit_number) values ('TST-RM-S2')$$, '42501', null, 'safety cannot create trailers');
select is(pg_temp.affected($$update public.trucks set notes = 'x' where id = 'c0000000-0000-4000-8000-000000000001'$$), 0, 'safety cannot edit trucks');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select lives_ok($$insert into public.trucks (id, unit_number) values ('c0000000-0000-4000-8000-000000000002', 'TST-RM-D1')$$, 'dispatcher can create trucks');
select lives_ok($$insert into public.trailers (unit_number) values ('TST-RM-D2')$$, 'dispatcher can create trailers');
select is(pg_temp.affected($$update public.trucks set status = 'in_shop' where id = 'c0000000-0000-4000-8000-000000000001'$$), 1, 'dispatcher can edit trucks');
select is(pg_temp.affected($$delete from public.trucks where id = 'c0000000-0000-4000-8000-000000000002'$$), 0, 'dispatcher cannot delete trucks');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select is(pg_temp.affected($$delete from public.trucks where id = 'c0000000-0000-4000-8000-000000000002'$$), 1, 'admin can delete trucks');

-- driver_assignments: insert/update A,D
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select throws_ok($$insert into public.driver_assignments (driver_id, truck_id) values ('d0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000001')$$,
                 '42501', null, 'safety cannot create equipment assignments');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select is(pg_temp.affected($$update public.driver_assignments set effective_to = now() where driver_id = 'd0000000-0000-4000-8000-000000000001'$$), 1,
          'dispatcher can close an assignment');

-- loads: insert/update A,D; never deleted (DELETE revoked: cancel instead)
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select throws_ok($$insert into public.loads (broker_name, pickup_address, pickup_city, pickup_state, pickup_at, delivery_address, delivery_city, delivery_state, delivery_at, rate_cents)
                   values ('B', 'a', 'b', 'TX', now() + interval '1 day', 'c', 'd', 'TX', now() + interval '2 days', 1)$$, '42501', null, 'safety cannot create loads');
select is(pg_temp.affected($$update public.loads set status = 'assigned' where id = 'b0000000-0000-4000-8000-000000000001'$$), 0, 'safety cannot change load status');
select throws_ok($$insert into public.load_assignments (load_id, driver_id) values ('b0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000002')$$,
                 '42501', null, 'safety cannot assign loads');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select is(pg_temp.affected($$update public.loads set status = 'assigned' where id = 'b0000000-0000-4000-8000-000000000001'$$), 1, 'dispatcher can move a load to assigned');
select throws_ok($$delete from public.loads where id = 'b0000000-0000-4000-8000-000000000001'$$, '42501', null, 'dispatcher cannot delete loads');
select is(pg_temp.affected($$delete from public.load_assignments where load_id = 'b0000000-0000-4000-8000-000000000001'$$), 0, 'load assignments cannot be deleted');
select throws_ok($$insert into public.load_status_history (load_id, to_status) values ('b0000000-0000-4000-8000-000000000001', 'delivered')$$,
                 '42501', null, 'load_status_history cannot be written directly');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select throws_ok($$delete from public.loads where id = 'b0000000-0000-4000-8000-000000000001'$$, '42501', null, 'admin cannot delete loads');

-- documents
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select throws_ok($$insert into public.documents (document_type, title, storage_path, file_name, mime_type, size_bytes, uploaded_by)
                   values ('other', 'Spoof', 'company/00000000-0000-0000-0000-000000000000/0d000000-0000-4000-8000-000000000009/s.pdf', 's.pdf', 'application/pdf', 1,
                           'a0000000-0000-4000-8000-000000000002')$$, '42501', null, 'cannot upload a document as someone else');
select throws_ok($$insert into public.documents (id, document_type, title, storage_path, file_name, mime_type, size_bytes)
                  values ('0d000000-0000-4000-8000-000000000002', 'other', 'Own', 'company/00000000-0000-0000-0000-000000000000/0d000000-0000-4000-8000-000000000002/o.pdf', 'o.pdf', 'application/pdf', 1)$$,
                '42501', null, 'staff cannot insert documents rows directly (finalize_document_upload only)');
select pg_temp.as_postgres();
insert into public.documents (id, document_type, title, storage_path, file_name, mime_type, size_bytes, uploaded_by)
values ('0d000000-0000-4000-8000-000000000002', 'other', 'Own', 'company/00000000-0000-0000-0000-000000000000/0d000000-0000-4000-8000-000000000002/o.pdf',
        'o.pdf', 'application/pdf', 1, 'a0000000-0000-4000-8000-000000000003');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select is(pg_temp.affected($$update public.documents set title = 'Renamed' where id = '0d000000-0000-4000-8000-000000000001'$$), 1,
          'dispatcher can edit own pending upload');
select throws_ok($$update public.documents set review_status = 'approved' where id = '0d000000-0000-4000-8000-000000000001'$$, '42501', null,
                 'dispatcher cannot approve documents');
select is(pg_temp.affected($$update public.documents set title = 'Nope' where id = '0d000000-0000-4000-8000-000000000002'$$), 0,
          'dispatcher cannot edit someone else''s upload');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select is(pg_temp.affected($$update public.documents set review_status = 'approved' where id = '0d000000-0000-4000-8000-000000000001'$$), 1,
          'safety can approve documents');
select pg_temp.as_postgres();
select results_eq($$select reviewed_by, reviewed_at is not null from public.documents where id = '0d000000-0000-4000-8000-000000000001'$$,
                  $$values ('a0000000-0000-4000-8000-000000000003'::uuid, true)$$, 'review stamps reviewer and time');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select is(pg_temp.affected($$update public.documents set title = 'Late edit' where id = '0d000000-0000-4000-8000-000000000001'$$), 0,
          'dispatcher cannot edit own upload once reviewed');
select is(pg_temp.affected($$delete from public.documents where id = '0d000000-0000-4000-8000-000000000002'$$), 0, 'dispatcher cannot delete documents');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select is(pg_temp.affected($$delete from public.documents where id = '0d000000-0000-4000-8000-000000000002'$$), 1, 'admin can delete documents');

-- violations: A,S (not hos_engine); no delete
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select throws_ok($$insert into public.violations (driver_id, rule, severity, source, occurred_at, description)
                   values ('d0000000-0000-4000-8000-000000000001', 'other', 'low', 'manual', now(), 'x')$$, '42501', null, 'dispatcher cannot record violations');
select is(pg_temp.affected($$update public.violations set status = 'dismissed', resolution_note = 'x' where id = '0e000000-0000-4000-8000-000000000001'$$), 0,
          'dispatcher cannot change violations');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select lives_ok($$insert into public.violations (driver_id, rule, severity, source, occurred_at, description)
                  values ('d0000000-0000-4000-8000-000000000001', 'other', 'low', 'roadside_inspection', now(), 'x')$$, 'safety can record violations');
select throws_ok($$insert into public.violations (driver_id, rule, severity, source, occurred_at, description, hos_ruleset_version)
                   values ('d0000000-0000-4000-8000-000000000001', 'hos_11_hour_driving', 'high', 'hos_engine', now(), 'x', 'v1')$$, '42501', null,
                 'engine violations cannot be created by users');
select throws_ok($$update public.violations set status = 'resolved' where id = '0e000000-0000-4000-8000-000000000001'$$, '23514', null,
                 'resolving requires a resolution note');
select is(pg_temp.affected($$update public.violations set status = 'resolved', resolution_note = 'Fixed' where id = '0e000000-0000-4000-8000-000000000001'$$), 1,
          'safety can resolve with a note');
select is(pg_temp.affected($$delete from public.violations where id = '0e000000-0000-4000-8000-000000000001'$$), 0, 'violations cannot be deleted');

-- safety reviews / notes: A,S only
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select throws_ok($$insert into public.safety_reviews (review_type, title) values ('log_review', 'x')$$, '42501', null, 'dispatcher cannot open safety reviews');
select throws_ok($$insert into public.safety_review_notes (review_id, body) values ('50000000-0000-4000-8000-000000000001', 'x')$$, '42501', null,
                 'dispatcher cannot add review notes');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select lives_ok($$insert into public.safety_reviews (review_type, title) values ('driver_compliance', 'Safety review')$$, 'safety can open reviews (opened_by = self)');
select throws_ok($$insert into public.safety_reviews (review_type, title, opened_by) values ('driver_compliance', 'x', 'a0000000-0000-4000-8000-000000000001')$$,
                 '42501', null, 'cannot open a review on behalf of someone else');
select lives_ok($$insert into public.safety_review_notes (review_id, body) values ('50000000-0000-4000-8000-000000000001', 'Note by safety')$$, 'safety can add notes');
select throws_ok($$insert into public.safety_review_notes (review_id, body, author_id) values ('50000000-0000-4000-8000-000000000001', 'x', 'a0000000-0000-4000-8000-000000000001')$$,
                 '42501', null, 'cannot author a note as someone else');
select is(pg_temp.affected($$update public.safety_reviews set status = 'closed', outcome = 'coaching' where id = '50000000-0000-4000-8000-000000000001'$$), 1,
          'safety can close a review with an outcome');

-- corrections: staff insert own pending; no update/delete
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select throws_ok($$insert into public.duty_event_corrections (driver_id, kind, proposed_status, proposed_started_at, reason, status, reviewed_by, reviewed_at, applied_event_id)
                   values ('d0000000-0000-4000-8000-000000000001', 'insert', 'off_duty', now() - interval '2 hours', 'Self-approved insert', 'approved',
                           'a0000000-0000-4000-8000-000000000003', now(), 'f0000000-0000-4000-8000-000000000001')$$, '23514', null,
                 'cannot insert an already-approved correction');
select throws_ok($$insert into public.duty_event_corrections (driver_id, kind, proposed_status, proposed_started_at, reason, requested_by)
                   values ('d0000000-0000-4000-8000-000000000001', 'insert', 'off_duty', now() - interval '2 hours', 'On behalf of someone', 'a0000000-0000-4000-8000-000000000002')$$,
                 '42501', null, 'cannot request a correction as someone else');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select is(pg_temp.affected($$update public.duty_event_corrections set status = 'approved' where driver_id = 'd0000000-0000-4000-8000-000000000001'$$), 0,
          'corrections cannot be reviewed by direct UPDATE (RPC only)');
select is(pg_temp.affected($$delete from public.duty_event_corrections where driver_id = 'd0000000-0000-4000-8000-000000000001'$$), 0,
          'corrections cannot be deleted');

-- hos_calculations: service role only
select throws_ok($$insert into public.hos_calculations (driver_id, as_of, ruleset_version, input_hash, can_drive, alert_level, drive_remaining_min,
                     shift_remaining_min, break_remaining_min, cycle_remaining_min, cycle_used_min, result)
                   values ('d0000000-0000-4000-8000-000000000001', now(), 't', 'x', true, 'ok', 1, 1, 1, 1, 1, '{}')$$, '42501', null,
                 'admin cannot write HOS snapshots');
select is(pg_temp.affected($$delete from public.hos_calculations$$), 0, 'admin cannot delete HOS snapshots');

-- notifications: own only; only read_at changes
select throws_ok($$insert into public.notifications (recipient_id, type, title) values ('a0000000-0000-4000-8000-000000000002', 'system', 'x')$$,
                 '42501', null, 'users cannot create notifications');
select is(pg_temp.affected($$update public.notifications set read_at = now() where id = '0f000000-0000-4000-8000-000000000001'$$), 0,
          'admin cannot touch another user''s notification');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select is(pg_temp.affected($$update public.notifications set read_at = now() where id = '0f000000-0000-4000-8000-000000000001'$$), 1,
          'recipient can mark as read');
select throws_ok($$update public.notifications set title = 'changed' where id = '0f000000-0000-4000-8000-000000000001'$$, '42501', null,
                 'recipient can change only read_at');
select is(pg_temp.affected($$delete from public.notifications where id = '0f000000-0000-4000-8000-000000000001'$$), 1, 'recipient can delete own notification');

-- notify_roles is internal; log_audit_event forces the actor
select throws_ok($$select app.notify_roles('{admin}', 'system', 'info', 't')$$, '42501', null, 'notify_roles is not callable by users');
select lives_ok($$select public.log_audit_event('report.exported', 'loads', null, '{"format":"csv"}')$$, 'staff can log semantic audit events');
select throws_ok($$select public.log_audit_event('DROP TABLE')$$, '22023', null, 'audit action format is validated');
select pg_temp.as_postgres();
select results_eq($$select actor_id, actor_role::text, context ->> 'format' from public.audit_logs where action = 'report.exported' and occurred_at = now()$$,
                  $$values ('a0000000-0000-4000-8000-000000000002'::uuid, 'dispatcher', 'csv')$$,
                  'semantic audit event carries the real actor');
select pg_temp.as_anon();
select throws_ok($$select public.log_audit_event('auth.sign_in')$$, '42501', null, 'anon cannot log audit events');
select pg_temp.as_postgres();

select * from finish();
rollback;
