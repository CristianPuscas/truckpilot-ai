-- =============================================================================
-- TruckPilot AI — LOCAL DEMO SEED (docs/ARCHITECTURE_PLAN.md §8)
--
-- *** DEMO DATA — ENTIRELY FICTITIOUS. NEVER APPLY TO PRODUCTION. ***
-- Applied only by `supabase db reset` (local / preview). No real carriers, people,
-- DOT/MC numbers, phone numbers (555-01xx is the reserved fictional range) or
-- addresses. Emails use the reserved `.test` TLD. CDL numbers start with DEMO.
--
-- All times are generated relative to now() so the demo stays current.
-- No auth users are created here: scripts/seed-demo-users.ts creates
--   demo.admin@ / demo.dispatcher@ / demo.dispatcher2@ / demo.safety@truckpilot-demo.test
-- When those profiles appear, the local-only trigger at the bottom of this file
-- (schema `demo`, not exposed through the API) attaches the user-dependent demo
-- rows: drivers.dispatcher_id, documents metadata, 1 pending + 1 approved log
-- correction, 1 safety review, and 3 notifications per demo user.
-- hos_calculations stays EMPTY: the HOS engine (TypeScript, Phase 3) computes it.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Company (the UI shows a "Demo data" banner while company_name starts with DEMO)
-- -----------------------------------------------------------------------------
update public.company_settings
   set company_name           = 'DEMO — Acme Freight (fictitious)',
       usdot_number           = null,
       mc_number              = null,
       home_terminal_timezone = 'America/Chicago',
       home_terminal_address  = '123 Demo St, Dallas, TX 75201 (fictitious)'
 where id = 1;

-- -----------------------------------------------------------------------------
-- Drivers: 12 (10 active, 1 on_leave, 1 inactive). dispatcher_id stays NULL here.
--   CDL expiring within 30 days: DEMO-003, DEMO-007. Expired medical card: DEMO-008.
-- -----------------------------------------------------------------------------
insert into public.drivers
  (driver_code, full_name, phone, email, cdl_number, cdl_state, cdl_class,
   cdl_expires_on, medical_card_expires_on, employment_status, hire_date, termination_date, timezone, notes)
values
  ('DEMO-001','Demo Driver Alpha',  '+1 555-0101','alpha@truckpilot-demo.test',  'DEMO0000001','TX','A', current_date + 610, current_date + 290, 'active',   current_date - 1400, null, 'America/Chicago',  'DEMO DATA — fictitious. Scenario: fresh driver, just started a new shift.'),
  ('DEMO-002','Demo Driver Bravo',  '+1 555-0102','bravo@truckpilot-demo.test',  'DEMO0000002','TX','A', current_date + 480, current_date + 200, 'active',   current_date - 1100, null, 'America/Chicago',  'DEMO DATA — fictitious. Scenario: mid-shift driving (team lead with Delta).'),
  ('DEMO-003','Demo Driver Charlie','+1 555-0103','charlie@truckpilot-demo.test','DEMO0000003','TX','A', current_date + 12,  current_date + 150, 'active',   current_date - 800,  null, 'America/Chicago',  'DEMO DATA — fictitious. Scenario: on a mid-shift break. CDL expires soon.'),
  ('DEMO-004','Demo Driver Delta',  '+1 555-0104','delta@truckpilot-demo.test',  'DEMO0000004','TX','A', current_date + 700, current_date + 330, 'active',   current_date - 650,  null, 'America/Chicago',  'DEMO DATA — fictitious. Scenario: in the sleeper berth (team co-driver).'),
  ('DEMO-005','Demo Driver Echo',   '+1 555-0105','echo@truckpilot-demo.test',   'DEMO0000005','TX','A', current_date + 390, current_date + 120, 'active',   current_date - 500,  null, 'America/New_York', 'DEMO DATA — fictitious. Scenario: close to the 11-hour driving limit.'),
  ('DEMO-006','Demo Driver Foxtrot','+1 555-0106','foxtrot@truckpilot-demo.test','DEMO0000006','TX','A', current_date + 820, current_date + 365, 'active',   current_date - 420,  null, 'America/Chicago',  'DEMO DATA — fictitious. Scenario: split sleeper berth (7 h + 3 h pair).'),
  ('DEMO-007','Demo Driver Golf',   '+1 555-0107','golf@truckpilot-demo.test',   'DEMO0000007','TX','A', current_date + 25,  current_date + 240, 'active',   current_date - 365,  null, 'America/Chicago',  'DEMO DATA — fictitious. Scenario: out of cycle hours. CDL expires soon.'),
  ('DEMO-008','Demo Driver Hotel',  '+1 555-0108','hotel@truckpilot-demo.test',  'DEMO0000008','TX','A', current_date + 530, current_date - 5,   'active',   current_date - 300,  null, 'America/Denver',   'DEMO DATA — fictitious. Scenario: 34-hour restart in progress. Medical card EXPIRED.'),
  ('DEMO-009','Demo Driver Indigo', '+1 555-0109','indigo@truckpilot-demo.test', 'DEMO0000009','TX','A', current_date + 900, current_date + 400, 'active',   current_date - 60,   null, 'America/Chicago',  'DEMO DATA — fictitious. Scenario: no duty-status data recorded yet.'),
  ('DEMO-010','Demo Driver Juliet', '+1 555-0110','juliet@truckpilot-demo.test', 'DEMO0000010','TX','B', current_date + 950, current_date + 500, 'active',   current_date - 30,   null, 'America/Chicago',  'DEMO DATA — fictitious. Scenario: new hire, no duty-status data yet.'),
  ('DEMO-011','Demo Driver Kilo',   '+1 555-0111','kilo@truckpilot-demo.test',   'DEMO0000011','TX','A', current_date + 300, current_date + 180, 'on_leave', current_date - 2000, null, 'America/Chicago',  'DEMO DATA — fictitious. On leave.'),
  ('DEMO-012','Demo Driver Lima',   '+1 555-0112','lima@truckpilot-demo.test',   'DEMO0000012','TX','A', current_date + 200, current_date + 90,  'inactive', current_date - 1500, null, 'America/Chicago',  'DEMO DATA — fictitious. Inactive record.');

-- -----------------------------------------------------------------------------
-- Trucks (10) and trailers (12). VINs are regex-valid fictitious values (1DEMTRK...).
-- -----------------------------------------------------------------------------
insert into public.trucks
  (unit_number, vin, make, model, model_year, license_plate, plate_state, status, odometer_miles,
   eld_device_serial, annual_inspection_due_on, registration_expires_on, notes)
select 'DEMO-T1' || lpad(i::text, 2, '0'),
       '1DEMTRK' || lpad(i::text, 10, '0'),
       'DemoMotors', 'Hauler ' || (1 + i % 3),
       (2018 + i % 6)::smallint,
       'DEMO' || lpad(i::text, 3, '0'), 'TX',
       (case i when 9 then 'in_shop' when 10 then 'out_of_service' else 'active' end)::public.equipment_status,
       180000 + i * 23117,
       'DEMO-ELD-' || lpad(i::text, 4, '0'),
       case i when 9 then current_date - 3 else current_date + 60 + i * 17 end,
       case i when 3 then current_date + 20 else current_date + 120 + i * 11 end,
       'DEMO DATA — fictitious'
  from generate_series(1, 10) i;

insert into public.trailers
  (unit_number, vin, make, model, model_year, license_plate, plate_state, status, trailer_type, length_ft,
   annual_inspection_due_on, registration_expires_on, notes)
select 'DEMO-TR2' || lpad(i::text, 2, '0'),
       '1DEMTRL' || lpad(i::text, 10, '0'),
       'DemoTrailers', 'Box ' || (1 + i % 2),
       (2016 + i % 8)::smallint,
       'DEMOT' || lpad(i::text, 3, '0'), 'TX',
       (case i when 12 then 'retired' else 'active' end)::public.equipment_status,
       (case when i <= 6 then 'dry_van' when i <= 9 then 'reefer' when i = 10 then 'flatbed'
             when i = 11 then 'step_deck' else 'dry_van' end)::public.trailer_type,
       (case when i in (10, 11) then 48 else 53 end)::smallint,
       current_date + 45 + i * 13,
       case i when 5 then current_date + 9 else current_date + 150 + i * 7 end,
       'DEMO DATA — fictitious'
  from generate_series(1, 12) i;

-- -----------------------------------------------------------------------------
-- Driver ↔ equipment assignments: 8 active (incl. 1 team: Bravo + Delta), 1 closed
-- -----------------------------------------------------------------------------
insert into public.driver_assignments (driver_id, co_driver_id, truck_id, trailer_id, effective_from, effective_to, notes)
select d.id, cd.id, t.id, tr.id, now() - (x.from_days || ' days')::interval,
       case when x.to_days is null then null else now() - (x.to_days || ' days')::interval end,
       'DEMO DATA — fictitious'
  from (values
          ('DEMO-001', null,       'DEMO-T101', 'DEMO-TR201', 120, null),
          ('DEMO-002', 'DEMO-004', 'DEMO-T102', 'DEMO-TR207', 90,  null),
          ('DEMO-003', null,       'DEMO-T103', 'DEMO-TR202', 200, null),
          ('DEMO-005', null,       'DEMO-T104', 'DEMO-TR208', 75,  null),
          ('DEMO-006', null,       'DEMO-T105', 'DEMO-TR203', 60,  null),
          ('DEMO-007', null,       'DEMO-T106', 'DEMO-TR204', 45,  null),
          ('DEMO-008', null,       'DEMO-T107', 'DEMO-TR210', 30,  null),
          ('DEMO-009', null,       'DEMO-T108', 'DEMO-TR205', 20,  null),
          ('DEMO-010', null,       'DEMO-T109', null,         50,  25)
       ) as x(driver_code, co_code, truck_unit, trailer_unit, from_days, to_days)
  join public.drivers d on d.driver_code = x.driver_code
  left join public.drivers cd on cd.driver_code = x.co_code
  left join public.trucks t on t.unit_number = x.truck_unit
  left join public.trailers tr on tr.unit_number = x.trailer_unit;

-- -----------------------------------------------------------------------------
-- Duty-status events: ~9 days for 8 drivers (DEMO-001 … DEMO-008)
-- -----------------------------------------------------------------------------
create function pg_temp.ev(p_code text, p_at timestamptz, p_status public.duty_status,
                           p_origin public.duty_event_origin default 'eld_import', p_loc text default null)
returns void language sql as $$
  -- created_at = when the event happened: the demo log reads as recorded live (the HOS
  -- service only records violations once a driver's log has settled, docs/HOS_ENGINE.md §7).
  insert into public.duty_status_events (driver_id, status, started_at, origin, location_text, source_ref, notes, created_at)
  select d.id, p_status, p_at, p_origin, p_loc,
         case when p_origin = 'eld_import'
              then 'DEMO-ELD-' || p_code || '-' || floor(extract(epoch from p_at))::bigint end,
         'DEMO DATA — fictitious', least(p_at, now())
    from public.drivers d where d.driver_code = p_code
$$;

-- Standard 10 h shift: 30 min pre-trip, 4.5 h drive, 30 min break, 4 h drive, 30 min post-trip.
create function pg_temp.std_day(p_code text, p_start timestamptz)
returns void language plpgsql as $$
begin
  perform pg_temp.ev(p_code, p_start,                                'on_duty_not_driving', 'eld_import', 'Demo Yard, Dallas, TX');
  perform pg_temp.ev(p_code, p_start + interval '30 minutes',        'driving');
  perform pg_temp.ev(p_code, p_start + interval '5 hours',           'off_duty');
  perform pg_temp.ev(p_code, p_start + interval '5 hours 30 minutes','driving');
  perform pg_temp.ev(p_code, p_start + interval '9 hours 30 minutes','on_duty_not_driving');
  perform pg_temp.ev(p_code, p_start + interval '10 hours',          'off_duty');
end $$;

-- Long 13 h shift: 1 h on duty, 5 h drive, 30 min break, 5.5 h drive, 1.5 h on duty.
create function pg_temp.long_day(p_code text, p_start timestamptz)
returns void language plpgsql as $$
begin
  perform pg_temp.ev(p_code, p_start,                                 'on_duty_not_driving', 'eld_import', 'Demo Yard, Dallas, TX');
  perform pg_temp.ev(p_code, p_start + interval '1 hour',             'driving');
  perform pg_temp.ev(p_code, p_start + interval '6 hours',            'off_duty');
  perform pg_temp.ev(p_code, p_start + interval '6 hours 30 minutes', 'driving');
  perform pg_temp.ev(p_code, p_start + interval '12 hours',           'on_duty_not_driving');
  perform pg_temp.ev(p_code, p_start + interval '13 hours',           'off_duty');
end $$;

do $$
declare
  n   timestamptz := date_trunc('minute', now());
  k   int;
  rec record;
begin
  -- Background history: one 9.5 h on-duty shift per day, days 9..2 ago (driver-specific
  -- start offset), with days 5 and 4 off (a 34 h restart "weekend"), so the 70 h/8-day
  -- cycle stays realistic (8 straight days would be 76 h and a cycle violation).
  for rec in select * from (values
      ('DEMO-001', 6), ('DEMO-002', 7), ('DEMO-003', 8), ('DEMO-004', 5),
      ('DEMO-005', 9), ('DEMO-006', 4), ('DEMO-008', 10)) v(code, off_h)
  loop
    perform pg_temp.ev(rec.code, n - make_interval(days => 9, hours => rec.off_h + 12), 'off_duty');
    for k in reverse 9..2 loop
      continue when k in (5, 4);
      perform pg_temp.std_day(rec.code, n - make_interval(days => k, hours => rec.off_h));
    end loop;
  end loop;

  -- DEMO-001 Alpha — fresh driver: off ~44 h, on duty (pre-trip) 20 min ago.
  perform pg_temp.ev('DEMO-001', n - interval '20 minutes', 'on_duty_not_driving', 'manual', 'Demo Yard, Dallas, TX');

  -- DEMO-002 Bravo — mid-shift driving (team lead; took over from Delta 3.5 h ago).
  perform pg_temp.ev('DEMO-002', n - interval '4 hours',            'on_duty_not_driving', 'manual', 'Demo Truck Stop, Waco, TX');
  perform pg_temp.ev('DEMO-002', n - interval '3 hours 30 minutes', 'driving', 'manual');

  -- DEMO-003 Charlie — on break: 5 h 05 m driving, off duty for the last 25 min.
  perform pg_temp.ev('DEMO-003', n - interval '6 hours',            'on_duty_not_driving', 'manual', 'Demo Yard, Dallas, TX');
  perform pg_temp.ev('DEMO-003', n - interval '5 hours 30 minutes', 'driving', 'manual');
  perform pg_temp.ev('DEMO-003', n - interval '25 minutes',         'off_duty', 'manual', 'Demo Rest Area, Temple, TX');

  -- DEMO-004 Delta — sleeper berth (team co-driver) after an 8.5 h driving stint.
  perform pg_temp.ev('DEMO-004', n - interval '13 hours',            'on_duty_not_driving', 'manual', 'Demo Yard, Dallas, TX');
  perform pg_temp.ev('DEMO-004', n - interval '12 hours 30 minutes', 'driving', 'manual');
  perform pg_temp.ev('DEMO-004', n - interval '8 hours',             'off_duty', 'manual');
  perform pg_temp.ev('DEMO-004', n - interval '7 hours 30 minutes',  'driving', 'manual');
  perform pg_temp.ev('DEMO-004', n - interval '3 hours 30 minutes',  'sleeper_berth', 'manual', 'Demo Truck Stop, Waco, TX');

  -- DEMO-005 Echo — near the 11 h limit: 5 h + 5.5 h = 10.5 h driving this shift, still driving.
  perform pg_temp.ev('DEMO-005', n - interval '11 hours 30 minutes', 'on_duty_not_driving', 'manual', 'Demo Yard, Dallas, TX');
  perform pg_temp.ev('DEMO-005', n - interval '11 hours',            'driving', 'manual');
  perform pg_temp.ev('DEMO-005', n - interval '6 hours',             'off_duty', 'manual');
  perform pg_temp.ev('DEMO-005', n - interval '5 hours 30 minutes',  'driving', 'manual');

  -- DEMO-006 Foxtrot — split sleeper 7/3: drive 5 h, SB 7 h, drive 3 h, off 3 h, driving again.
  perform pg_temp.ev('DEMO-006', n - interval '20 hours',            'on_duty_not_driving', 'manual', 'Demo Yard, Dallas, TX');
  perform pg_temp.ev('DEMO-006', n - interval '19 hours 30 minutes', 'driving', 'manual');
  perform pg_temp.ev('DEMO-006', n - interval '14 hours 30 minutes', 'sleeper_berth', 'manual');
  perform pg_temp.ev('DEMO-006', n - interval '7 hours 30 minutes',  'driving', 'manual');
  perform pg_temp.ev('DEMO-006', n - interval '4 hours 30 minutes',  'off_duty', 'manual');
  perform pg_temp.ev('DEMO-006', n - interval '1 hour 30 minutes',   'driving', 'manual');

  -- DEMO-007 Golf — out of cycle: 2 standard days then 7 consecutive 13 h days; off since.
  perform pg_temp.ev('DEMO-007', n - make_interval(days => 9, hours => 15), 'off_duty');
  for k in reverse 9..8 loop
    perform pg_temp.std_day('DEMO-007', n - make_interval(days => k, hours => 3));
  end loop;
  for k in reverse 7..1 loop
    perform pg_temp.long_day('DEMO-007', n - make_interval(days => k, hours => 3));
  end loop;

  -- DEMO-008 Hotel — 34 h restart in progress: last shift ended 20 h ago.
  perform pg_temp.ev('DEMO-008', n - interval '30 hours',            'on_duty_not_driving', 'manual', 'Demo Yard, Dallas, TX');
  perform pg_temp.ev('DEMO-008', n - interval '29 hours 30 minutes', 'driving', 'manual');
  perform pg_temp.ev('DEMO-008', n - interval '25 hours',            'off_duty', 'manual');
  perform pg_temp.ev('DEMO-008', n - interval '24 hours 30 minutes', 'driving', 'manual');
  perform pg_temp.ev('DEMO-008', n - interval '20 hours 30 minutes', 'on_duty_not_driving', 'manual');
  perform pg_temp.ev('DEMO-008', n - interval '20 hours',            'off_duty', 'manual', 'Demo Terminal, Dallas, TX');
end
$$;

-- -----------------------------------------------------------------------------
-- Loads: 25 across all statuses, with assignments and status history.
-- Triggers are disabled for this block only, so the history can carry realistic
-- past timestamps (the transition/history triggers always stamp now()).
-- -----------------------------------------------------------------------------
alter table public.loads disable trigger user;
alter table public.load_assignments disable trigger user;
alter table public.load_status_history disable trigger user;

create function pg_temp.mk_load(
  p_status public.load_status, p_driver text, p_co text, p_truck text, p_trailer text,
  p_broker text, p_pu_city text, p_pu_state text, p_de_city text, p_de_state text,
  p_pickup_at timestamptz, p_delivery_at timestamptz, p_created_at timestamptz,
  p_rate_cents bigint, p_miles numeric, p_commodity text, p_weight int,
  p_equipment public.trailer_type, p_late_min int default -45, p_cancel_reason text default null)
returns uuid language plpgsql as $$
declare
  v_id      uuid := gen_random_uuid();
  v_path    public.load_status[] := array['available','assigned','dispatched','picked_up','in_transit','delivered'];
  v_rank    int  := coalesce(array_position(v_path, p_status), 0);
  v_pick    timestamptz;
  v_deliv   timestamptz;
  v_assign  timestamptz := least(p_created_at + interval '1 hour', now());
  v_driver  uuid;
  v_co      uuid;
  v_hist    jsonb := '[]';
  h         jsonb;
  v_prev    public.load_status;
begin
  if v_rank >= 4 then v_pick := least(p_pickup_at + interval '15 minutes', now()); end if;
  if v_rank = 6 then v_deliv := least(p_delivery_at + make_interval(mins => p_late_min), now()); end if;

  insert into public.loads (id, status, broker_name, broker_mc, broker_reference,
    pickup_facility, pickup_address, pickup_city, pickup_state, pickup_postal_code, pickup_at,
    delivery_facility, delivery_address, delivery_city, delivery_state, delivery_postal_code, delivery_at,
    actual_pickup_at, actual_delivery_at, rate_cents, miles, deadhead_miles, commodity, weight_lbs,
    equipment_type, special_instructions, cancelled_reason, created_at, updated_at)
  values (v_id, p_status, p_broker, null, 'DEMO-REF-' || upper(substr(md5(v_id::text), 1, 6)),
    'Demo Shipper — ' || p_pu_city, '100 Demo Industrial Pkwy', p_pu_city, p_pu_state, null, p_pickup_at,
    'Demo Receiver — ' || p_de_city, '200 Demo Commerce Dr', p_de_city, p_de_state, null, p_delivery_at,
    v_pick, v_deliv, p_rate_cents, p_miles, round((p_miles * 0.08)::numeric, 1), p_commodity, p_weight,
    p_equipment, '[DEMO] Fictitious load for demonstration only. Check in at the demo gate.',
    p_cancel_reason, p_created_at, greatest(p_created_at, coalesce(v_deliv, v_pick, v_assign)));

  select id into v_driver from public.drivers where driver_code = p_driver;
  select id into v_co from public.drivers where driver_code = p_co;

  if v_driver is not null then
    insert into public.load_assignments (load_id, driver_id, co_driver_id, truck_id, trailer_id,
                                         assigned_at, assigned_by, unassigned_at, note)
    values (v_id, v_driver, v_co,
            (select id from public.trucks where unit_number = p_truck),
            (select id from public.trailers where unit_number = p_trailer),
            v_assign, null,
            case when p_status in ('available','cancelled') then least(p_created_at + interval '5 hours', now()) end,
            'DEMO DATA — fictitious');
  end if;

  -- status history
  v_hist := v_hist || jsonb_build_array(jsonb_build_object('s','available','t',p_created_at));
  if p_status = 'cancelled' then
    if v_driver is not null then
      v_hist := v_hist || jsonb_build_array(jsonb_build_object('s','assigned','t',v_assign));
    end if;
    v_hist := v_hist || jsonb_build_array(jsonb_build_object('s','cancelled','t',least(p_created_at + interval '5 hours', now())));
  else
    if v_rank >= 2 then v_hist := v_hist || jsonb_build_array(jsonb_build_object('s','assigned','t',v_assign)); end if;
    if v_rank >= 3 then v_hist := v_hist || jsonb_build_array(jsonb_build_object('s','dispatched','t',least(p_created_at + interval '3 hours', now()))); end if;
    if v_rank >= 4 then v_hist := v_hist || jsonb_build_array(jsonb_build_object('s','picked_up','t',v_pick)); end if;
    if v_rank >= 5 then v_hist := v_hist || jsonb_build_array(jsonb_build_object('s','in_transit','t',least(v_pick + interval '30 minutes', now()))); end if;
    if v_rank >= 6 then v_hist := v_hist || jsonb_build_array(jsonb_build_object('s','delivered','t',v_deliv)); end if;
  end if;

  v_prev := null;
  for h in select * from jsonb_array_elements(v_hist) loop
    insert into public.load_status_history (load_id, from_status, to_status, changed_at, changed_by, note)
    values (v_id, v_prev, (h ->> 's')::public.load_status, (h ->> 't')::timestamptz, null,
            case when (h ->> 's') = 'cancelled' then p_cancel_reason end);
    v_prev := (h ->> 's')::public.load_status;
  end loop;
  return v_id;
end $$;

do $$
declare
  n timestamptz := date_trunc('minute', now());
  ex text := 'Example Logistics (Demo)';
  sb text := 'Sample Brokerage (Demo)';
  tf text := 'Test Freight Partners (Demo)';
begin
  -- delivered (8; 7 within the last 30 days)
  perform pg_temp.mk_load('delivered','DEMO-001',null,'DEMO-T101','DEMO-TR201', ex,'Dallas','TX','Houston','TX',  n - interval '3 days',  n - interval '2 days 2 hours',  n - interval '5 days',  185000, 239,  'Packaged dry goods (demo)', 38000, 'dry_van');
  perform pg_temp.mk_load('delivered','DEMO-003',null,'DEMO-T103','DEMO-TR202', sb,'Fort Worth','TX','Oklahoma City','OK', n - interval '5 days', n - interval '4 days 3 hours', n - interval '7 days', 210000, 205, 'Paper products (demo)', 41000, 'dry_van', 70);
  perform pg_temp.mk_load('delivered','DEMO-005',null,'DEMO-T104','DEMO-TR208', tf,'Houston','TX','San Antonio','TX', n - interval '7 days', n - interval '6 days 4 hours', n - interval '9 days', 160000, 197, 'Frozen vegetables (demo)', 36000, 'reefer');
  perform pg_temp.mk_load('delivered','DEMO-002','DEMO-004','DEMO-T102','DEMO-TR207', ex,'Dallas','TX','Denver','CO', n - interval '10 days', n - interval '8 days 20 hours', n - interval '12 days', 520000, 795, 'Chilled beverages (demo)', 42000, 'reefer');
  perform pg_temp.mk_load('delivered','DEMO-006',null,'DEMO-T105','DEMO-TR203', sb,'Austin','TX','Memphis','TN', n - interval '14 days', n - interval '13 days', n - interval '16 days', 410000, 640, 'Household goods (demo)', 30000, 'dry_van');
  perform pg_temp.mk_load('delivered','DEMO-007',null,'DEMO-T106','DEMO-TR204', tf,'Dallas','TX','Little Rock','AR', n - interval '19 days', n - interval '18 days 6 hours', n - interval '21 days', 245000, 320, 'Auto parts (demo)', 39000, 'dry_van');
  perform pg_temp.mk_load('delivered','DEMO-008',null,'DEMO-T107','DEMO-TR210', ex,'El Paso','TX','Phoenix','AZ', n - interval '27 days', n - interval '26 days', n - interval '29 days', 300000, 430, 'Building materials (demo)', 44000, 'flatbed');
  perform pg_temp.mk_load('delivered','DEMO-001',null,'DEMO-T101','DEMO-TR201', sb,'Dallas','TX','Shreveport','LA', n - interval '41 days', n - interval '40 days 16 hours', n - interval '43 days', 150000, 190, 'Canned goods (demo)', 40000, 'dry_van');

  -- in transit (3; Golf's is overdue)
  perform pg_temp.mk_load('in_transit','DEMO-002','DEMO-004','DEMO-T102','DEMO-TR207', ex,'Dallas','TX','Kansas City','MO', n - interval '13 hours', n + interval '9 hours', n - interval '2 days', 365000, 510, 'Refrigerated produce (demo)', 40000, 'reefer');
  perform pg_temp.mk_load('in_transit','DEMO-005',null,'DEMO-T104','DEMO-TR208', tf,'Houston','TX','New Orleans','LA', n - interval '11 hours 30 minutes', n + interval '3 hours', n - interval '1 day 6 hours', 235000, 348, 'Frozen seafood (demo)', 37000, 'reefer');
  perform pg_temp.mk_load('in_transit','DEMO-007',null,'DEMO-T106','DEMO-TR204', sb,'San Antonio','TX','Albuquerque','NM', n - interval '30 hours', n - interval '2 hours', n - interval '3 days', 330000, 720, 'Retail fixtures (demo)', 28000, 'dry_van');

  -- picked up (2)
  perform pg_temp.mk_load('picked_up','DEMO-003',null,'DEMO-T103','DEMO-TR202', ex,'Dallas','TX','Austin','TX', n - interval '5 hours 45 minutes', n + interval '20 hours', n - interval '1 day', 120000, 195, 'Office supplies (demo)', 22000, 'dry_van');
  perform pg_temp.mk_load('picked_up','DEMO-009',null,'DEMO-T108','DEMO-TR205', tf,'Fort Worth','TX','Tulsa','OK', n - interval '2 hours', n + interval '1 day', n - interval '1 day 4 hours', 140000, 260, 'Lumber (demo)', 45000, 'dry_van');

  -- dispatched (2)
  perform pg_temp.mk_load('dispatched','DEMO-001',null,'DEMO-T101','DEMO-TR201', sb,'Dallas','TX','Lubbock','TX', n + interval '2 hours', n + interval '1 day', n - interval '20 hours', 175000, 345, 'Agricultural supplies (demo)', 39000, 'dry_van');
  perform pg_temp.mk_load('dispatched','DEMO-009',null,'DEMO-T108','DEMO-TR205', ex,'Tulsa','OK','Wichita','KS', n + interval '1 day 4 hours', n + interval '1 day 16 hours', n - interval '6 hours', 98000, 176, 'Machinery parts (demo)', 33000, 'dry_van');

  -- assigned (3)
  perform pg_temp.mk_load('assigned','DEMO-003',null,'DEMO-T103','DEMO-TR202', tf,'Austin','TX','Corpus Christi','TX', n + interval '2 days', n + interval '2 days 6 hours', n - interval '5 hours', 90000, 215, 'Electronics (demo)', 18000, 'dry_van');
  perform pg_temp.mk_load('assigned','DEMO-005',null,'DEMO-T104','DEMO-TR208', sb,'New Orleans','LA','Jackson','MS', n + interval '1 day 8 hours', n + interval '1 day 16 hours', n - interval '4 hours', 110000, 190, 'Frozen poultry (demo)', 41000, 'reefer');
  perform pg_temp.mk_load('assigned','DEMO-002','DEMO-004','DEMO-T102','DEMO-TR207', ex,'Kansas City','MO','Chicago','IL', n + interval '1 day 2 hours', n + interval '1 day 14 hours', n - interval '8 hours', 340000, 510, 'Dairy products (demo)', 40000, 'reefer');

  -- available (5)
  perform pg_temp.mk_load('available',null,null,null,null, ex,'Dallas','TX','Atlanta','GA', n + interval '1 day', n + interval '2 days 6 hours', n - interval '3 hours', 450000, 780, 'Consumer goods (demo)', 35000, 'dry_van');
  perform pg_temp.mk_load('available',null,null,null,null, sb,'Houston','TX','Nashville','TN', n + interval '2 days', n + interval '3 days 2 hours', n - interval '2 hours', 420000, 785, 'Paper rolls (demo)', 43000, 'dry_van');
  perform pg_temp.mk_load('available',null,null,null,null, tf,'San Antonio','TX','Laredo','TX', n + interval '1 day 6 hours', n + interval '1 day 12 hours', n - interval '1 hour', 85000, 157, 'Produce (demo)', 30000, 'reefer');
  perform pg_temp.mk_load('available',null,null,null,null, ex,'Fort Worth','TX','Amarillo','TX', n + interval '3 days', n + interval '3 days 8 hours', n - interval '50 minutes', 160000, 340, 'Steel coils (demo)', 46000, 'flatbed');
  perform pg_temp.mk_load('available',null,null,null,null, sb,'Dallas','TX','Birmingham','AL', n + interval '4 days', n + interval '5 days', n - interval '30 minutes', 390000, 640, 'Bottled water (demo)', 44000, 'dry_van');

  -- cancelled (2: one never assigned, one assigned then cancelled)
  perform pg_temp.mk_load('cancelled',null,null,null,null, tf,'Dallas','TX','Tyler','TX', n - interval '8 days', n - interval '7 days 18 hours', n - interval '10 days', 70000, 100, 'Furniture (demo)', 15000, 'dry_van', -45, '[DEMO] Shipper cancelled the order.');
  perform pg_temp.mk_load('cancelled','DEMO-006',null,'DEMO-T105','DEMO-TR203', ex,'Waco','TX','Abilene','TX', n - interval '6 days', n - interval '5 days 18 hours', n - interval '7 days', 95000, 185, 'Building supplies (demo)', 37000, 'flatbed', -45, '[DEMO] Equipment mismatch; broker re-tendered.');
end
$$;

alter table public.loads enable trigger user;
alter table public.load_assignments enable trigger user;
alter table public.load_status_history enable trigger user;

-- -----------------------------------------------------------------------------
-- Violations (manual / audit / roadside sources only — never 'hos_engine' in seed)
-- -----------------------------------------------------------------------------
insert into public.violations (driver_id, rule, severity, status, source, occurred_at, ended_at, over_by_min,
                               description, details, resolution_note, resolved_at, detected_at)
select d.id, x.rule::public.violation_rule, x.severity::public.violation_severity, x.status::public.violation_status,
       x.source::public.violation_source, now() - x.occ, now() - x.occ + x.dur, x.over_by,
       x.descr, jsonb_build_object('demo', true), x.res_note,
       case when x.res_note is not null then now() - x.occ + interval '2 days' end,
       now() - x.occ + interval '6 hours'
  from (values
    ('DEMO-007','hos_70_8_cycle','high','open','audit', interval '1 day 4 hours', interval '2 hours', 120,
       '[DEMO] Fictitious audit finding: on-duty time appears to exceed the 70-hour/8-day cycle.', null::text),
    ('DEMO-005','form_and_manner','low','under_review','manual', interval '4 days', interval '0 minutes', null::int,
       '[DEMO] Fictitious: missing shipping document number on a daily log.', null),
    ('DEMO-003','missing_log','medium','resolved','manual', interval '12 days', interval '0 minutes', null,
       '[DEMO] Fictitious: one day of logs was missing and later supplied.', '[DEMO] Driver supplied the missing log; coaching provided.'),
    ('DEMO-008','medical_card_expired','medium','confirmed','roadside_inspection', interval '3 days', interval '0 minutes', null,
       '[DEMO] Fictitious roadside note: medical examiner''s certificate expired.', null)
  ) as x(code, rule, severity, status, source, occ, dur, over_by, descr, res_note)
  join public.drivers d on d.driver_code = x.code;

-- =============================================================================
-- LOCAL-ONLY demo attachment for demo users (schema `demo`, not exposed via API).
-- Fires when a demo profile (…@truckpilot-demo.test) is created or (re)activated.
-- Idempotent; failures only raise a WARNING so user creation is never blocked.
-- =============================================================================
create schema if not exists demo;
revoke all on schema demo from public, anon, authenticated;

create or replace function demo.reconcile()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin    uuid;
  v_disp1    uuid;
  v_disp2    uuid;
  v_safety   uuid;
  v_uploader uuid;
  v_reviewer uuid;
  v_req      uuid;
  v_target   uuid;
  v_corr     uuid;
  v_event    uuid;
  v_doc      uuid;
  v_viol     uuid;
  v_review   uuid;
  r          record;
begin
  if (select company_name from public.company_settings where id = 1) not like 'DEMO%' then
    return; -- never touch a non-demo database
  end if;

  select id into v_admin  from public.profiles where email = 'demo.admin@truckpilot-demo.test'       and is_active and role = 'admin';
  select id into v_disp1  from public.profiles where email = 'demo.dispatcher@truckpilot-demo.test'  and is_active and role = 'dispatcher';
  select id into v_disp2  from public.profiles where email = 'demo.dispatcher2@truckpilot-demo.test' and is_active and role = 'dispatcher';
  select id into v_safety from public.profiles where email = 'demo.safety@truckpilot-demo.test'      and is_active and role = 'safety';

  -- 1) "My drivers"
  if v_disp1 is not null then
    update public.drivers set dispatcher_id = v_disp1
     where driver_code in ('DEMO-001','DEMO-002','DEMO-003','DEMO-004','DEMO-009','DEMO-011')
       and dispatcher_id is null;
  end if;
  if v_disp2 is not null then
    update public.drivers set dispatcher_id = v_disp2
     where driver_code in ('DEMO-005','DEMO-006','DEMO-007','DEMO-008','DEMO-010','DEMO-012')
       and dispatcher_id is null;
  end if;

  -- 2) Documents (metadata only; no storage objects exist for them)
  v_uploader := coalesce(v_safety, v_admin, v_disp1, v_disp2);
  v_reviewer := coalesce(v_safety, v_admin);
  if v_uploader is not null and not exists (select 1 from public.documents where notes = 'DEMO DATA — fictitious (metadata only, no file)') then
    for r in
      select x.*, coalesce(d.id, l.id, t.id, '00000000-0000-0000-0000-000000000000'::uuid) as entity_id,
             d.id as driver_id, l.id as load_id, t.id as truck_id
        from (values
          ('cdl',               'CDL — Demo Driver Alpha',           'drivers', 'DEMO-001', null::text, null::text, current_date + 610, true),
          ('medical_card',      'Medical card — Demo Driver Hotel',  'drivers', 'DEMO-008', null, null, current_date - 5,  true),
          ('medical_card',      'Medical card — Demo Driver Charlie','drivers', 'DEMO-003', null, null, current_date + 150, false),
          ('registration',      'Registration — DEMO-T103',          'trucks',  null, null, 'DEMO-T103', current_date + 20, true),
          ('insurance',         'Liability insurance certificate (demo)', 'company', null, null, null, current_date + 15, false),
          ('bol',               'BOL — delivered demo load',         'loads',   null, 'delivered', null, null::date, true),
          ('pod',               'POD — delivered demo load',         'loads',   null, 'delivered', null, null, false),
          ('rate_confirmation', 'Rate confirmation — in-transit demo load', 'loads', null, 'in_transit', null, null, false)
        ) as x(doc_type, title, scope, driver_code, load_status, truck_unit, expires_on, approved)
        left join public.drivers d on d.driver_code = x.driver_code
        left join lateral (select l.id from public.loads l where l.status::text = x.load_status
                            order by l.created_at desc limit 1) l on x.load_status is not null
        left join public.trucks t on t.unit_number = x.truck_unit
    loop
      v_doc := gen_random_uuid();
      insert into public.documents (id, document_type, title, storage_path, file_name, mime_type, size_bytes,
                                    driver_id, load_id, truck_id, issued_on, expires_on, review_status,
                                    reviewed_by, reviewed_at, uploaded_by, uploaded_at, notes)
      values (v_doc, r.doc_type::public.document_type, r.title,
              r.scope || '/' || r.entity_id || '/' || v_doc || '/demo-document.pdf',
              'demo-document.pdf', 'application/pdf', 24576,
              r.driver_id, r.load_id, r.truck_id,
              case when r.expires_on is not null then least(r.expires_on - 365, current_date - 1) end,
              r.expires_on,
              case when r.approved and v_reviewer is not null then 'approved' else 'pending' end::public.document_review_status,
              case when r.approved then v_reviewer end,
              case when r.approved and v_reviewer is not null then now() - interval '1 day' end,
              v_uploader, now() - interval '2 days',
              'DEMO DATA — fictitious (metadata only, no file)');
    end loop;
  end if;

  -- 3) Pending correction (requested by a dispatcher, else anyone)
  v_req := coalesce(v_disp1, v_disp2, v_safety, v_admin);
  if v_req is not null and not exists (select 1 from public.duty_event_corrections
                                        where status = 'pending' and reason like '[DEMO]%') then
    select e.id into v_target
      from public.v_duty_events_effective e join public.drivers d on d.id = e.driver_id
     where d.driver_code = 'DEMO-003' and e.status = 'driving'
       and e.started_at < now() - interval '2 days'
     order by abs(extract(epoch from e.started_at - (now() - interval '3 days')))
     limit 1;
    if v_target is not null then
      insert into public.duty_event_corrections (driver_id, kind, target_event_id, proposed_status,
                                                 proposed_started_at, reason, requested_by)
      select e.driver_id, 'edit', e.id, 'driving', e.started_at + interval '15 minutes',
             '[DEMO] Driver reports the drive segment started 15 minutes later than logged (fictitious).', v_req
        from public.duty_status_events e where e.id = v_target;
    end if;
  end if;

  -- 4) Approved correction (requester and reviewer must differ)
  v_reviewer := case when v_safety is not null and v_safety <> v_req then v_safety
                     when v_admin is not null and v_admin <> v_req then v_admin end;
  if v_req is not null and v_reviewer is not null
     and not exists (select 1 from public.duty_event_corrections
                      where status = 'approved' and reason like '[DEMO]%') then
    select e.id into v_target
      from public.v_duty_events_effective e join public.drivers d on d.id = e.driver_id
     where d.driver_code = 'DEMO-005' and e.status = 'on_duty_not_driving'
       and e.started_at < now() - interval '3 days'
     order by abs(extract(epoch from e.started_at - (now() - interval '4 days')))
     limit 1;
    if v_target is not null then
      insert into public.duty_event_corrections (driver_id, kind, target_event_id, proposed_status,
                                                 proposed_started_at, reason, requested_by)
      select e.driver_id, 'edit', e.id, 'on_duty_not_driving', e.started_at - interval '10 minutes',
             '[DEMO] Pre-trip inspection began 10 minutes earlier than logged (fictitious).', v_req
        from public.duty_status_events e where e.id = v_target
      returning id into v_corr;

      perform set_config('app.applying_correction', 'on', true);
      insert into public.duty_status_events (driver_id, kind, status, started_at, origin,
                                             supersedes_event_id, correction_id, location_text, notes, created_by)
      select c.driver_id, 'status_change', c.proposed_status, c.proposed_started_at, 'correction',
             c.target_event_id, c.id, 'Demo Yard, Dallas, TX', 'DEMO DATA — fictitious (approved correction)', v_reviewer
        from public.duty_event_corrections c where c.id = v_corr
      returning id into v_event;
      perform set_config('app.applying_correction', 'off', true);

      update public.duty_event_corrections
         set status = 'approved', reviewed_by = v_reviewer, reviewed_at = now(),
             review_note = '[DEMO] Verified against fictitious fuel receipt.', applied_event_id = v_event
       where id = v_corr;
    end if;
  end if;

  -- 5) One open safety review with a note
  if v_safety is not null and not exists (select 1 from public.safety_reviews where title like '[DEMO]%') then
    select v.id into v_viol from public.violations v join public.drivers d on d.id = v.driver_id
     where d.driver_code = 'DEMO-007' and v.rule = 'hos_70_8_cycle' limit 1;
    insert into public.safety_reviews (review_type, status, title, summary, driver_id, violation_id,
                                       assigned_to, opened_by, period_start, period_end)
    select 'violation_investigation', 'in_progress', '[DEMO] Cycle-hours audit finding — Demo Driver Golf',
           '[DEMO] Fictitious investigation of an audit finding.', v.driver_id, v.id, v_safety, v_safety,
           current_date - 8, current_date
      from public.violations v where v.id = v_viol
    returning id into v_review;
    if v_review is not null then
      insert into public.safety_review_notes (review_id, author_id, body)
      values (v_review, v_safety, '[DEMO] Requested supporting documents from dispatch (fictitious note).');
    end if;
  end if;

  -- 6) Three notifications per demo user
  for r in select p.id, p.role from public.profiles p
            where p.email::text like 'demo.%@truckpilot-demo.test' and p.is_active
  loop
    insert into public.notifications (recipient_id, type, severity, title, body, link_path, entity_table, entity_id, dedupe_key, created_at)
    values
      (r.id, 'system', 'info', 'Welcome to the TruckPilot AI demo',
       'All companies, drivers, loads and documents here are fictitious demo data.', '/dashboard', null, null, 'demo:welcome', now() - interval '2 days'),
      (r.id, 'cdl_expiring', 'warning', 'CDL expiring soon: Demo Driver Charlie',
       'The CDL for Demo Driver Charlie (DEMO-003) expires in 12 days.', '/drivers/' || (select id from public.drivers where driver_code = 'DEMO-003'),
       'drivers', (select id from public.drivers where driver_code = 'DEMO-003'), 'demo:cdl-charlie', now() - interval '6 hours'),
      (r.id, case when r.role = 'dispatcher' then 'load_status' else 'document_expiring' end::public.notification_type,
       case when r.role = 'dispatcher' then 'warning' else 'critical' end::public.notification_severity,
       case when r.role = 'dispatcher' then 'Delivery overdue: in-transit demo load'
            else 'Medical card expired: Demo Driver Hotel' end,
       case when r.role = 'dispatcher' then 'A fictitious in-transit load is past its scheduled delivery time.'
            else 'The medical card for Demo Driver Hotel (DEMO-008) expired 5 days ago.' end,
       case when r.role = 'dispatcher' then '/loads' else '/drivers/' || (select id from public.drivers where driver_code = 'DEMO-008') end,
       null, null, 'demo:third', now() - interval '1 hour')
    on conflict (recipient_id, dedupe_key) where dedupe_key is not null do nothing;
  end loop;
end
$$;
revoke all on function demo.reconcile() from public, anon, authenticated;

create or replace function demo.on_profile_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email::text like 'demo.%@truckpilot-demo.test' and new.is_active then
    begin
      perform demo.reconcile();
    exception when others then
      raise warning 'TruckPilot demo seed: attaching demo data failed: %', sqlerrm;
    end;
  end if;
  return null;
end
$$;
revoke all on function demo.on_profile_change() from public, anon, authenticated;

create trigger zz_demo_attach_user_data
  after insert or update of role, is_active on public.profiles
  for each row execute function demo.on_profile_change();

-- If demo profiles already exist (e.g. seed re-run without reset), attach now.
select demo.reconcile();
