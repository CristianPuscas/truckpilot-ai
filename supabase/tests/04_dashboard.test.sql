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


-- 04_dashboard: v_driver_current_status definitions (incl. on_break), get_dashboard_stats
-- for scope 'mine' (exact fixture counts) and 'all' (deltas vs. pre-fixture snapshot),
-- HOS warnings unknown until the engine writes snapshots, get_fleet_activity, v_recent_activity.
select plan(48);

-- Since Phase 3 the local DB may already hold engine snapshots (written by the dashboard
-- refresh); this test needs a state without any (rolled back at the end).
delete from public.hos_calculations;

select pg_temp.mk_user('a0000000-0000-4000-8000-000000000001', 'db.admin@tests.truckpilot.test', 'admin');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000002', 'db.dispatcher@tests.truckpilot.test', 'dispatcher');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000004', 'db.inactive@tests.truckpilot.test', 'dispatcher', false);

-- snapshot of fleet-wide stats BEFORE the fixture (whatever the seed contains)
create temp table before_all as
select public.get_dashboard_stats('all') as s
  from (select pg_temp.as_user('a0000000-0000-4000-8000-000000000001')) x;
select pg_temp.as_postgres();
grant select on before_all to authenticated;

-- ---------------------------------------------------------------------------
-- Fixture: drivers of dispatcher a…02
-- ---------------------------------------------------------------------------
insert into public.drivers (id, driver_code, full_name, cdl_number, cdl_state, cdl_expires_on, medical_card_expires_on,
                            employment_status, termination_date, dispatcher_id)
select ('d0000000-0000-4000-8000-0000000000' || lpad(i::text, 2, '0'))::uuid, 'TST-DB-' || i, 'Dash Driver ' || i,
       'TSTDB' || lpad(i::text, 4, '0'), 'TX',
       case i when 1 then current_date + 10 when 8 then current_date + 5 else current_date + 1000 end,
       case i when 2 then current_date - 2 else current_date + 1000 end, -- -2: expired in any home-terminal timezone
       (case i when 8 then 'on_leave' when 9 then 'terminated' else 'active' end)::public.employment_status,
       case i when 9 then current_date - 30 end,
       'a0000000-0000-4000-8000-000000000002'
  from generate_series(1, 10) i;

create function pg_temp.ev(p_driver int, p_ago interval, p_status public.duty_status) returns void language sql as $$
  insert into public.duty_status_events (driver_id, status, started_at, origin)
  values (('d0000000-0000-4000-8000-0000000000' || lpad(p_driver::text, 2, '0'))::uuid, p_status, now() - p_ago, 'manual')
$$;
-- D1 driving (+ a future-dated event 3 min ahead that must be ignored)
select pg_temp.ev(1, '2 hours', 'on_duty_not_driving'); select pg_temp.ev(1, '1 hour', 'driving');
select pg_temp.ev(1, '-3 minutes', 'off_duty');
-- D2 on break: drove, off duty for 30 min
select pg_temp.ev(2, '3 hours', 'driving'); select pg_temp.ev(2, '30 minutes', 'off_duty');
-- D3 off duty 11 h after driving → off_duty (not a break any more)
select pg_temp.ev(3, '13 hours', 'driving'); select pg_temp.ev(3, '11 hours', 'off_duty');
-- D4 off duty after sleeper → off_duty
select pg_temp.ev(4, '3 hours', 'sleeper_berth'); select pg_temp.ev(4, '1 hour', 'off_duty');
-- D5 sleeper
select pg_temp.ev(5, '2 hours', 'sleeper_berth');
-- D6 on duty, has an active load
select pg_temp.ev(6, '4 hours', 'on_duty_not_driving');
-- D7 no data; D8 on leave; D9 terminated
-- D10 off duty exactly 10 h after driving → off_duty (boundary)
select pg_temp.ev(10, '12 hours', 'driving'); select pg_temp.ev(10, '10 hours', 'off_duty');

-- loads (driven through the real triggers)
create function pg_temp.mk_load(p_id text, p_pickup interval, p_delivery interval) returns void language sql as $$
  insert into public.loads (id, broker_name, pickup_address, pickup_city, pickup_state, pickup_at,
                            delivery_address, delivery_city, delivery_state, delivery_at, rate_cents, miles)
  values (p_id::uuid, 'Dash Broker', '1 Test St', 'Testville', 'TX', now() + p_pickup,
          '2 Test St', 'Testtown', 'TX', now() + p_delivery, 150000, 300)
$$;
create function pg_temp.assign(p_load text, p_driver int) returns void language sql as $$
  insert into public.load_assignments (load_id, driver_id)
  values (p_load::uuid, ('d0000000-0000-4000-8000-0000000000' || lpad(p_driver::text, 2, '0'))::uuid)
$$;
create function pg_temp.move(p_load text, variadic p_steps public.load_status[]) returns void language plpgsql as $$
declare s public.load_status;
begin
  foreach s in array p_steps loop
    update public.loads set status = s where id = p_load::uuid;
  end loop;
end $$;
-- L1 in transit, overdue
select pg_temp.mk_load('b0000000-0000-4000-8000-000000000001', '-10 hours', '-1 hour');
select pg_temp.assign('b0000000-0000-4000-8000-000000000001', 6);
select pg_temp.move('b0000000-0000-4000-8000-000000000001', 'assigned', 'dispatched', 'picked_up', 'in_transit');
-- L2 assigned (future)
select pg_temp.mk_load('b0000000-0000-4000-8000-000000000002', '1 day', '2 days');
select pg_temp.assign('b0000000-0000-4000-8000-000000000002', 6);
select pg_temp.move('b0000000-0000-4000-8000-000000000002', 'assigned');
-- L3 delivered yesterday; L4 delivered 40 days ago
select pg_temp.mk_load('b0000000-0000-4000-8000-000000000003', '-2 days', '-1 day');
select pg_temp.assign('b0000000-0000-4000-8000-000000000003', 6);
select pg_temp.move('b0000000-0000-4000-8000-000000000003', 'assigned', 'dispatched', 'picked_up', 'delivered');
update public.loads set actual_delivery_at = now() - interval '1 day' where id = 'b0000000-0000-4000-8000-000000000003';
select pg_temp.mk_load('b0000000-0000-4000-8000-000000000004', '-41 days', '-40 days');
select pg_temp.assign('b0000000-0000-4000-8000-000000000004', 3);
select pg_temp.move('b0000000-0000-4000-8000-000000000004', 'assigned', 'dispatched', 'picked_up', 'in_transit', 'delivered');
update public.loads set actual_delivery_at = now() - interval '40 days' where id = 'b0000000-0000-4000-8000-000000000004';
-- L5 available (no driver → not in anyone's "mine")
select pg_temp.mk_load('b0000000-0000-4000-8000-000000000005', '2 days', '3 days');

-- violations and corrections
insert into public.violations (driver_id, rule, severity, status, source, occurred_at, description, resolution_note)
values ('d0000000-0000-4000-8000-000000000001', 'missing_log', 'low', 'open', 'manual', now() - interval '1 day', 'Test open violation', null),
       ('d0000000-0000-4000-8000-000000000002', 'missing_log', 'low', 'resolved', 'manual', now() - interval '2 days', 'Test resolved violation', 'Resolved in test');
insert into public.duty_event_corrections (driver_id, kind, target_event_id, proposed_status, proposed_started_at, reason, requested_by)
select e.driver_id, 'edit', e.id, 'off_duty', e.started_at, 'Test correction request', 'a0000000-0000-4000-8000-000000000002'
  from public.duty_status_events e where e.driver_id = 'd0000000-0000-4000-8000-000000000003' order by e.started_at limit 1;

-- ---------------------------------------------------------------------------
-- v_driver_current_status
-- ---------------------------------------------------------------------------
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select results_eq(
  $$select driver_code, activity_state, availability, coalesce(previous_status::text, '-')
      from public.v_driver_current_status where dispatcher_id = 'a0000000-0000-4000-8000-000000000002'
     order by driver_code collate "C"$$,
  $$values ('TST-DB-1',  'driving',  'unavailable', 'on_duty_not_driving'),
           ('TST-DB-10', 'off_duty', 'available',   'driving'),
           ('TST-DB-2',  'on_break', 'available',   'driving'),
           ('TST-DB-3',  'off_duty', 'available',   'driving'),
           ('TST-DB-4',  'off_duty', 'available',   'sleeper_berth'),
           ('TST-DB-5',  'sleeper',  'available',   '-'),
           ('TST-DB-6',  'on_duty',  'on_load',     '-'),
           ('TST-DB-7',  'no_data',  'available',   '-'),
           ('TST-DB-8',  'no_data',  'inactive',    '-'),
           ('TST-DB-9',  'no_data',  'inactive',    '-')$$,
  'activity_state / availability / previous_status per §4.1 (future events ignored, 10 h boundary)');
select results_eq(
  $$select has_active_load, active_load_id, active_load_status::text from public.v_driver_current_status
     where driver_id = 'd0000000-0000-4000-8000-000000000006'$$,
  $$values (true, 'b0000000-0000-4000-8000-000000000001'::uuid, 'in_transit')$$,
  'active load prefers the in-progress load over a future assigned one');

-- ---------------------------------------------------------------------------
-- get_dashboard_stats('mine') — exact fixture numbers
-- ---------------------------------------------------------------------------
create temp table mine as select public.get_dashboard_stats('mine') as s;
select is((s ->> 'scope'), 'mine', 'scope echoed') from mine;
select is((s ->> 'total_drivers')::int, 9, 'total_drivers excludes terminated') from mine;
select is((s ->> 'active_drivers')::int, 8, 'active_drivers') from mine;
select is((s ->> 'available_drivers')::int, 6, 'available_drivers') from mine;
select is((s ->> 'drivers_on_duty')::int, 2, 'drivers_on_duty = driving + on duty') from mine;
select is((s ->> 'drivers_driving')::int, 1, 'drivers_driving') from mine;
select is((s ->> 'drivers_on_duty_not_driving')::int, 1, 'drivers_on_duty_not_driving') from mine;
select is((s ->> 'drivers_sleeper')::int, 1, 'drivers_sleeper') from mine;
select is((s ->> 'drivers_on_break')::int, 1, 'drivers_on_break') from mine;
select is((s ->> 'drivers_off_duty')::int, 3, 'drivers_off_duty') from mine;
select is((s ->> 'drivers_no_data')::int, 1, 'drivers_no_data (active only)') from mine;
select is((s ->> 'active_loads')::int, 2, 'active_loads') from mine;
select is((s ->> 'pending_deliveries')::int, 1, 'pending_deliveries') from mine;
select is((s ->> 'overdue_deliveries')::int, 1, 'overdue_deliveries') from mine;
select is((s ->> 'completed_loads_30d')::int, 1, 'completed_loads_30d excludes 40-day-old delivery') from mine;
select is((s ->> 'unassigned_loads')::int, 0, 'unassigned loads are not "mine"') from mine;
select is((s ->> 'open_violations')::int, 1, 'open_violations') from mine;
select is((s ->> 'pending_corrections')::int, 1, 'pending_corrections') from mine;
select is((s ->> 'expiring_items')::int, 3, 'expiring_items (2 CDL expiring incl. on-leave driver, 1 medical card expired)') from mine;
select is((s ->> 'expired_items')::int, 1, 'expired_items') from mine;
select is((s -> 'hos_warnings'), 'null'::jsonb, 'hos_warnings is NULL (unknown) without engine snapshots') from mine;
select is((s ->> 'hos_engine_active')::boolean, false, 'hos_engine_active false') from mine;

-- another dispatcher's "mine" is empty
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select is((public.get_dashboard_stats('mine') ->> 'total_drivers')::int, 0, 'admin has no "mine" drivers');

-- ---------------------------------------------------------------------------
-- get_dashboard_stats('all') — deltas against the pre-fixture snapshot
-- ---------------------------------------------------------------------------
create temp table after_all as select public.get_dashboard_stats('all') as s;
select is((a.s ->> 'total_drivers')::int - (b.s ->> 'total_drivers')::int, 9, 'all: total_drivers delta') from after_all a, before_all b;
select is((a.s ->> 'available_drivers')::int - (b.s ->> 'available_drivers')::int, 6, 'all: available_drivers delta') from after_all a, before_all b;
select is((a.s ->> 'drivers_on_break')::int - (b.s ->> 'drivers_on_break')::int, 1, 'all: drivers_on_break delta') from after_all a, before_all b;
select is((a.s ->> 'active_loads')::int - (b.s ->> 'active_loads')::int, 2, 'all: active_loads delta') from after_all a, before_all b;
select is((a.s ->> 'unassigned_loads')::int - (b.s ->> 'unassigned_loads')::int, 1, 'all: unassigned (available) loads delta') from after_all a, before_all b;
select is((a.s ->> 'completed_loads_30d')::int - (b.s ->> 'completed_loads_30d')::int, 1, 'all: completed_loads_30d delta') from after_all a, before_all b;

-- ---------------------------------------------------------------------------
-- HOS snapshots switch the engine on (Phase 3 writes them with the service role)
-- ---------------------------------------------------------------------------
select pg_temp.as_service();
insert into public.hos_calculations (driver_id, as_of, ruleset_version, input_hash, can_drive, alert_level,
                                     drive_remaining_min, shift_remaining_min, break_remaining_min,
                                     cycle_remaining_min, cycle_used_min, result, computed_at)
values ('d0000000-0000-4000-8000-000000000001', now(), 'test', 'h1', true, 'warning', 30, 60, 100, 600, 3600, '{}', now()),
       ('d0000000-0000-4000-8000-000000000005', now(), 'test', 'h2', true, 'violation', 0, 0, 0, 0, 4200, '{}', now() - interval '1 hour'),
       ('d0000000-0000-4000-8000-000000000003', now(), 'test', 'h3', true, 'ok', 600, 800, 480, 3000, 1200, '{}', now());
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select is((public.get_dashboard_stats('mine') ->> 'hos_engine_active')::boolean, true, 'engine active once snapshots exist');
select is((public.get_dashboard_stats('mine') ->> 'hos_warnings')::int, 1, 'hos_warnings counts fresh non-ok snapshots only');

-- errors
select throws_ok($$select public.get_dashboard_stats('everything')$$, '22023', null, 'invalid scope rejected');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000004');
select throws_ok($$select public.get_dashboard_stats('all')$$, '42501', null, 'inactive user cannot read dashboard stats');
select pg_temp.as_anon();
select throws_ok($$select public.get_dashboard_stats('all')$$, '42501', null, 'anon cannot call get_dashboard_stats');
select throws_ok($$select * from public.get_fleet_activity()$$, '42501', null, 'anon cannot call get_fleet_activity');

-- ---------------------------------------------------------------------------
-- get_fleet_activity (scope mine isolates the fixture)
--   driving: D1 1 h (open) + D2 2.5 h + D3 2 h + D10 2 h = 7.5 h
--   on duty (incl. driving): + D1 1 h + D6 4 h = 12.5 h
-- ---------------------------------------------------------------------------
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select is((select count(*) from public.get_fleet_activity()), 14::bigint, 'default 14 days');
select is((select count(*) from public.get_fleet_activity(7)), 7::bigint, '7 days');
select is((select max(day) from public.get_fleet_activity(7)), (now() at time zone app.company_timezone())::date,
          'series ends today (company timezone)');
select ok((select abs(sum(driving_hours) - 7.5) <= 0.2 from public.get_fleet_activity(14, 'mine')), 'mine: driving hours ≈ 7.5');
select ok((select abs(sum(on_duty_hours) - 12.5) <= 0.2 from public.get_fleet_activity(14, 'mine')), 'mine: on-duty hours ≈ 12.5');
select results_eq(
  $$select loads_picked_up, loads_delivered, loads_created from public.get_fleet_activity(1, 'mine')$$,
  $$values (3, 2, 4)$$,
  'mine today: 3 picked up, 2 delivered, 4 created (history is stamped now())');
select throws_ok($$select * from public.get_fleet_activity(0)$$, '22023', null, 'p_days must be >= 1');

-- ---------------------------------------------------------------------------
-- v_recent_activity
-- ---------------------------------------------------------------------------
select ok(exists (select 1 from public.v_recent_activity
                   where kind = 'duty_status' and driver_id = 'd0000000-0000-4000-8000-000000000002'
                     and title = 'Dash Driver 2: Off duty' and link_path like '/hos/%'),
          'recent activity includes effective duty events');
select ok(exists (select 1 from public.v_recent_activity
                   where kind = 'load_status' and entity_id = 'b0000000-0000-4000-8000-000000000001'
                     and title like '%Picked up → In transit'),
          'recent activity includes load status changes');
select ok(not exists (select 1 from public.v_recent_activity where occurred_at > now()),
          'recent activity never shows future-dated events');
select ok(exists (select 1 from public.v_recent_activity where kind = 'correction_requested'
                   and actor_id = 'a0000000-0000-4000-8000-000000000002' and actor_name = 'Test db.dispatcher'),
          'recent activity resolves actor names');
select pg_temp.as_postgres();

select * from finish();
rollback;
