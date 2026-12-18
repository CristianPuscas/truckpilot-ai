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


-- 07_integrity: load status transitions + history, load/driver assignment guards,
-- actor stamping, timezone defaults/validation, correction request rules.
select plan(34);

select pg_temp.mk_user('a0000000-0000-4000-8000-000000000001', 'in.admin@tests.truckpilot.test', 'admin');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000002', 'in.dispatcher@tests.truckpilot.test', 'dispatcher');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000003', 'in.safety@tests.truckpilot.test', 'safety');
update public.company_settings set home_terminal_timezone = 'America/Phoenix' where id = 1;

-- ---------------------------------------------------------------------------
-- drivers: defaults, actor stamping, validation
-- ---------------------------------------------------------------------------
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
insert into public.drivers (id, driver_code, full_name, cdl_number, cdl_state, cdl_expires_on)
values ('d0000000-0000-4000-8000-000000000001', 'TST-IN-1', 'Integrity One', 'TSTIN0001', 'TX', current_date + 400),
       ('d0000000-0000-4000-8000-000000000002', 'TST-IN-2', 'Integrity Two', 'TSTIN0002', 'TX', current_date + 400),
       ('d0000000-0000-4000-8000-000000000003', 'TST-IN-3', 'Integrity Three', 'TSTIN0003', 'TX', current_date + 400);
select results_eq($$select timezone, created_by, updated_by from public.drivers where id = 'd0000000-0000-4000-8000-000000000001'$$,
                  $$values ('America/Phoenix', 'a0000000-0000-4000-8000-000000000003'::uuid, 'a0000000-0000-4000-8000-000000000003'::uuid)$$,
                  'driver timezone defaults to the company timezone; created_by/updated_by stamped');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
update public.drivers set notes = 'edited', created_by = 'a0000000-0000-4000-8000-000000000001' where id = 'd0000000-0000-4000-8000-000000000001';
select results_eq($$select created_by, updated_by from public.drivers where id = 'd0000000-0000-4000-8000-000000000001'$$,
                  $$values ('a0000000-0000-4000-8000-000000000003'::uuid, 'a0000000-0000-4000-8000-000000000001'::uuid)$$,
                  'created_by is immutable; updated_by follows the editor');
select throws_ok($$update public.drivers set timezone = 'Central' where id = 'd0000000-0000-4000-8000-000000000001'$$, '23514', null,
                 'invalid driver timezone rejected');
select throws_ok($$insert into public.drivers (driver_code, full_name, cdl_number, cdl_state, cdl_expires_on) values ('bad code', 'X', 'TSTIN0009', 'TX', current_date)$$,
                 '23514', null, 'driver_code format enforced');
select throws_ok($$insert into public.drivers (driver_code, full_name, cdl_number, cdl_state, cdl_expires_on) values ('TST-IN-9', 'X', 'TSTIN0001', 'TX', current_date)$$,
                 '23505', null, 'CDL number unique per state');
select throws_ok($$update public.drivers set cdl_state = 'tx' where id = 'd0000000-0000-4000-8000-000000000001'$$, '23514', null,
                 'state code must be two upper-case letters');

-- ---------------------------------------------------------------------------
-- driver_assignments guard
-- ---------------------------------------------------------------------------
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
insert into public.trucks (id, unit_number) values ('c0000000-0000-4000-8000-000000000001', 'TST-IN-T1'), ('c0000000-0000-4000-8000-000000000002', 'TST-IN-T2');
insert into public.driver_assignments (id, driver_id, co_driver_id, truck_id, effective_from)
values ('da000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000002',
        'c0000000-0000-4000-8000-000000000001', now() - interval '1 day');
select results_eq($$select driver_id, assignment_role, truck_unit, partner_driver_name from public.v_driver_current_assignment
                     where assignment_id = 'da000000-0000-4000-8000-000000000001' order by assignment_role$$,
                  $$values ('d0000000-0000-4000-8000-000000000002'::uuid, 'co_driver', 'TST-IN-T1', 'Integrity One'),
                           ('d0000000-0000-4000-8000-000000000001'::uuid, 'primary', 'TST-IN-T1', 'Integrity Two')$$,
                  'team assignment shows up for both drivers');
select throws_ok($$insert into public.driver_assignments (driver_id, truck_id) values ('d0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000002')$$,
                 '23505', null, 'an active co-driver cannot also be an active primary driver');
select throws_ok($$insert into public.driver_assignments (driver_id, truck_id) values ('d0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000001')$$,
                 '23505', null, 'a truck can be in only one active assignment');
select throws_ok($$update public.driver_assignments set truck_id = 'c0000000-0000-4000-8000-000000000002' where id = 'da000000-0000-4000-8000-000000000001'$$,
                 '23514', null, 'assignments cannot be edited in place (close + new row)');
select is(pg_temp.affected($$update public.driver_assignments set effective_to = now() where id = 'da000000-0000-4000-8000-000000000001'$$), 1,
          'assignment can be closed');
select throws_ok($$update public.driver_assignments set effective_to = null where id = 'da000000-0000-4000-8000-000000000001'$$,
                 '23514', null, 'a closed assignment cannot be reopened');
select lives_ok($$insert into public.driver_assignments (driver_id, truck_id) values ('d0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000001')$$,
                'after closing, the truck and driver can be reassigned');

-- ---------------------------------------------------------------------------
-- loads: transitions mirror src/domain/loads/status.ts
-- ---------------------------------------------------------------------------
insert into public.loads (id, broker_name, pickup_address, pickup_city, pickup_state, pickup_at,
                          delivery_address, delivery_city, delivery_state, delivery_at, rate_cents, miles)
values ('b0000000-0000-4000-8000-000000000001', 'Integrity Broker', '1 Test St', 'Testville', 'TX', now() + interval '1 day',
        '2 Test St', 'Testtown', 'TX', now() + interval '2 days', 250000, 500);
select matches((select load_number from public.loads where id = 'b0000000-0000-4000-8000-000000000001'), '^TP-[0-9]{6}$', 'load_number generated as TP-######');
select throws_ok($$insert into public.loads (broker_name, pickup_address, pickup_city, pickup_state, pickup_at, delivery_address, delivery_city, delivery_state, delivery_at, rate_cents, status)
                   values ('B', 'a', 'b', 'TX', now() + interval '1 day', 'c', 'd', 'TX', now() + interval '2 days', 1, 'assigned')$$,
                 'P0001', null, 'a new load cannot start as assigned');
select throws_ok($$update public.loads set status = 'assigned' where id = 'b0000000-0000-4000-8000-000000000001'$$, 'P0001', null,
                 'assigned requires an active load assignment');
select throws_ok($$update public.loads set status = 'delivered' where id = 'b0000000-0000-4000-8000-000000000001'$$, 'P0001', null,
                 'available → delivered is not an allowed transition');
insert into public.load_assignments (id, load_id, driver_id, truck_id)
values ('ab000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000002');
select throws_ok($$insert into public.load_assignments (load_id, driver_id) values ('b0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001')$$,
                 '23505', null, 'only one active assignment per load');
select lives_ok($$update public.loads set status = 'assigned' where id = 'b0000000-0000-4000-8000-000000000001'$$, 'available → assigned');
select lives_ok($$update public.loads set status = 'dispatched' where id = 'b0000000-0000-4000-8000-000000000001'$$, 'assigned → dispatched');
select lives_ok($$update public.loads set status = 'picked_up' where id = 'b0000000-0000-4000-8000-000000000001'$$, 'dispatched → picked_up');
select isnt((select actual_pickup_at from public.loads where id = 'b0000000-0000-4000-8000-000000000001'), null, 'actual_pickup_at stamped');
select throws_ok($$update public.loads set status = 'cancelled', cancelled_reason = 'x' where id = 'b0000000-0000-4000-8000-000000000001'$$, 'P0001', null,
                 'a picked-up load cannot be cancelled');
select lives_ok($$update public.loads set status = 'delivered' where id = 'b0000000-0000-4000-8000-000000000001'$$, 'picked_up → delivered');
select throws_ok($$update public.loads set status = 'in_transit' where id = 'b0000000-0000-4000-8000-000000000001'$$, 'P0001', null, 'delivered is terminal');
select results_eq($$select coalesce(from_status::text, '-'), to_status::text, changed_by from public.load_status_history
                     where load_id = 'b0000000-0000-4000-8000-000000000001' order by id$$,
                  $$values ('-', 'available', 'a0000000-0000-4000-8000-000000000002'::uuid),
                           ('available', 'assigned', 'a0000000-0000-4000-8000-000000000002'::uuid),
                           ('assigned', 'dispatched', 'a0000000-0000-4000-8000-000000000002'::uuid),
                           ('dispatched', 'picked_up', 'a0000000-0000-4000-8000-000000000002'::uuid),
                           ('picked_up', 'delivered', 'a0000000-0000-4000-8000-000000000002'::uuid)$$,
                  'every status change is written to load_status_history with the actor');
select throws_ok($$update public.load_assignments set driver_id = 'd0000000-0000-4000-8000-000000000001' where id = 'ab000000-0000-4000-8000-000000000001'$$,
                 '23514', null, 'load assignment driver cannot be swapped in place');

-- cancelled → available: admin only
insert into public.loads (id, broker_name, pickup_address, pickup_city, pickup_state, pickup_at,
                          delivery_address, delivery_city, delivery_state, delivery_at, rate_cents)
values ('b0000000-0000-4000-8000-000000000002', 'Integrity Broker', '1 Test St', 'Testville', 'TX', now() + interval '1 day',
        '2 Test St', 'Testtown', 'TX', now() + interval '2 days', 1000);
select throws_ok($$update public.loads set status = 'cancelled' where id = 'b0000000-0000-4000-8000-000000000002'$$, '23514', null,
                 'cancelling requires a reason');
update public.loads set status = 'cancelled', cancelled_reason = 'Shipper cancelled' where id = 'b0000000-0000-4000-8000-000000000002';
select throws_ok($$update public.loads set status = 'available' where id = 'b0000000-0000-4000-8000-000000000002'$$, '42501', null,
                 'dispatcher cannot reopen a cancelled load');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select lives_ok($$update public.loads set status = 'available' where id = 'b0000000-0000-4000-8000-000000000002'$$, 'admin can reopen a cancelled load');

-- ---------------------------------------------------------------------------
-- correction requests
-- ---------------------------------------------------------------------------
insert into public.duty_status_events (id, driver_id, status, started_at, origin)
values ('f0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', 'driving', now() - interval '2 hours', 'manual');
select throws_ok($$insert into public.duty_event_corrections (driver_id, kind, target_event_id, reason)
                   values ('d0000000-0000-4000-8000-000000000002', 'void', 'f0000000-0000-4000-8000-000000000001', 'Wrong driver selected')$$,
                 '23514', null, 'correction target must belong to the same driver');
select lives_ok($$insert into public.duty_event_corrections (driver_id, kind, target_event_id, reason)
                  values ('d0000000-0000-4000-8000-000000000001', 'void', 'f0000000-0000-4000-8000-000000000001', 'Duplicate entry by mistake')$$,
                'void correction requested');
select throws_ok($$insert into public.duty_event_corrections (driver_id, kind, target_event_id, reason)
                   values ('d0000000-0000-4000-8000-000000000001', 'void', 'f0000000-0000-4000-8000-000000000001', 'Second pending request')$$,
                 '23505', null, 'only one pending correction per target event');
select throws_ok($$insert into public.duty_event_corrections (driver_id, kind, reason, proposed_started_at)
                   values ('d0000000-0000-4000-8000-000000000001', 'insert', 'Missing status entry', now())$$,
                 '23514', null, 'insert corrections need a proposed status and time');
select pg_temp.as_postgres();

select * from finish();
rollback;
