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


-- 15_phase5_safety: the /safety module's database rules, exercised as each role through the
-- statements a REST client could send (migration 20261224000100_phase5_safety):
--   * RLS: a dispatcher cannot read or write safety_reviews / notes / audit_logs, cannot change
--     violations and cannot call get_safety_log_reviews_due; safety can.
--   * a dismissed / resolved violation needs a non-blank resolution note;
--   * assignees are active admin / safety users only, and a new assignee is notified;
--   * investigation notes are append-only (even for the service role);
--   * review shape: log_review needs driver + period, violation_investigation a violation,
--     closing needs an outcome;
--   * get_safety_log_reviews_due: active drivers with recent duty events and no closed
--     log_review reaching into the last 7 days.
select plan(40);

select pg_temp.mk_user('a5000000-0000-4000-8000-000000000001', 'p5.admin@tests.truckpilot.test', 'admin');
select pg_temp.mk_user('a5000000-0000-4000-8000-000000000002', 'p5.dispatcher@tests.truckpilot.test', 'dispatcher');
select pg_temp.mk_user('a5000000-0000-4000-8000-000000000003', 'p5.safety@tests.truckpilot.test', 'safety');
select pg_temp.mk_user('a5000000-0000-4000-8000-000000000004', 'p5.safety2@tests.truckpilot.test', 'safety');
select pg_temp.mk_user('a5000000-0000-4000-8000-000000000005', 'p5.gone@tests.truckpilot.test', 'safety', false);

insert into public.drivers (id, driver_code, full_name, cdl_number, cdl_state, cdl_expires_on, employment_status)
values ('d5000000-0000-4000-8000-000000000001', 'TST-P5-1', 'Phase5 One',   'TSTP50001', 'TX', current_date + 400, 'active'),
       ('d5000000-0000-4000-8000-000000000002', 'TST-P5-2', 'Phase5 Two',   'TSTP50002', 'TX', current_date + 400, 'active'),
       ('d5000000-0000-4000-8000-000000000003', 'TST-P5-3', 'Phase5 Leave', 'TSTP50003', 'TX', current_date + 400, 'on_leave'),
       ('d5000000-0000-4000-8000-000000000004', 'TST-P5-4', 'Phase5 Idle',  'TSTP50004', 'TX', current_date + 400, 'active');
insert into public.duty_status_events (driver_id, status, started_at, origin)
values ('d5000000-0000-4000-8000-000000000001', 'on_duty_not_driving', now() - interval '2 days', 'manual'),
       ('d5000000-0000-4000-8000-000000000001', 'off_duty',            now() - interval '2 days' + interval '1 hour', 'manual'),
       ('d5000000-0000-4000-8000-000000000002', 'on_duty_not_driving', now() - interval '3 days', 'manual'),
       ('d5000000-0000-4000-8000-000000000003', 'on_duty_not_driving', now() - interval '1 day', 'manual'),
       ('d5000000-0000-4000-8000-000000000004', 'off_duty',            now() - interval '20 days', 'manual');
insert into public.violations (id, driver_id, rule, severity, status, source, occurred_at, description)
values ('e5000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000001', 'form_and_manner', 'low', 'open', 'manual',
        now() - interval '1 day', 'Test violation one'),
       ('e5000000-0000-4000-8000-000000000002', 'd5000000-0000-4000-8000-000000000002', 'missing_log', 'medium', 'open', 'audit',
        now() - interval '2 days', 'Test violation two');

create function pg_temp.due(p_driver uuid) returns boolean language sql as $$
  select exists (select 1 from public.get_safety_log_reviews_due(7) d where d.driver_id = p_driver)
$$;

select has_column('public', 'safety_reviews', 'load_id', 'safety_reviews.load_id exists');

-- ===========================================================================
-- Dispatcher: no safety module access
-- ===========================================================================
select pg_temp.as_user('a5000000-0000-4000-8000-000000000003');
insert into public.safety_reviews (id, review_type, title, driver_id, violation_id, opened_by)
values ('f5000000-0000-4000-8000-000000000001', 'violation_investigation', 'Investigate one',
        'd5000000-0000-4000-8000-000000000001', 'e5000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-000000000003');
insert into public.safety_review_notes (review_id, author_id, body)
values ('f5000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-000000000003', 'First note');

select pg_temp.as_user('a5000000-0000-4000-8000-000000000002');
select is(pg_temp.visible('select 1 from public.safety_reviews'), 0::bigint, 'dispatcher sees no safety reviews');
select is(pg_temp.visible('select 1 from public.safety_review_notes'), 0::bigint, 'dispatcher sees no review notes');
select is(pg_temp.visible('select 1 from public.audit_logs'), 0::bigint, 'dispatcher sees no audit logs');
select throws_ok($$insert into public.safety_reviews (review_type, title, driver_id, opened_by)
                   values ('driver_compliance', 'Nope', 'd5000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-000000000002')$$,
                 '42501', null, 'dispatcher cannot open a safety review');
select throws_ok($$insert into public.safety_review_notes (review_id, author_id, body)
                   values ('f5000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-000000000002', 'Nope')$$,
                 '42501', null, 'dispatcher cannot add an investigation note');
select is(pg_temp.affected($$update public.violations set status = 'dismissed', resolution_note = 'x'
                             where id = 'e5000000-0000-4000-8000-000000000001'$$), 0,
          'dispatcher cannot change a violation (0 rows)');
select is(pg_temp.affected($$update public.violations set assigned_to = 'a5000000-0000-4000-8000-000000000002'
                             where id = 'e5000000-0000-4000-8000-000000000001'$$), 0,
          'dispatcher cannot assign a violation (0 rows)');
select is(pg_temp.affected($$update public.safety_reviews set status = 'in_progress'$$), 0,
          'dispatcher cannot update a safety review (0 rows)');
select throws_ok($$select * from public.get_safety_log_reviews_due(7)$$, '42501', null,
                 'dispatcher cannot list log reviews due');
select pg_temp.as_anon();
select throws_ok($$select * from public.get_safety_log_reviews_due(7)$$, '42501', null, 'anon cannot call get_safety_log_reviews_due');

-- ===========================================================================
-- Resolution note required (non-blank)
-- ===========================================================================
select pg_temp.as_user('a5000000-0000-4000-8000-000000000003');
select throws_ok($$update public.violations set status = 'resolved', resolution_note = null
                   where id = 'e5000000-0000-4000-8000-000000000001'$$, '23514', null, 'resolving without a note is rejected');
select throws_ok($$update public.violations set status = 'dismissed', resolution_note = '   '
                   where id = 'e5000000-0000-4000-8000-000000000001'$$, '23514', null, 'dismissing with a blank note is rejected');
select lives_ok($$update public.violations set status = 'under_review' where id = 'e5000000-0000-4000-8000-000000000001'$$,
                'moving to under review needs no resolution note in the DB');
select lives_ok($$update public.violations set status = 'resolved', resolution_note = 'Coached the driver'
                  where id = 'e5000000-0000-4000-8000-000000000001'$$, 'safety resolves with a note');
select is((select resolved_by from public.violations where id = 'e5000000-0000-4000-8000-000000000001'),
          'a5000000-0000-4000-8000-000000000003'::uuid, 'resolved_by is the actor');
select isnt((select resolved_at from public.violations where id = 'e5000000-0000-4000-8000-000000000001'), null, 'resolved_at is set');

-- ===========================================================================
-- Assignees: active admin / safety only; a new assignee is notified
-- ===========================================================================
select throws_ok($$update public.violations set assigned_to = 'a5000000-0000-4000-8000-000000000002'
                   where id = 'e5000000-0000-4000-8000-000000000002'$$, 'P0001', null, 'a dispatcher cannot be assigned');
select throws_ok($$update public.violations set assigned_to = 'a5000000-0000-4000-8000-000000000005'
                   where id = 'e5000000-0000-4000-8000-000000000002'$$, 'P0001', null, 'an inactive user cannot be assigned');
select lives_ok($$update public.violations set assigned_to = 'a5000000-0000-4000-8000-000000000004'
                  where id = 'e5000000-0000-4000-8000-000000000002'$$, 'another safety user can be assigned');
select lives_ok($$update public.violations set assigned_to = 'a5000000-0000-4000-8000-000000000003'
                  where id = 'e5000000-0000-4000-8000-000000000002'$$, 'self-assignment works');
select throws_ok($$update public.safety_reviews set assigned_to = 'a5000000-0000-4000-8000-000000000002'
                   where id = 'f5000000-0000-4000-8000-000000000001'$$, 'P0001', null, 'a dispatcher cannot own a safety review');
select pg_temp.as_postgres();
select is((select count(*) from public.notifications
            where recipient_id = 'a5000000-0000-4000-8000-000000000004' and type = 'safety_review_assigned'
              and entity_id = 'e5000000-0000-4000-8000-000000000002'), 1::bigint, 'the new assignee is notified');
select is((select count(*) from public.notifications
            where recipient_id = 'a5000000-0000-4000-8000-000000000003' and type = 'safety_review_assigned'), 0::bigint,
          'self-assignment does not notify');

-- ===========================================================================
-- Append-only notes
-- ===========================================================================
select pg_temp.as_user('a5000000-0000-4000-8000-000000000003');
select is(pg_temp.visible('select 1 from public.safety_review_notes where review_id = ''f5000000-0000-4000-8000-000000000001'''),
          1::bigint, 'safety reads the note');
select throws_ok($$update public.safety_review_notes set body = 'edited' where review_id = 'f5000000-0000-4000-8000-000000000001'$$,
                 '42501', null, 'a note cannot be edited');
select throws_ok($$delete from public.safety_review_notes where review_id = 'f5000000-0000-4000-8000-000000000001'$$,
                 '42501', null, 'a note cannot be deleted');
select throws_ok($$insert into public.safety_review_notes (review_id, author_id, body)
                   values ('f5000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-000000000004', 'as someone else')$$,
                 '42501', null, 'a note cannot be written in another user''s name');
select pg_temp.as_service();
select throws_ok($$update public.safety_review_notes set body = 'svc edit'$$, '42501', null, 'not even the service role edits notes');
select pg_temp.as_postgres();
select is((select body from public.safety_review_notes where review_id = 'f5000000-0000-4000-8000-000000000001'), 'First note',
          'the note is unchanged');

-- ===========================================================================
-- Review shape and closure
-- ===========================================================================
select pg_temp.as_user('a5000000-0000-4000-8000-000000000003');
select throws_ok($$insert into public.safety_reviews (review_type, status, outcome, title, driver_id, opened_by)
                   values ('log_review', 'closed', 'no_action', 'No period', 'd5000000-0000-4000-8000-000000000001',
                           'a5000000-0000-4000-8000-000000000003')$$, '23514', null, 'a log review needs a period');
select throws_ok($$insert into public.safety_reviews (review_type, title, driver_id, opened_by)
                   values ('violation_investigation', 'No violation', 'd5000000-0000-4000-8000-000000000001',
                           'a5000000-0000-4000-8000-000000000003')$$, '23514', null, 'a violation investigation needs the violation');
select throws_ok($$update public.safety_reviews set status = 'closed' where id = 'f5000000-0000-4000-8000-000000000001'$$,
                 '23514', null, 'closing without an outcome is rejected');
select lives_ok($$update public.safety_reviews set status = 'closed', outcome = 'coaching' where id = 'f5000000-0000-4000-8000-000000000001'$$,
                'closing with an outcome works');

-- ===========================================================================
-- Log reviews due
-- ===========================================================================
select ok(pg_temp.due('d5000000-0000-4000-8000-000000000001'), 'driver one (events 2 days ago, never reviewed) is due');
select ok(pg_temp.due('d5000000-0000-4000-8000-000000000002'), 'driver two is due');
select ok(not pg_temp.due('d5000000-0000-4000-8000-000000000003'), 'a driver on leave is not due');
select ok(not pg_temp.due('d5000000-0000-4000-8000-000000000004'), 'a driver without events in 7 days is not due');

insert into public.safety_reviews (review_type, status, outcome, title, driver_id, period_start, period_end, opened_by)
values ('log_review', 'closed', 'no_action', 'Reviewed', 'd5000000-0000-4000-8000-000000000001',
        current_date - 6, current_date, 'a5000000-0000-4000-8000-000000000003'),
       ('log_review', 'closed', 'no_action', 'Old review', 'd5000000-0000-4000-8000-000000000002',
        current_date - 30, current_date - 20, 'a5000000-0000-4000-8000-000000000003');
select ok(not pg_temp.due('d5000000-0000-4000-8000-000000000001'), 'a closed log review covering the last 7 days clears it');
select ok(pg_temp.due('d5000000-0000-4000-8000-000000000002'), 'an old log review does not');

select * from finish();
rollback;
