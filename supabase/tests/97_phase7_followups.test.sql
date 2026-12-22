begin;
create extension if not exists pgtap with schema extensions;

-- ---------------------------------------------------------------------------
-- 97_phase7_followups: Phase 5 follow-ups fixed in Phase 7
-- (migration 20261226000200_phase5_followups.sql)
--   L-1: a signed-in caller must store a note with every violation status change;
--        the service role (HOS engine) is exempt.
--   I-3: revenue counts delivered loads without an active assignment (total, broker,
--        "No driver assigned"), like delivery performance.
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

select plan(10);

select pg_temp.mk_user('a7000000-0000-4000-8000-000000000001', 'p7.admin@tests.truckpilot.test', 'admin');
select pg_temp.mk_user('a7000000-0000-4000-8000-000000000002', 'p7.dispatcher@tests.truckpilot.test', 'dispatcher');
select pg_temp.mk_user('a7000000-0000-4000-8000-000000000003', 'p7.safety@tests.truckpilot.test', 'safety');

insert into public.drivers (id, driver_code, full_name, cdl_number, cdl_state, cdl_expires_on, timezone)
values ('d7000000-0000-4000-8000-000000000001', 'TST-P7-1', 'Phase7 One', 'TSTP70001', 'TX', current_date + 400, 'America/Chicago');
insert into public.trucks (id, unit_number) values ('e7000000-0000-4000-8000-000000000001', 'TST-P7-T1');
insert into public.violations (id, driver_id, rule, severity, status, source, occurred_at, description)
values ('f7000000-0000-4000-8000-000000000001', 'd7000000-0000-4000-8000-000000000001', 'form_and_manner', 'low', 'open', 'manual',
        now() - interval '1 day', 'Phase 7 test violation');

-- ===========================================================================
-- L-1
-- ===========================================================================
select pg_temp.as_user('a7000000-0000-4000-8000-000000000003');
select throws_ok($$update public.violations set status = 'under_review'
                   where id = 'f7000000-0000-4000-8000-000000000001'$$, '23514', null,
                 'L-1: safety cannot move a violation to under review without a note');
select throws_ok($$update public.violations set status = 'under_review', resolution_note = '  '
                   where id = 'f7000000-0000-4000-8000-000000000001'$$, '23514', null,
                 'L-1: a blank note is rejected');
select lives_ok($$update public.violations set status = 'under_review', resolution_note = 'Checking the paper log'
                  where id = 'f7000000-0000-4000-8000-000000000001'$$,
                'L-1: under review with a note');
select lives_ok($$update public.violations set assigned_to = 'a7000000-0000-4000-8000-000000000003'
                  where id = 'f7000000-0000-4000-8000-000000000001'$$,
                'L-1: changes that keep the status need no new note');
select throws_ok($$update public.violations set status = 'open', resolution_note = null
                   where id = 'f7000000-0000-4000-8000-000000000001'$$, '23514', null,
                 'L-1: reopening while clearing the note is rejected');

select pg_temp.as_service();
select lives_ok($$update public.violations set status = 'open', resolution_note = null
                  where id = 'f7000000-0000-4000-8000-000000000001'$$,
                'L-1: the service role (HOS engine reopen) is exempt');
select pg_temp.as_postgres();

-- ===========================================================================
-- I-3: revenue with a delivered load that lost its active assignment
-- ===========================================================================
update public.company_settings set home_terminal_timezone = 'America/Chicago' where id = 1;
insert into public.loads (id, broker_name, pickup_address, pickup_city, pickup_state, pickup_at,
                          delivery_address, delivery_city, delivery_state, delivery_at, rate_cents, miles)
values ('b7000000-0000-4000-8000-000000000001', 'P7 Broker', '1 Test St', 'Testville', 'TX', '2025-03-10 14:00Z',
        '2 Test St', 'Testtown', 'TX', '2025-03-10 22:00Z', 120000, 300),
       ('b7000000-0000-4000-8000-000000000002', 'P7 Broker', '1 Test St', 'Testville', 'TX', '2025-03-10 15:00Z',
        '2 Test St', 'Testtown', 'TX', '2025-03-10 23:00Z', 80000, 100);
do $$
declare s public.load_status; l uuid;
begin
  foreach l in array array['b7000000-0000-4000-8000-000000000001', 'b7000000-0000-4000-8000-000000000002']::uuid[] loop
    insert into public.load_assignments (load_id, driver_id, truck_id)
    values (l, 'd7000000-0000-4000-8000-000000000001', 'e7000000-0000-4000-8000-000000000001');
    foreach s in array array['assigned','dispatched','picked_up','delivered']::public.load_status[] loop
      update public.loads set status = s where id = l;
    end loop;
    update public.loads set actual_pickup_at = '2025-03-10 15:00Z', actual_delivery_at = '2025-03-10 22:30Z' where id = l;
  end loop;
end $$;
-- The second load's assignment ends after delivery (e.g. a data fix); triggers off for this one row.
set local session_replication_role = replica;
update public.load_assignments set assigned_at = '2025-03-10 14:00Z', unassigned_at = '2025-03-11 00:00Z' where load_id = 'b7000000-0000-4000-8000-000000000002';
set local session_replication_role = origin;

select pg_temp.as_user('a7000000-0000-4000-8000-000000000001');
select results_eq(
  $$select dimension, subject_label, loads, revenue_cents from public.report_revenue('2025-03-10', '2025-03-10')
     where subject_label in ('All delivered loads', 'P7 Broker', 'No driver assigned', 'Phase7 One (TST-P7-1)')
     order by dimension, subject_label$$,
  $$values ('broker', 'P7 Broker', 2, 200000::bigint),
           ('driver', 'No driver assigned', 1, 80000::bigint),
           ('driver', 'Phase7 One (TST-P7-1)', 1, 120000::bigint),
           ('total', 'All delivered loads', 2, 200000::bigint)$$,
  'I-3: revenue counts the unassigned delivered load in total, broker and "No driver assigned"');
select is(
  (select count(*)::int from public.report_delivery_performance('2025-03-10', '2025-03-10')
    where load_id in ('b7000000-0000-4000-8000-000000000001', 'b7000000-0000-4000-8000-000000000002')),
  2, 'I-3: delivery performance lists both loads (same population as revenue)');
select is(
  (select sum(loads)::int from public.report_revenue('2025-03-10', '2025-03-10') where dimension = 'driver'),
  (select loads from public.report_revenue('2025-03-10', '2025-03-10') where dimension = 'total'),
  'I-3: per-driver rows add up to the total');
select is(
  (select loads_delivered from public.report_driver_activity('2025-03-10', '2025-03-10')
    where driver_id = 'd7000000-0000-4000-8000-000000000001'),
  1, 'I-3: driver activity credits only the load still assigned to the driver');

select * from finish();
rollback;
