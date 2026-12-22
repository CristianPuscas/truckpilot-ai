begin;
create extension if not exists pgtap with schema extensions;

-- 20261226000600_ops_perf.sql: rewritten v_driver_hos_latest, v_recent_activity and
-- app.report_duty_by_day keep their results. Own fixtures, rolled back.

select plan(9);

insert into public.drivers (id, driver_code, full_name, cdl_number, cdl_state, cdl_expires_on)
values ('d7100000-0000-4000-8000-000000000001', 'TST-P7P-1', 'Phase Seven Perf Driver', 'TSTP7P001', 'TX', current_date + 400);

-- ---------------------------------------------------------------------------
-- v_driver_hos_latest: newest snapshot per driver, every column of hos_calculations
-- ---------------------------------------------------------------------------
insert into public.hos_calculations (id, driver_id, as_of, ruleset_version, input_hash, can_drive, alert_level,
                                     drive_remaining_min, shift_remaining_min, break_remaining_min,
                                     cycle_remaining_min, cycle_used_min, result, computed_at)
values ('c7100000-0000-4000-8000-000000000001', 'd7100000-0000-4000-8000-000000000001', now() - interval '2 hours',
        'test', 'old', true, 'ok', 60, 60, 60, 600, 100, '{}', now() - interval '2 hours'),
       ('c7100000-0000-4000-8000-000000000002', 'd7100000-0000-4000-8000-000000000001', now() - interval '1 minute',
        'test', 'new', false, 'warning', 10, 60, 60, 600, 100, '{}', now() - interval '1 minute');

select is((select id::text from public.v_driver_hos_latest where driver_id = 'd7100000-0000-4000-8000-000000000001'),
          'c7100000-0000-4000-8000-000000000002', 'latest snapshot is the newest one');
select is((select count(*)::int from public.v_driver_hos_latest where driver_id = 'd7100000-0000-4000-8000-000000000001'),
          1, 'one row per driver');
select is((select array_agg(attname::text order by attnum) from pg_attribute
            where attrelid = 'public.v_driver_hos_latest'::regclass and attnum > 0 and not attisdropped),
          (select array_agg(attname::text order by attnum) from pg_attribute
            where attrelid = 'public.hos_calculations'::regclass and attnum > 0 and not attisdropped),
          'view columns are exactly hos_calculations columns');
select ok((select 'security_invoker=true' = any(reloptions) from pg_class where oid = 'public.v_driver_hos_latest'::regclass),
          'v_driver_hos_latest stays security_invoker');

-- ---------------------------------------------------------------------------
-- v_recent_activity: newest duty events still on top; duty branch bounded to 500
-- ---------------------------------------------------------------------------
insert into public.duty_status_events (id, driver_id, status, started_at, origin)
values ('e7100000-0000-4000-8000-000000000001', 'd7100000-0000-4000-8000-000000000001', 'driving',
        ((current_date - 3)::timestamp + interval '22 hours') at time zone app.company_timezone(), 'manual'),
       ('e7100000-0000-4000-8000-000000000002', 'd7100000-0000-4000-8000-000000000001', 'off_duty',
        ((current_date - 2)::timestamp + interval '2 hours') at time zone app.company_timezone(), 'manual'),
       ('e7100000-0000-4000-8000-000000000003', 'd7100000-0000-4000-8000-000000000001', 'on_duty_not_driving',
        now() - interval '1 second', 'manual');
-- 600 older fixture events (2.0–2.6 s ago) so the fixture driver alone fills the newest-500
-- window, whatever other duty events (load-test / e2e data, timestamp ties) exist.
insert into public.duty_status_events (driver_id, status, started_at, origin)
select 'd7100000-0000-4000-8000-000000000001',
       case when i % 2 = 0 then 'on_duty_not_driving' else 'driving' end::public.duty_status,
       now() - interval '2 seconds' - i * interval '1 millisecond', 'manual'
  from generate_series(1, 600) i;

select is((select entity_id::text from public.v_recent_activity where kind = 'duty_status' order by occurred_at desc limit 1),
          'e7100000-0000-4000-8000-000000000003', 'the newest duty event heads the duty activity');
select is((select (count(*), count(*) filter (where driver_id = 'd7100000-0000-4000-8000-000000000001'))::text
             from public.v_recent_activity where kind = 'duty_status'),
          '(500,500)', 'duty-status rows are bounded to the newest 500 events');
select ok((select 'security_invoker=true' = any(reloptions) from pg_class where oid = 'public.v_recent_activity'::regclass),
          'v_recent_activity stays security_invoker');

-- ---------------------------------------------------------------------------
-- app.report_duty_by_day: a segment across local midnight is split per day
-- ---------------------------------------------------------------------------
select is((select drive_min::int from app.report_duty_by_day(current_date - 3, current_date - 2)
            where driver_id = 'd7100000-0000-4000-8000-000000000001' and day = current_date - 3),
          120, 'driving 22:00–24:00 counts on the first day');
select is((select (drive_min::int, off_duty_min::int)::text from app.report_duty_by_day(current_date - 3, current_date - 2)
            where driver_id = 'd7100000-0000-4000-8000-000000000001' and day = current_date - 2),
          '(120,1320)', 'driving 00:00–02:00 and off duty for the rest of the second day');

select * from finish();
rollback;
