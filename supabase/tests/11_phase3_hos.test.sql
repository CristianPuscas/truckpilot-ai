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


-- 03_append_only: duty_status_events, audit_logs, load_status_history and
-- 11_phase3_hos: review_duty_correction (pending only, role check, independent review,
-- original row untouched, effective view updated, audit row, requester notified),
-- cancel_duty_correction, correction-request notifications, proposal checks,
-- import_eld_duty_events (role, idempotency) and the service-role-only HOS helpers.
select plan(57);

select pg_temp.mk_user('a0000000-0000-4000-8000-000000000001', 'p3.admin@tests.truckpilot.test', 'admin');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000002', 'p3.dispatcher@tests.truckpilot.test', 'dispatcher');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000003', 'p3.safety@tests.truckpilot.test', 'safety');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000005', 'p3.safety2@tests.truckpilot.test', 'safety');

insert into public.drivers (id, driver_code, full_name, cdl_number, cdl_state, cdl_expires_on, dispatcher_id)
values ('d0000000-0000-4000-8000-000000000001', 'TST-P3-1', 'Phase Three Driver', 'TSTP30001', 'TX', current_date + 400,
        'a0000000-0000-4000-8000-000000000002');
insert into public.duty_status_events (id, driver_id, status, started_at, origin, location_text, notes)
values ('f0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', 'driving', now() - interval '5 hours', 'manual', 'Orig Loc', 'orig note'),
       ('f0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000001', 'off_duty', now() - interval '2 hours', 'manual', null, null),
       ('f0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000001', 'on_duty_not_driving', now() - interval '1 hour', 'manual', null, null);
update public.company_settings set require_independent_correction_review = true where id = 1;

-- ---------------------------------------------------------------------------
-- Requests (any staff) + reviewer notifications
-- ---------------------------------------------------------------------------
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select lives_ok($$insert into public.duty_event_corrections (id, driver_id, kind, target_event_id, proposed_status, proposed_started_at, reason)
                  values ('c3000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', 'edit',
                          'f0000000-0000-4000-8000-000000000001', 'on_duty_not_driving', now() - interval '5 hours', 'Driver was fueling, not driving')$$,
                'dispatcher can request an edit');
select lives_ok($$insert into public.duty_event_corrections (id, driver_id, kind, target_event_id, proposed_status, proposed_started_at, reason)
                  values ('c3000000-0000-4000-8000-000000000004', 'd0000000-0000-4000-8000-000000000001', 'edit',
                          'f0000000-0000-4000-8000-000000000002', 'sleeper_berth', now() - interval '2 hours', 'Driver was in the sleeper berth')$$,
                'dispatcher can request a second edit (other event)');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select lives_ok($$insert into public.duty_event_corrections (id, driver_id, kind, target_event_id, reason)
                  values ('c3000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000001', 'void',
                          'f0000000-0000-4000-8000-000000000003', 'Duplicate entry from the tablet')$$,
                'safety can request a void');
select lives_ok($$insert into public.duty_event_corrections (id, driver_id, kind, proposed_status, proposed_started_at, reason)
                  values ('c3000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000001', 'insert',
                          'sleeper_berth', now() - interval '3 hours', 'Missing sleeper period per driver statement')$$,
                'safety can request an insert');
select throws_ok($$insert into public.duty_event_corrections (driver_id, kind, target_event_id, proposed_status, proposed_started_at, reason)
                   values ('d0000000-0000-4000-8000-000000000001', 'void', 'f0000000-0000-4000-8000-000000000002',
                           'off_duty', now(), 'A void must not carry a proposal')$$,
                 '23514', null, 'a void cannot carry proposed values');
select throws_ok($$insert into public.duty_event_corrections (driver_id, kind, proposed_status, proposed_started_at, proposed_special_category, reason)
                   values ('d0000000-0000-4000-8000-000000000001', 'insert', 'driving', now() - interval '4 hours',
                           'personal_conveyance', 'PC must be off duty, not driving')$$,
                 '23514', null, 'proposed personal conveyance must be off duty');
select throws_ok($$insert into public.duty_event_corrections (driver_id, kind, proposed_status, proposed_started_at, proposed_adverse_driving, reason)
                   values ('d0000000-0000-4000-8000-000000000001', 'insert', 'off_duty', now() - interval '4 hours',
                           true, 'Adverse applies to driving only')$$,
                 '23514', null, 'proposed adverse flag needs driving');

select pg_temp.as_postgres();
select is((select count(*)::int from public.notifications
            where type = 'correction_requested' and entity_id = 'c3000000-0000-4000-8000-000000000001'
              and recipient_id in ('a0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002',
                                   'a0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000005')),
          3, 'a request notifies the active admin and safety users (not the dispatcher)');
select ok(not exists (select 1 from public.notifications
                       where type = 'correction_requested' and entity_id = 'c3000000-0000-4000-8000-000000000002'
                         and recipient_id = 'a0000000-0000-4000-8000-000000000003'),
          'the requester is not notified of their own request');

-- ---------------------------------------------------------------------------
-- review_duty_correction: role check, decision, pending only, independence
-- ---------------------------------------------------------------------------
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select throws_ok($$select public.review_duty_correction('c3000000-0000-4000-8000-000000000002', 'approved', null)$$,
                 '42501', null, 'dispatcher cannot review corrections');
select pg_temp.as_anon();
select throws_ok($$select public.review_duty_correction('c3000000-0000-4000-8000-000000000002', 'approved', null)$$,
                 '42501', null, 'anon cannot execute the RPC');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000005');
select throws_ok($$select public.review_duty_correction('c3000000-0000-4000-8000-000000000002', 'pending', null)$$,
                 '22023', null, 'decision must be approved or rejected');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select throws_ok($$select public.review_duty_correction('c3000000-0000-4000-8000-000000000002', 'approved', null)$$,
                 'P0001', null, 'independent review: the requester cannot approve their own correction');
select is((select status::text from public.duty_event_corrections where id = 'c3000000-0000-4000-8000-000000000002'),
          'pending', 'refused review leaves the correction pending');

-- void approved by an independent safety reviewer
select pg_temp.as_user('a0000000-0000-4000-8000-000000000005');
select lives_ok($$select public.review_duty_correction('c3000000-0000-4000-8000-000000000002', 'approved', 'Confirmed duplicate')$$,
                'independent safety reviewer approves the void');
select pg_temp.as_postgres();
select ok(not exists (select 1 from public.v_duty_events_effective where id = 'f0000000-0000-4000-8000-000000000003'),
          'voided event leaves the effective view');
select results_eq($$select kind::text, status::text, origin::text, correction_id from public.duty_status_events
                     where supersedes_event_id = 'f0000000-0000-4000-8000-000000000003'$$,
                  $$values ('void', null::text, 'correction', 'c3000000-0000-4000-8000-000000000002'::uuid)$$,
                  'a void row (origin correction) supersedes the target');
select is((select status::text from public.duty_status_events where id = 'f0000000-0000-4000-8000-000000000003'),
          'on_duty_not_driving', 'voided original row is untouched');

-- edit approved by safety (requested by the dispatcher)
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select lives_ok($$select public.review_duty_correction('c3000000-0000-4000-8000-000000000001', 'approved', 'Fuel receipt checked')$$,
                'safety approves the dispatcher''s edit');
select pg_temp.as_postgres();
select results_eq($$select status::text, started_at, location_text, notes from public.duty_status_events
                     where id = 'f0000000-0000-4000-8000-000000000001'$$,
                  $$select 'driving'::text, now() - interval '5 hours', 'Orig Loc'::text, 'orig note'::text$$,
                  'edited original row is untouched');
select ok(not exists (select 1 from public.v_duty_events_effective where id = 'f0000000-0000-4000-8000-000000000001'),
          'edited original leaves the effective view');
select results_eq($$select e.status::text, e.origin::text, e.supersedes_event_id, e.location_text, e.created_by
                      from public.v_duty_events_effective e
                     where e.correction_id = 'c3000000-0000-4000-8000-000000000001'$$,
                  $$values ('on_duty_not_driving'::text, 'correction'::text, 'f0000000-0000-4000-8000-000000000001'::uuid,
                            'Orig Loc'::text, 'a0000000-0000-4000-8000-000000000003'::uuid)$$,
                  'the correcting event is effective, supersedes the original and keeps its location');
select results_eq($$select c.status::text, c.reviewed_by, c.review_note, (c.applied_event_id = e.id)
                      from public.duty_event_corrections c
                      join public.duty_status_events e on e.correction_id = c.id
                     where c.id = 'c3000000-0000-4000-8000-000000000001'$$,
                  $$values ('approved'::text, 'a0000000-0000-4000-8000-000000000003'::uuid, 'Fuel receipt checked'::text, true)$$,
                  'correction is approved with reviewer, note and applied event');
select ok((select reviewed_at is not null and requested_at is not null from public.duty_event_corrections
            where id = 'c3000000-0000-4000-8000-000000000001'), 'timestamps recorded');
select ok(exists (select 1 from public.audit_logs
                   where action = 'duty_correction.approved' and record_id = 'c3000000-0000-4000-8000-000000000001'
                     and actor_id = 'a0000000-0000-4000-8000-000000000003' and actor_role = 'safety'),
          'approval is audited (duty_correction.approved)');
select ok(exists (select 1 from public.audit_logs
                   where table_name = 'duty_status_events' and action = 'insert'
                     and new_data ->> 'correction_id' = 'c3000000-0000-4000-8000-000000000001'),
          'the appended event is audited by the row trigger');
select ok(exists (select 1 from public.notifications
                   where recipient_id = 'a0000000-0000-4000-8000-000000000002' and type = 'correction_reviewed'
                     and entity_id = 'c3000000-0000-4000-8000-000000000001'),
          'the requester is notified of the decision');

-- pending only
select pg_temp.as_user('a0000000-0000-4000-8000-000000000005');
select throws_ok($$select public.review_duty_correction('c3000000-0000-4000-8000-000000000001', 'rejected', 'again')$$,
                 'P0001', 'This correction is already approved', 'an approved correction cannot be reviewed again');
select throws_ok($$select public.review_duty_correction('00000000-0000-4000-8000-00000000dead', 'approved', null)$$,
                 'P0001', 'Correction not found', 'unknown correction');

-- reject: note required, no event appended
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select throws_ok($$select public.review_duty_correction('c3000000-0000-4000-8000-000000000004', 'rejected', '  ')$$,
                 'P0001', null, 'rejecting requires a note');
select lives_ok($$select public.review_duty_correction('c3000000-0000-4000-8000-000000000004', 'rejected', 'No evidence of sleeper use')$$,
                'admin rejects with a note');
select pg_temp.as_postgres();
select results_eq($$select status::text, applied_event_id, reviewed_by from public.duty_event_corrections
                     where id = 'c3000000-0000-4000-8000-000000000004'$$,
                  $$values ('rejected'::text, null::uuid, 'a0000000-0000-4000-8000-000000000001'::uuid)$$,
                  'rejected correction has no applied event');
select ok(exists (select 1 from public.v_duty_events_effective where id = 'f0000000-0000-4000-8000-000000000002'),
          'rejection leaves the original effective');
select ok(exists (select 1 from public.audit_logs where action = 'duty_correction.rejected'
                   and record_id = 'c3000000-0000-4000-8000-000000000004'), 'rejection is audited');

-- independence switched off: the requester may approve their own insert
update public.company_settings set require_independent_correction_review = false where id = 1;
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select lives_ok($$select public.review_duty_correction('c3000000-0000-4000-8000-000000000003', 'approved', null)$$,
                'without the independence rule the requester can approve');
select pg_temp.as_postgres();
select results_eq($$select status::text, supersedes_event_id, origin::text from public.v_duty_events_effective
                     where correction_id = 'c3000000-0000-4000-8000-000000000003'$$,
                  $$values ('sleeper_berth'::text, null::uuid, 'correction'::text)$$,
                  'an approved insert appends a new effective event');
update public.company_settings set require_independent_correction_review = true where id = 1;

-- a correction whose target was superseded meanwhile cannot be applied
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
insert into public.duty_event_corrections (id, driver_id, kind, target_event_id, proposed_status, proposed_started_at, reason)
values ('c3000000-0000-4000-8000-000000000006', 'd0000000-0000-4000-8000-000000000001', 'edit',
        'f0000000-0000-4000-8000-000000000002', 'off_duty', now() - interval '110 minutes', 'Off duty began ten minutes later');
select pg_temp.as_postgres();
select set_config('app.applying_correction', 'on', true);
insert into public.duty_event_corrections (id, driver_id, kind, proposed_status, proposed_started_at, reason, requested_by)
values ('c3000000-0000-4000-8000-000000000007', 'd0000000-0000-4000-8000-000000000001', 'insert', 'off_duty',
        now() - interval '100 minutes', 'Fixture to supersede the target', 'a0000000-0000-4000-8000-000000000001');
insert into public.duty_status_events (driver_id, status, started_at, origin, supersedes_event_id, correction_id)
values ('d0000000-0000-4000-8000-000000000001', 'off_duty', now() - interval '100 minutes', 'correction',
        'f0000000-0000-4000-8000-000000000002', 'c3000000-0000-4000-8000-000000000007');
select set_config('app.applying_correction', 'off', true);
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select throws_ok($$select public.review_duty_correction('c3000000-0000-4000-8000-000000000006', 'approved', null)$$,
                 'P0001', null, 'approval is refused when the original was already superseded');

-- ---------------------------------------------------------------------------
-- cancel_duty_correction: requester only, pending only
-- ---------------------------------------------------------------------------
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select throws_ok($$select public.cancel_duty_correction('c3000000-0000-4000-8000-000000000006')$$,
                 '42501', null, 'only the requester can cancel');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select lives_ok($$select public.cancel_duty_correction('c3000000-0000-4000-8000-000000000006')$$, 'requester cancels');
select is((select status::text from public.duty_event_corrections where id = 'c3000000-0000-4000-8000-000000000006'),
          'cancelled', 'status is cancelled');
select throws_ok($$select public.cancel_duty_correction('c3000000-0000-4000-8000-000000000006')$$,
                 'P0001', null, 'a cancelled correction cannot be cancelled again');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select throws_ok($$select public.review_duty_correction('c3000000-0000-4000-8000-000000000006', 'approved', null)$$,
                 'P0001', null, 'a cancelled correction cannot be reviewed');
select is(pg_temp.affected($$update public.duty_event_corrections set status = 'approved' where id = 'c3000000-0000-4000-8000-000000000006'$$),
          0, 'corrections still cannot be updated directly');

-- ---------------------------------------------------------------------------
-- import_eld_duty_events: admin/safety only, idempotent by (driver_id, source_ref)
-- ---------------------------------------------------------------------------
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select throws_ok($$select * from public.import_eld_duty_events('[{"row_no":2,"driver_id":"d0000000-0000-4000-8000-000000000001","status":"driving","started_at":"2026-01-01T00:00:00Z","source_ref":"X"}]'::jsonb)$$,
                 '42501', null, 'dispatcher cannot import duty events');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
create temp table eld_payload as
select jsonb_build_array(
         jsonb_build_object('row_no', 2, 'driver_id', 'd0000000-0000-4000-8000-000000000001', 'status', 'off_duty',
                            'started_at', now() - interval '30 hours', 'location_text', 'Yard', 'source_ref', 'QA-ELD-1'),
         jsonb_build_object('row_no', 3, 'driver_id', 'd0000000-0000-4000-8000-000000000001', 'status', 'on_duty_not_driving',
                            'started_at', now() - interval '20 hours', 'source_ref', 'QA-ELD-2')) as p;
select is((select count(*)::int from public.import_eld_duty_events((select p from eld_payload)) where inserted), 2,
          'first import inserts both rows');
select is((select count(*)::int from public.import_eld_duty_events((select p from eld_payload)) where inserted), 0,
          're-import is idempotent (nothing inserted)');
select is((select count(*)::int from public.import_eld_duty_events((select p from eld_payload))), 2,
          'every input row is reported back');
select pg_temp.as_postgres();
select results_eq($$select origin::text, created_by from public.duty_status_events where source_ref = 'QA-ELD-1'$$,
                  $$values ('eld_import'::text, 'a0000000-0000-4000-8000-000000000003'::uuid)$$,
                  'imported rows have origin eld_import and the importer as author');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select throws_ok($$select * from public.import_eld_duty_events('[{"row_no":2,"driver_id":"d0000000-0000-4000-8000-000000000001","status":"driving","started_at":"2026-01-01T00:00:00Z","source_ref":""}]'::jsonb)$$,
                 '22023', null, 'source_ref is required');

-- ---------------------------------------------------------------------------
-- HOS service helpers: service role only
-- ---------------------------------------------------------------------------
select throws_ok($$select * from public.hos_stale_drivers(null, 15, 10)$$, '42501', null,
                 'authenticated users cannot call hos_stale_drivers');
select throws_ok($$select public.hos_insert_notifications('[]'::jsonb)$$, '42501', null,
                 'authenticated users cannot call hos_insert_notifications');
select pg_temp.as_service();
select ok(exists (select 1 from public.hos_stale_drivers(array['d0000000-0000-4000-8000-000000000001'::uuid], 15, 10)),
          'a driver without a snapshot is stale');
create temp table hos_n as
select jsonb_build_array(jsonb_build_object(
  'recipient_id', 'a0000000-0000-4000-8000-000000000003', 'type', 'hos_violation', 'severity', 'critical',
  'title', 'HOS violation — test', 'body', 'b', 'link_path', '/hos/d0000000-0000-4000-8000-000000000001',
  'entity_table', 'drivers', 'entity_id', 'd0000000-0000-4000-8000-000000000001',
  'dedupe_key', 'hos_violation:test:1')) as p;
select is(public.hos_insert_notifications((select p from hos_n)), 1, 'HOS notification inserted');
select is(public.hos_insert_notifications((select p from hos_n)), 0, 'HOS notification deduped by (recipient, dedupe_key)');

-- ---------------------------------------------------------------------------
-- v_driver_current_status: a fresh snapshot with can_drive = false → unavailable (§4.1)
-- ---------------------------------------------------------------------------
select pg_temp.as_postgres();
select is((select availability from public.v_driver_current_status where driver_id = 'd0000000-0000-4000-8000-000000000001'),
          'available', 'without a snapshot the driver is available');
insert into public.hos_calculations (driver_id, as_of, ruleset_version, input_hash, can_drive, alert_level,
                                     drive_remaining_min, shift_remaining_min, break_remaining_min,
                                     cycle_remaining_min, cycle_used_min, result, computed_at)
values ('d0000000-0000-4000-8000-000000000001', now() - interval '2 hours', 'test', 'old', false, 'out_of_hours',
        0, 0, 0, 0, 4200, '{}', now() - interval '2 hours');
select is((select availability from public.v_driver_current_status where driver_id = 'd0000000-0000-4000-8000-000000000001'),
          'available', 'a stale (> 30 min) snapshot does not change availability');
insert into public.hos_calculations (driver_id, as_of, ruleset_version, input_hash, can_drive, alert_level,
                                     drive_remaining_min, shift_remaining_min, break_remaining_min,
                                     cycle_remaining_min, cycle_used_min, result, computed_at)
values ('d0000000-0000-4000-8000-000000000001', now(), 'test', 'new', false, 'out_of_hours',
        0, 0, 0, 0, 4200, '{}', now());
select is((select availability from public.v_driver_current_status where driver_id = 'd0000000-0000-4000-8000-000000000001'),
          'unavailable', 'a fresh snapshot with can_drive = false makes the driver unavailable');

select * from finish();
rollback;
