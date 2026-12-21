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


-- Write outcome with the CURRENT role, always rolled back:
--   'ok' (rows written), 'none' (0 rows: RLS filtered), 'denied' (42501).
create function pg_temp.try_write(p_sql text) returns text language plpgsql as $$
declare n integer;
begin
  begin
    execute p_sql;
    get diagnostics n = row_count;
    raise exception using errcode = 'P0099', message = n::text;
  exception
    when sqlstate 'P0099' then return case when sqlerrm::int > 0 then 'ok' else 'none' end;
    when insufficient_privilege then return 'denied';
  end;
end $$;

-- 08_drivers_assignments (Phase 2): full write matrix for drivers, trucks, trailers and
-- driver_assignments per role (must match PERMISSIONS drivers.write / drivers.delete /
-- fleet.write / fleet.delete / assignments.write), assign_driver_equipment / end_driver_assignment RPCs,
-- assignment uniqueness + co-driver guard, deactivation ending assignments, search indexes,
-- v_drivers_list.
select plan(93);

select pg_temp.mk_user('a0000000-0000-4000-8000-000000000001', 'p2.admin@tests.truckpilot.test', 'admin');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000002', 'p2.dispatcher@tests.truckpilot.test', 'dispatcher');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000003', 'p2.safety@tests.truckpilot.test', 'safety');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000004', 'p2.inactive@tests.truckpilot.test', 'admin', false);

-- ---------------------------------------------------------------------------
-- Fixture (as postgres)
-- ---------------------------------------------------------------------------
insert into public.drivers (id, driver_code, full_name, cdl_number, cdl_state, cdl_expires_on, employment_status, dispatcher_id)
values ('d0000000-0000-4000-8000-000000000001', 'TST-P2-1', 'Phase Two One',   'TSTP20001', 'TX', current_date + 500, 'active', 'a0000000-0000-4000-8000-000000000002'),
       ('d0000000-0000-4000-8000-000000000002', 'TST-P2-2', 'Phase Two Two',   'TSTP20002', 'TX', current_date + 500, 'active', null),
       ('d0000000-0000-4000-8000-000000000003', 'TST-P2-3', 'Phase Two Three', 'TSTP20003', 'TX', current_date + 10,  'active', null),
       ('d0000000-0000-4000-8000-000000000004', 'TST-P2-4', 'Phase Two Four',  'TSTP20004', 'TX', current_date - 5,   'active', null),
       ('d0000000-0000-4000-8000-000000000005', 'TST-P2-5', 'Phase Two Five',  'TSTP20005', 'TX', current_date + 500, 'on_leave', null),
       ('d0000000-0000-4000-8000-000000000009', 'TST-P2-9', 'Phase Two Spare', 'TSTP20009', 'TX', current_date + 500, 'active', null);
insert into public.trucks (id, unit_number, status)
values ('c0000000-0000-4000-8000-000000000001', 'TST-P2-T1', 'active'),
       ('c0000000-0000-4000-8000-000000000002', 'TST-P2-T2', 'active'),
       ('c0000000-0000-4000-8000-000000000003', 'TST-P2-T3', 'retired'),
       ('c0000000-0000-4000-8000-000000000009', 'TST-P2-T9', 'active');
insert into public.trailers (id, unit_number)
values ('e0000000-0000-4000-8000-000000000001', 'TST-P2-R1'),
       ('e0000000-0000-4000-8000-000000000002', 'TST-P2-R2'),
       ('e0000000-0000-4000-8000-000000000009', 'TST-P2-R9');
-- an assignment used by the write matrix (spare driver + spare truck)
insert into public.driver_assignments (id, driver_id, truck_id, effective_from)
values ('da000000-0000-4000-8000-000000000009', 'd0000000-0000-4000-8000-000000000009', 'c0000000-0000-4000-8000-000000000009', now() - interval '2 days');

-- ---------------------------------------------------------------------------
-- A. Write matrix (48): table × op × role → allowed?
--    Every statement is rolled back by try_write, so the same rows are reused.
-- ---------------------------------------------------------------------------
create temp table wm (tbl text, op text, stmt text, allowed text, primary key (tbl, op));
insert into wm values
  ('drivers', 'insert', $$insert into public.drivers (driver_code, full_name, cdl_number, cdl_state, cdl_expires_on) values ('TST-P2-NEW', 'New', 'TSTP2NEW1', 'TX', current_date + 100)$$, 'as'),
  ('drivers', 'update', $$update public.drivers set notes = 'matrix' where id = 'd0000000-0000-4000-8000-000000000002'$$, 'as'),
  ('drivers', 'delete', $$delete from public.drivers where id = 'd0000000-0000-4000-8000-000000000002'$$, 'a'),
  ('trucks', 'insert', $$insert into public.trucks (unit_number) values ('TST-P2-NEW')$$, 'ad'),
  ('trucks', 'update', $$update public.trucks set notes = 'matrix' where id = 'c0000000-0000-4000-8000-000000000002'$$, 'ad'),
  ('trucks', 'delete', $$delete from public.trucks where id = 'c0000000-0000-4000-8000-000000000002'$$, 'a'),      -- fleet.delete
  ('trailers', 'insert', $$insert into public.trailers (unit_number) values ('TST-P2-NEW')$$, 'ad'),
  ('trailers', 'update', $$update public.trailers set notes = 'matrix' where id = 'e0000000-0000-4000-8000-000000000002'$$, 'ad'),
  ('trailers', 'delete', $$delete from public.trailers where id = 'e0000000-0000-4000-8000-000000000002'$$, 'a'),  -- fleet.delete
  ('driver_assignments', 'insert', $$insert into public.driver_assignments (driver_id, trailer_id) values ('d0000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-000000000002')$$, 'ad'),
  ('driver_assignments', 'update', $$update public.driver_assignments set notes = 'matrix' where id = 'da000000-0000-4000-8000-000000000009'$$, 'ad'),
  ('driver_assignments', 'delete', $$delete from public.driver_assignments where id = 'da000000-0000-4000-8000-000000000009'$$, 'a');
grant select on wm to public;

select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select is(pg_temp.try_write(stmt) = 'ok', allowed like '%a%', format('admin %s %s', op, tbl)) from wm order by tbl, op;
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select is(pg_temp.try_write(stmt) = 'ok', allowed like '%d%', format('dispatcher %s %s', op, tbl)) from wm order by tbl, op;
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select is(pg_temp.try_write(stmt) = 'ok', allowed like '%s%', format('safety %s %s', op, tbl)) from wm order by tbl, op;
select pg_temp.as_user('a0000000-0000-4000-8000-000000000004');
select is(pg_temp.try_write(stmt) = 'ok', false, format('inactive %s %s', op, tbl)) from wm order by tbl, op;

-- ---------------------------------------------------------------------------
-- B. assign_driver_equipment (22)
-- ---------------------------------------------------------------------------
select pg_temp.as_postgres();
select has_function('public', 'assign_driver_equipment', array['uuid','uuid','uuid','uuid','text'], 'assign_driver_equipment exists');
select is((select prosecdef from pg_proc where oid = 'public.assign_driver_equipment(uuid,uuid,uuid,uuid,text)'::regprocedure), false,
          'assign_driver_equipment is SECURITY INVOKER');

select pg_temp.as_anon();
select throws_ok($$select public.assign_driver_equipment('d0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001')$$,
                 '42501', null, 'anon cannot call assign_driver_equipment');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select throws_ok($$select public.assign_driver_equipment('d0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001')$$,
                 '42501', 'Only admins and dispatchers can manage equipment assignments', 'safety cannot assign equipment');

select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select isnt(public.assign_driver_equipment('d0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001',
                                           'e0000000-0000-4000-8000-000000000001', null, 'First'), null,
            'dispatcher assigns truck + trailer');
select results_eq($$select truck_id, trailer_id, notes from public.driver_assignments
                     where driver_id = 'd0000000-0000-4000-8000-000000000001' and effective_to is null$$,
                  $$values ('c0000000-0000-4000-8000-000000000001'::uuid, 'e0000000-0000-4000-8000-000000000001'::uuid, 'First')$$,
                  'the assignment is active');
create temp table first_id as
  select id from public.driver_assignments where driver_id = 'd0000000-0000-4000-8000-000000000001' and effective_to is null;
select isnt(public.assign_driver_equipment('d0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002',
                                           'e0000000-0000-4000-8000-000000000001'),
            (select id from first_id), 'reassigning returns a new assignment');
select is((select count(*) from public.driver_assignments where driver_id = 'd0000000-0000-4000-8000-000000000001' and effective_to is null), 1::bigint,
          'exactly one active assignment after reassignment');
select ok((select a.effective_to = b.effective_from
             from public.driver_assignments a, public.driver_assignments b
            where a.id = (select id from first_id)
              and b.driver_id = 'd0000000-0000-4000-8000-000000000001' and b.effective_to is null),
          'old row closed exactly when the new one starts');
select is(public.assign_driver_equipment('d0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002',
                                         'e0000000-0000-4000-8000-000000000001'),
          (select id from public.driver_assignments where driver_id = 'd0000000-0000-4000-8000-000000000001' and effective_to is null),
          'same equipment again is a no-op');
select is((select count(*) from public.driver_assignments where driver_id = 'd0000000-0000-4000-8000-000000000001'), 2::bigint,
          'the no-op did not create a row');
select throws_ok($$select public.assign_driver_equipment('d0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000002')$$,
                 'P0001', 'Truck TST-P2-T2 is already assigned to Phase Two One. End that assignment first.', 'a truck in use is refused by name');
select throws_ok($$select public.assign_driver_equipment('d0000000-0000-4000-8000-000000000002', null, 'e0000000-0000-4000-8000-000000000001')$$,
                 'P0001', 'Trailer TST-P2-R1 is already assigned to Phase Two One. End that assignment first.', 'a trailer in use is refused by name');
select throws_ok($$select public.assign_driver_equipment('d0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000003')$$,
                 'P0001', 'Truck TST-P2-T3 is retired; it cannot be assigned', 'a retired truck cannot be assigned');
select throws_ok($$select public.assign_driver_equipment('d0000000-0000-4000-8000-000000000002', null, null, 'd0000000-0000-4000-8000-000000000002')$$,
                 'P0001', 'A driver cannot be their own co-driver', 'a driver cannot co-drive with themselves');
select throws_ok($$select public.assign_driver_equipment('d0000000-0000-4000-8000-000000000002', null, null, 'd0000000-0000-4000-8000-000000000001')$$,
                 'P0001', 'Phase Two One already has an active assignment of their own. End it first.', 'a primary driver cannot also be a co-driver');
select throws_ok($$select public.assign_driver_equipment('d0000000-0000-4000-8000-000000000005', 'c0000000-0000-4000-8000-000000000001')$$,
                 'P0001', 'Phase Two Five is not active (on leave). Only active drivers can be assigned equipment.', 'drivers on leave cannot be assigned');
select isnt(public.assign_driver_equipment('d0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000001', null,
                                           'd0000000-0000-4000-8000-000000000003'), null,
            'team assignment with a co-driver');
select throws_ok($$select public.assign_driver_equipment('d0000000-0000-4000-8000-000000000003', null, 'e0000000-0000-4000-8000-000000000002')$$,
                 'P0001', 'Phase Two Three is currently co-driver with Phase Two Two. End that assignment first.', 'an active co-driver cannot get their own assignment');
select throws_ok($$select public.assign_driver_equipment('d0000000-0000-4000-8000-000000000004', null, 'e0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000003')$$,
                 'P0001', 'Phase Two Three is already co-driver with Phase Two Two', 'a co-driver cannot be on two teams');
select throws_ok($$insert into public.driver_assignments (driver_id, trailer_id) values ('d0000000-0000-4000-8000-000000000003', 'e0000000-0000-4000-8000-000000000002')$$,
                 '23505', null, 'direct insert: guard_assignment still blocks primary + co-driver');
select throws_ok($$insert into public.driver_assignments (driver_id, truck_id) values ('d0000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-000000000001')$$,
                 '23505', null, 'direct insert: one active assignment per truck (unique index)');
select is(public.assign_driver_equipment('d0000000-0000-4000-8000-000000000001'), null, 'all-null assignment only ends the current one');
select is((select count(*) from public.driver_assignments where driver_id = 'd0000000-0000-4000-8000-000000000001' and effective_to is null), 0::bigint,
          'driver one has no active assignment');

-- ---------------------------------------------------------------------------
-- C. end_driver_assignment (5)
-- ---------------------------------------------------------------------------
create temp table team_id as
  select id from public.driver_assignments where driver_id = 'd0000000-0000-4000-8000-000000000002' and effective_to is null;
grant select on first_id, team_id to public;
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select throws_ok(format('select public.end_driver_assignment(%L)', (select id from team_id)), '42501', null, 'safety cannot end assignments');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select lives_ok(format('select public.end_driver_assignment(%L, %L)', (select id from team_id), 'Shift over'), 'dispatcher ends a team assignment');
select is((select count(*) from public.v_driver_current_assignment
            where driver_id in ('d0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000003')), 0::bigint,
          'both team drivers are now unassigned');
select throws_ok(format('select public.end_driver_assignment(%L)', (select id from team_id)), 'P0001', 'This assignment has already ended',
                 'an ended assignment cannot be ended again');
select pg_temp.as_postgres();
select ok((select count(*) >= 4 from public.audit_logs
            where table_name = 'driver_assignments' and actor_id = 'a0000000-0000-4000-8000-000000000002'),
          'assignment changes are audited with the dispatcher as actor');

-- ---------------------------------------------------------------------------
-- D. Deactivation ends assignments (8)
-- ---------------------------------------------------------------------------
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select public.assign_driver_equipment('d0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001',
                                      'e0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000003');
select public.assign_driver_equipment('d0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000002');

select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select is(pg_temp.affected($$update public.drivers set employment_status = 'inactive' where id = 'd0000000-0000-4000-8000-000000000003'$$), 1,
          'safety deactivates the co-driver');
select is((select count(*) from public.v_driver_current_assignment where driver_id = 'd0000000-0000-4000-8000-000000000003'), 0::bigint,
          'the deactivated co-driver has no active assignment');
select results_eq($$select truck_id, trailer_id, co_driver_id from public.driver_assignments
                     where driver_id = 'd0000000-0000-4000-8000-000000000001' and effective_to is null$$,
                  $$values ('c0000000-0000-4000-8000-000000000001'::uuid, 'e0000000-0000-4000-8000-000000000001'::uuid, null::uuid)$$,
                  'the primary driver keeps the truck and trailer without the co-driver');
select throws_ok($$update public.drivers set employment_status = 'terminated' where id = 'd0000000-0000-4000-8000-000000000001'$$,
                 '23514', null, 'terminating requires a termination date');
select is(pg_temp.affected($$update public.drivers set employment_status = 'terminated', termination_date = current_date
                             where id = 'd0000000-0000-4000-8000-000000000001'$$), 1, 'safety terminates a driver');
select is((select count(*) from public.driver_assignments
            where (driver_id = 'd0000000-0000-4000-8000-000000000001' or truck_id = 'c0000000-0000-4000-8000-000000000001')
              and effective_to is null), 0::bigint,
          'termination ends the assignment and frees the truck');
select is(pg_temp.affected($$update public.drivers set employment_status = 'on_leave' where id = 'd0000000-0000-4000-8000-000000000002'$$), 1,
          'safety puts a driver on leave');
select is((select count(*) from public.driver_assignments where driver_id = 'd0000000-0000-4000-8000-000000000002' and effective_to is null), 1::bigint,
          'on leave keeps the assignment');

-- ---------------------------------------------------------------------------
-- E. Search indexes, v_drivers_list, hard delete (7)
-- ---------------------------------------------------------------------------
select pg_temp.as_postgres();
select throws_ok($$update public.drivers set home_state = 'tx' where id = 'd0000000-0000-4000-8000-000000000002'$$, '23514', null,
                 'home_state must be a 2-letter upper-case code');
select has_index('public', 'drivers', 'drivers_full_name_trgm_idx', 'trigram index on full_name');
select has_index('public', 'drivers', 'drivers_driver_code_trgm_idx', 'trigram index on driver_code');
select has_index('public', 'drivers', 'drivers_cdl_number_trgm_idx', 'trigram index on cdl_number');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select results_eq($$select driver_code, cdl_expiry_state, truck_unit, availability from public.v_drivers_list
                     where driver_code in ('TST-P2-2', 'TST-P2-3', 'TST-P2-4') order by driver_code$$,
                  $$values ('TST-P2-2', 'valid', 'TST-P2-T2', 'inactive'),
                           ('TST-P2-3', 'expiring', null, 'inactive'),
                           ('TST-P2-4', 'expired', null, 'available')$$,
                  'v_drivers_list: expiry state, current truck and availability');
select is((select dispatcher_name from public.v_drivers_list where driver_code = 'TST-P2-1'), 'Test p2.dispatcher',
          'v_drivers_list carries the dispatcher name');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select throws_ok($$delete from public.drivers where id = 'd0000000-0000-4000-8000-000000000001'$$, '23503', null,
                 'a driver with assignment history cannot be hard-deleted');
select is(pg_temp.affected($$delete from public.drivers where id = 'd0000000-0000-4000-8000-000000000005'$$), 1,
          'a driver without history can be hard-deleted by an admin');

select pg_temp.as_postgres();
select * from finish();
rollback;
