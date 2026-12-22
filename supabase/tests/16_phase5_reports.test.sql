begin;
create extension if not exists pgtap with schema extensions;

-- ---------------------------------------------------------------------------
-- Test helpers (session-local; everything is rolled back at the end).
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

create function pg_temp.as_postgres() returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
end $$;

-- 16_phase5_reports: report RPCs against a hand-built fixture with hand-computed values.
-- Range 2025-01-10 .. 2025-01-11 in America/Chicago (CST, UTC-6):
--   window = [2025-01-10 06:00Z, 2025-01-12 06:00Z).
-- Day-boundary cases: driving 22:00–01:00 local is split across the two days; a delivery
-- at 23:30 local (05:30Z on Jan 12) is IN range; one at 00:30 local Jan 12 (06:30Z) is OUT.
select plan(35);

update public.company_settings set home_terminal_timezone = 'America/Chicago' where id = 1;

select pg_temp.mk_user('a5000000-0000-4000-8000-000000000001', 'rp.admin@tests.truckpilot.test', 'admin');
select pg_temp.mk_user('a5000000-0000-4000-8000-000000000002', 'rp.dispatcher@tests.truckpilot.test', 'dispatcher');
select pg_temp.mk_user('a5000000-0000-4000-8000-000000000003', 'rp.safety@tests.truckpilot.test', 'safety');

insert into public.drivers (id, driver_code, full_name, cdl_number, cdl_state, cdl_expires_on, timezone)
values ('d5000000-0000-4000-8000-000000000001', 'TST-RP-1', 'Report Driver One', 'TSTRP0001', 'TX', current_date + 1000, 'America/Chicago'),
       ('d5000000-0000-4000-8000-000000000002', 'TST-RP-2', 'Report Driver Two', 'TSTRP0002', 'TX', current_date + 1000, 'America/Chicago');
insert into public.trucks (id, unit_number)
values ('e5000000-0000-4000-8000-000000000001', 'TST-RP-T1'),
       ('e5000000-0000-4000-8000-000000000002', 'TST-RP-T2');

-- Local CST time → timestamptz
create function pg_temp.t(p text) returns timestamptz language sql as $$
  select (p::timestamp) at time zone 'America/Chicago'
$$;

-- Driver One (local times):
--   01-09 20:00 off | 01-10 06:00 D | 11:00 ON | 12:00 D | 16:00 SB | 22:00 D | 01-11 01:00 off | 01-12 08:00 D
-- 01-10: off 6, D 5+4+2 = 11, ON 1, SB 6  (24 h)
-- 01-11: D 1, off 23                       (24 h)
insert into public.duty_status_events (driver_id, status, started_at, origin)
select 'd5000000-0000-4000-8000-000000000001', s::public.duty_status, pg_temp.t(t), 'manual'
  from (values ('off_duty', '2025-01-09 20:00'), ('driving', '2025-01-10 06:00'),
               ('on_duty_not_driving', '2025-01-10 11:00'), ('driving', '2025-01-10 12:00'),
               ('sleeper_berth', '2025-01-10 16:00'), ('driving', '2025-01-10 22:00'),
               ('off_duty', '2025-01-11 01:00'), ('driving', '2025-01-12 08:00')) v(s, t);

-- Loads, driven through the real triggers.
create function pg_temp.mk_load(p_id text, p_broker text, p_pickup text, p_delivery text, p_rate bigint,
                                p_miles numeric, p_deadhead numeric) returns void language sql as $$
  insert into public.loads (id, broker_name, pickup_address, pickup_city, pickup_state, pickup_at,
                            delivery_address, delivery_city, delivery_state, delivery_at, rate_cents, miles, deadhead_miles)
  values (p_id::uuid, p_broker, '1 Test St', 'Testville', 'TX', pg_temp.t(p_pickup),
          '2 Test St', 'Testtown', 'TX', pg_temp.t(p_delivery), p_rate, p_miles, p_deadhead)
$$;
create function pg_temp.deliver(p_load text, p_driver text, p_truck text, p_pick text, p_drop text) returns void language plpgsql as $$
declare s public.load_status;
begin
  insert into public.load_assignments (load_id, driver_id, truck_id) values (p_load::uuid, p_driver::uuid, p_truck::uuid);
  foreach s in array array['assigned','dispatched','picked_up','delivered']::public.load_status[] loop
    update public.loads set status = s where id = p_load::uuid;
  end loop;
  update public.loads set actual_pickup_at = pg_temp.t(p_pick), actual_delivery_at = pg_temp.t(p_drop) where id = p_load::uuid;
end $$;

-- L1 Driver One / T1: 10 min after the appointment (on time with the 15-min grace)
select pg_temp.mk_load('b5000000-0000-4000-8000-000000000001', 'RPT Broker A', '2025-01-10 08:00', '2025-01-10 20:00', 200000, 500, 50);
select pg_temp.deliver('b5000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000001',
                       'e5000000-0000-4000-8000-000000000001', '2025-01-10 08:30', '2025-01-10 20:10');
-- L2 Driver One / T1: delivered 23:30 local (05:30Z next day) → in range; 150 min late; no deadhead
select pg_temp.mk_load('b5000000-0000-4000-8000-000000000002', 'RPT Broker B', '2025-01-11 09:00', '2025-01-11 21:00', 100000, 200, null);
select pg_temp.deliver('b5000000-0000-4000-8000-000000000002', 'd5000000-0000-4000-8000-000000000001',
                       'e5000000-0000-4000-8000-000000000001', '2025-01-11 09:00', '2025-01-11 23:30');
-- L3 Driver Two / T2: picked up in range, delivered 00:30 local Jan 12 → outside the delivery range
select pg_temp.mk_load('b5000000-0000-4000-8000-000000000003', 'RPT Broker A', '2025-01-11 10:00', '2025-01-11 18:00', 50000, 100, 10);
select pg_temp.deliver('b5000000-0000-4000-8000-000000000003', 'd5000000-0000-4000-8000-000000000002',
                       'e5000000-0000-4000-8000-000000000002', '2025-01-11 10:00', '2025-01-12 00:30');
-- L4 cancelled (pickup in range); L5 available with pickup 23:30 local (in range); L6 pickup 00:30 Jan 12 (out)
select pg_temp.mk_load('b5000000-0000-4000-8000-000000000004', 'RPT Broker C', '2025-01-10 10:00', '2025-01-10 18:00', 30000, 80, null);
update public.loads set status = 'cancelled', cancelled_reason = 'test' where id = 'b5000000-0000-4000-8000-000000000004';
select pg_temp.mk_load('b5000000-0000-4000-8000-000000000005', 'RPT Broker C', '2025-01-11 23:30', '2025-01-12 08:00', 10000, 40, null);
select pg_temp.mk_load('b5000000-0000-4000-8000-000000000006', 'RPT Broker C', '2025-01-12 00:30', '2025-01-12 08:00', 99900, 999, null);

-- Engine snapshots: one warning in range, one violation just after it (excluded).
insert into public.hos_calculations (driver_id, as_of, ruleset_version, input_hash, can_drive, alert_level,
                                     drive_remaining_min, shift_remaining_min, break_remaining_min,
                                     cycle_remaining_min, cycle_used_min, result, computed_at)
values ('d5000000-0000-4000-8000-000000000001', pg_temp.t('2025-01-10 15:00'), 'test', 'rp1', true, 'warning',
        45, 120, 60, 3000, 1200, '{}', pg_temp.t('2025-01-10 15:00')),
       ('d5000000-0000-4000-8000-000000000001', pg_temp.t('2025-01-12 01:00'), 'test', 'rp2', false, 'violation',
        0, 0, 0, 2000, 2200, '{}', pg_temp.t('2025-01-12 01:00'));

-- Violations: HOS open (counts), HOS dismissed (not an HOS-usage violation), non-HOS open, one out of range.
insert into public.violations (driver_id, rule, severity, status, source, occurred_at, description, resolution_note)
values ('d5000000-0000-4000-8000-000000000001', 'hos_11_hour_driving', 'high', 'open', 'manual', pg_temp.t('2025-01-10 21:00'), 'test', null),
       ('d5000000-0000-4000-8000-000000000001', 'hos_30_min_break', 'low', 'dismissed', 'manual', pg_temp.t('2025-01-10 14:00'), 'test', 'not a violation'),
       ('d5000000-0000-4000-8000-000000000002', 'missing_log', 'medium', 'open', 'manual', pg_temp.t('2025-01-11 12:00'), 'test', null),
       ('d5000000-0000-4000-8000-000000000001', 'hos_14_hour_window', 'high', 'open', 'manual', pg_temp.t('2025-01-12 00:30'), 'test', null);

insert into public.duty_event_corrections (driver_id, kind, proposed_status, proposed_started_at, reason, requested_by, requested_at)
values ('d5000000-0000-4000-8000-000000000002', 'insert', 'on_duty_not_driving', pg_temp.t('2025-01-11 07:00'),
        'Pre-trip inspection was not logged', 'a5000000-0000-4000-8000-000000000003', pg_temp.t('2025-01-11 09:00'));
-- The insert trigger stamps requested_at = now(); move it into the range (triggers off for this one update).
set local session_replication_role = replica;
update public.duty_event_corrections set requested_at = pg_temp.t('2025-01-11 09:00')
 where driver_id = 'd5000000-0000-4000-8000-000000000002';
set local session_replication_role = origin;
insert into public.safety_reviews (review_type, status, title, driver_id, period_start, period_end, opened_by, opened_at, outcome)
values ('log_review', 'closed', 'Weekly log review', 'd5000000-0000-4000-8000-000000000001', '2025-01-03', '2025-01-09',
        'a5000000-0000-4000-8000-000000000003', pg_temp.t('2025-01-10 09:00'), 'coaching');

-- ===========================================================================
-- Driver activity (operations) — as the dispatcher
-- ===========================================================================
select pg_temp.as_user('a5000000-0000-4000-8000-000000000002');
select results_eq(
  $$select drive_hours, on_duty_hours, on_duty_total_hours, sleeper_hours, off_duty_hours, loads_delivered, loaded_miles
      from public.report_driver_activity('2025-01-10', '2025-01-11') where driver_id = 'd5000000-0000-4000-8000-000000000001'$$,
  $$values (12.00::numeric, 1.00::numeric, 13.00::numeric, 6.00::numeric, 29.00::numeric, 2, 700::numeric)$$,
  'driver activity: hours per status split at local midnight, 2 delivered loads, 700 mi');
select results_eq(
  $$select drive_hours, off_duty_hours, loads_delivered, loaded_miles
      from public.report_driver_activity('2025-01-10', '2025-01-11') where driver_id = 'd5000000-0000-4000-8000-000000000002'$$,
  $$values (0::numeric, 0::numeric, 0, 0::numeric)$$,
  'driver activity: active driver without events listed with zeros; load delivered after the range not counted');
select results_eq(
  $$select drive_hours, on_duty_hours, sleeper_hours, off_duty_hours
      from public.report_driver_activity('2025-01-10', '2025-01-10') where driver_id = 'd5000000-0000-4000-8000-000000000001'$$,
  $$values (11.00::numeric, 1.00::numeric, 6.00::numeric, 6.00::numeric)$$,
  'driver activity, one day: the 22:00–01:00 drive counts 2 h on Jan 10; the prior event covers 00:00–06:00');
select results_eq(
  $$select drive_hours, off_duty_hours
      from public.report_driver_activity('2025-01-11', '2025-01-11') where driver_id = 'd5000000-0000-4000-8000-000000000001'$$,
  $$values (1.00::numeric, 23.00::numeric)$$,
  'driver activity, Jan 11: 1 h of the overnight drive');

-- ===========================================================================
-- Miles driven (operations)
-- ===========================================================================
select results_eq(
  $$select dimension, subject_label, loads, loaded_miles, deadhead_miles, total_miles, loads_missing_miles, loads_missing_deadhead
      from public.report_miles_driven('2025-01-10', '2025-01-11')
     where subject_id in ('d5000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000002',
                          'e5000000-0000-4000-8000-000000000001', 'e5000000-0000-4000-8000-000000000002')
     order by dimension$$,
  $$values ('driver', 'Report Driver One (TST-RP-1)', 2, 700::numeric, 50::numeric, 750::numeric, 0, 1),
           ('truck', 'TST-RP-T1', 2, 700::numeric, 50::numeric, 750::numeric, 0, 1)$$,
  'miles driven: loaded + deadhead per driver and truck; missing deadhead counted');

-- ===========================================================================
-- Delivery performance (operations), 15-minute grace and 0-minute grace
-- ===========================================================================
select results_eq(
  $$select r.load_number = l.load_number, r.minutes_late, r.on_time, r.driver_label
      from public.report_delivery_performance('2025-01-10', '2025-01-11', 15) r
      join public.loads l on l.id = r.load_id
     where r.load_id::text like 'b5000000-%' order by r.actual_delivery_at$$,
  $$values (true, 10, true, 'Report Driver One (TST-RP-1)'), (true, 150, false, 'Report Driver One (TST-RP-1)')$$,
  'delivery performance: 10 min late is on time with grace, 150 min late is late; 00:30 local next day excluded');
select results_eq(
  $$select on_time from public.report_delivery_performance('2025-01-10', '2025-01-11', 0)
     where load_id = 'b5000000-0000-4000-8000-000000000001'$$,
  $$values (false)$$,
  'delivery performance: without grace the 10-minute delay is late');
select throws_ok($$select * from public.report_delivery_performance('2025-01-10', '2025-01-11', -1)$$, '22023', null,
  'delivery performance: negative grace refused');

-- ===========================================================================
-- Revenue and load performance (financial) — dispatcher allowed
-- ===========================================================================
select results_eq(
  $$select dimension, subject_label, loads, revenue_cents, avg_revenue_cents, loads_with_miles, loaded_miles, revenue_per_mile
      from public.report_revenue('2025-01-10', '2025-01-11')
     where dimension = 'total' or subject_label like 'RPT Broker%' or subject_id = 'd5000000-0000-4000-8000-000000000001'$$,
  $$values ('total', 'All delivered loads', 2, 300000::bigint, 150000::bigint, 2, 700::numeric, 4.29::numeric),
           ('broker', 'RPT Broker A', 1, 200000::bigint, 200000::bigint, 1, 500::numeric, 4.00::numeric),
           ('broker', 'RPT Broker B', 1, 100000::bigint, 100000::bigint, 1, 200::numeric, 5.00::numeric),
           ('driver', 'Report Driver One (TST-RP-1)', 2, 300000::bigint, 150000::bigint, 2, 700::numeric, 4.29::numeric)$$,
  'revenue: total / broker / driver, revenue per mile = $3,000 / 700 mi');
select results_eq(
  $$select status::text, loads, delivered_with_actuals, avg_planned_transit_hours, avg_actual_transit_hours, revenue_cents, loaded_miles
      from public.report_load_performance('2025-01-10', '2025-01-11')
     where status in ('delivered','cancelled','available') or status is null
     order by 1 nulls last$$,
  $$values ('available', 1, 0, 8.50::numeric, null::numeric, 10000::bigint, 40::numeric),
           ('cancelled', 1, 0, 8.00::numeric, null::numeric, 30000::bigint, 80::numeric),
           ('delivered', 3, 3, 10.67::numeric, 13.56::numeric, 350000::bigint, 800::numeric),
           (null, 5, 3, 9.70::numeric, 13.56::numeric, 390000::bigint, 920::numeric)$$,
  'load performance: by scheduled pickup (23:30 local in, 00:30 next day out); transit averages');
select is((select count(*)::int from public.report_load_performance('2025-01-10', '2025-01-11')), 8,
  'load performance lists every status plus the total row');

-- Financial and compliance access
select throws_ok($$select * from public.report_hos_usage('2025-01-10', '2025-01-11')$$, '42501', null,
  'dispatcher cannot run HOS usage (compliance)');
select throws_ok($$select * from public.report_compliance_events('2025-01-10', '2025-01-11')$$, '42501', null,
  'dispatcher cannot run compliance events');

select pg_temp.as_user('a5000000-0000-4000-8000-000000000003');
select throws_ok($$select * from public.report_revenue('2025-01-10', '2025-01-11')$$, '42501', null,
  'safety cannot run revenue (financial)');
select throws_ok($$select * from public.report_load_performance('2025-01-10', '2025-01-11')$$, '42501', null,
  'safety cannot run load performance (financial)');
select lives_ok($$select * from public.report_miles_driven('2025-01-10', '2025-01-11')$$, 'safety runs operations reports');

-- ===========================================================================
-- HOS usage (compliance) — as safety
-- ===========================================================================
select results_eq(
  $$select days_in_range, days_worked, drive_hours, on_duty_total_hours, avg_drive_hours, avg_on_duty_hours,
           max_drive_hours, max_on_duty_hours, snapshots, warning_snapshots, min_drive_remaining_min,
           min_cycle_remaining_min, hos_violations, near_limit
      from public.report_hos_usage('2025-01-10', '2025-01-11') where driver_id = 'd5000000-0000-4000-8000-000000000001'$$,
  $$values (2, 2, 12.00::numeric, 13.00::numeric, 6.00::numeric, 6.50::numeric, 11.00::numeric, 12.00::numeric,
            1, 1, 45, 3000, 1, true)$$,
  'HOS usage: per-day averages, in-range engine warning, HOS violation (dismissed and out-of-range excluded)');
select results_eq(
  $$select days_worked, snapshots, hos_violations, near_limit
      from public.report_hos_usage('2025-01-10', '2025-01-11') where driver_id = 'd5000000-0000-4000-8000-000000000002'$$,
  $$values (0, 0, 0, false)$$,
  'HOS usage: a non-HOS violation does not make a driver near limits');

-- ===========================================================================
-- Compliance events (compliance)
-- ===========================================================================
select results_eq(
  $$select category, event_type, outcome, events from public.report_compliance_events('2025-01-10', '2025-01-11')
     order by category, event_type, outcome$$,
  $$values ('correction', 'insert', 'pending', 1),
           ('review', 'log_review', 'coaching', 1),
           ('violation', 'hos_11_hour_driving', 'open', 1),
           ('violation', 'hos_30_min_break', 'dismissed', 1),
           ('violation', 'missing_log', 'open', 1)$$,
  'compliance events: by type and outcome; the 00:30-local violation on Jan 12 is outside');

-- ===========================================================================
-- Admin runs everything; anon nothing; range validation
-- ===========================================================================
select pg_temp.as_user('a5000000-0000-4000-8000-000000000001');
select lives_ok($$select * from public.report_driver_activity('2025-01-10', '2025-01-11')$$, 'admin: driver activity');
select lives_ok($$select * from public.report_hos_usage('2025-01-10', '2025-01-11')$$, 'admin: HOS usage');
select lives_ok($$select * from public.report_load_performance('2025-01-10', '2025-01-11')$$, 'admin: load performance');
select lives_ok($$select * from public.report_miles_driven('2025-01-10', '2025-01-11')$$, 'admin: miles driven');
select lives_ok($$select * from public.report_revenue('2025-01-10', '2025-01-11')$$, 'admin: revenue');
select lives_ok($$select * from public.report_delivery_performance('2025-01-10', '2025-01-11')$$, 'admin: delivery performance');
select lives_ok($$select * from public.report_compliance_events('2025-01-10', '2025-01-11')$$, 'admin: compliance events');
select throws_ok($$select * from public.report_driver_activity('2025-01-11', '2025-01-10')$$, '22023', null,
  'reversed range refused');
select throws_ok($$select * from public.report_revenue('2024-01-01', '2025-01-10')$$, '22023', null,
  'range longer than 367 days refused');
select lives_ok($$select * from public.report_revenue('2024-01-10', '2025-01-10')$$, '367-day range accepted');
select throws_ok($$select * from public.report_compliance_events(null, '2025-01-10')$$, '22023', null,
  'missing date refused');

select pg_temp.as_anon();
select throws_ok($$select * from public.report_driver_activity('2025-01-10', '2025-01-11')$$, '42501', null,
  'anon cannot run reports');

select pg_temp.as_postgres();
select is(
  (select bool_and(not p.prosecdef) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'report\_%'),
  true, 'every report RPC is SECURITY INVOKER');
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'report\_%'
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c = 'search_path=""')),
  0, 'every report RPC pins search_path');
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'report\_%' and has_function_privilege('anon', p.oid, 'execute')),
  0, 'anon has no EXECUTE on report RPCs');
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'report\_%' and has_function_privilege('authenticated', p.oid, 'execute')),
  7, 'authenticated can EXECUTE the 7 report RPCs');

select * from finish();
rollback;
