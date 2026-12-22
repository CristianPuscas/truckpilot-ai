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


-- 13_phase4_loads: the load status table in src/domain/loads/status.ts and the DB
-- (function AND trigger) agree; a load cannot reach dispatched without an
-- assignment; every status change writes history with its actor (and note);
-- cancel needs a reason; assign/unassign RPC rules; stop timezones; load_notes;
-- the loads RLS matrix per role.
select plan(70);

select pg_temp.mk_user('a0000000-0000-4000-8000-000000000001', 'ld.admin@tests.truckpilot.test', 'admin');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000002', 'ld.dispatcher@tests.truckpilot.test', 'dispatcher');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000003', 'ld.safety@tests.truckpilot.test', 'safety');
select pg_temp.mk_user('a0000000-0000-4000-8000-000000000004', 'ld.inactive@tests.truckpilot.test', 'dispatcher', false);
update public.company_settings set home_terminal_timezone = 'America/Denver' where id = 1;

insert into public.drivers (id, driver_code, full_name, cdl_number, cdl_state, cdl_expires_on, employment_status)
values ('d0000000-0000-4000-8000-000000000001', 'TST-LD-1', 'Loads One',   'TSTLD0001', 'TX', current_date + 400, 'active'),
       ('d0000000-0000-4000-8000-000000000002', 'TST-LD-2', 'Loads Two',   'TSTLD0002', 'TX', current_date + 400, 'active'),
       ('d0000000-0000-4000-8000-000000000003', 'TST-LD-3', 'Loads Three', 'TSTLD0003', 'TX', current_date + 400, 'on_leave');
insert into public.trucks (id, unit_number, status) values
  ('c0000000-0000-4000-8000-000000000001', 'TST-LD-T1', 'active'),
  ('c0000000-0000-4000-8000-000000000002', 'TST-LD-T2', 'active');
update public.trucks set status = 'out_of_service', status_reason = 'Brakes' where id = 'c0000000-0000-4000-8000-000000000002';
insert into public.trailers (id, unit_number, trailer_type) values ('e0000000-0000-4000-8000-000000000001', 'TST-LD-R1', 'dry_van');

create function pg_temp.mk_load(p_id uuid, p_ref text) returns uuid language sql as $$
  insert into public.loads (id, broker_name, broker_reference, pickup_address, pickup_city, pickup_state, pickup_at,
                            delivery_address, delivery_city, delivery_state, delivery_at, rate_cents, miles)
  values (p_id, 'Loads Test Broker', p_ref, '1 Test St', 'Testville', 'TX', now() + interval '1 day',
          '2 Test St', 'Testtown', 'OK', now() + interval '2 days', 250000, 500)
  returning id
$$;

-- BEGIN GENERATED: load status fixture (src/domain/loads/status.ts)
-- Do not edit by hand: run `npm run db:gen-load-status` after changing status.ts.
create temp table fx_load_transitions (from_status public.load_status, to_status public.load_status, allowed boolean) on commit drop;
insert into fx_load_transitions values
  ('available', 'assigned', true),
  ('available', 'dispatched', false),
  ('available', 'picked_up', false),
  ('available', 'in_transit', false),
  ('available', 'delivered', false),
  ('available', 'cancelled', true),
  ('assigned', 'available', true),
  ('assigned', 'dispatched', true),
  ('assigned', 'picked_up', false),
  ('assigned', 'in_transit', false),
  ('assigned', 'delivered', false),
  ('assigned', 'cancelled', true),
  ('dispatched', 'available', false),
  ('dispatched', 'assigned', true),
  ('dispatched', 'picked_up', true),
  ('dispatched', 'in_transit', false),
  ('dispatched', 'delivered', false),
  ('dispatched', 'cancelled', true),
  ('picked_up', 'available', false),
  ('picked_up', 'assigned', false),
  ('picked_up', 'dispatched', false),
  ('picked_up', 'in_transit', true),
  ('picked_up', 'delivered', true),
  ('picked_up', 'cancelled', false),
  ('in_transit', 'available', false),
  ('in_transit', 'assigned', false),
  ('in_transit', 'dispatched', false),
  ('in_transit', 'picked_up', false),
  ('in_transit', 'delivered', true),
  ('in_transit', 'cancelled', false),
  ('delivered', 'available', false),
  ('delivered', 'assigned', false),
  ('delivered', 'dispatched', false),
  ('delivered', 'picked_up', false),
  ('delivered', 'in_transit', false),
  ('delivered', 'cancelled', false),
  ('cancelled', 'available', true),
  ('cancelled', 'assigned', false),
  ('cancelled', 'dispatched', false),
  ('cancelled', 'picked_up', false),
  ('cancelled', 'in_transit', false),
  ('cancelled', 'delivered', false);
create temp table fx_load_needs_assignment (status public.load_status, needs boolean) on commit drop;
insert into fx_load_needs_assignment values
  ('available', false),
  ('assigned', true),
  ('dispatched', true),
  ('picked_up', true),
  ('in_transit', true),
  ('delivered', true),
  ('cancelled', false);
-- END GENERATED: load status fixture

-- ---------------------------------------------------------------------------
-- 1. Domain table ↔ SQL function ↔ trigger
-- ---------------------------------------------------------------------------
select is((select count(*) from fx_load_transitions), 42::bigint, 'fixture covers every (from, to) pair of the 7 statuses');
select is((select count(*) from fx_load_transitions f
            where f.allowed is distinct from app.load_status_transition_allowed(f.from_status, f.to_status)),
          0::bigint, 'app.load_status_transition_allowed matches src/domain/loads/status.ts for every pair');
select is((select count(*) from fx_load_needs_assignment), 7::bigint, 'assignment fixture covers every status');

-- Drive the real BEFORE UPDATE trigger for every pair: each load starts in `from`
-- (placed there with triggers off) WITH an active assignment, so only the
-- transition rule decides. Runs as postgres with an admin JWT (reopen is admin-only).
create temp table trigger_results (from_status public.load_status, to_status public.load_status, allowed boolean) on commit drop;
do $$
declare
  r   record;
  v_id uuid;
  ok  boolean;
begin
  perform set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  for r in select * from fx_load_transitions loop
    v_id := gen_random_uuid();
    perform pg_temp.mk_load(v_id, 'TRG');
    insert into public.load_assignments (load_id, driver_id) values (v_id, 'd0000000-0000-4000-8000-000000000001');
    set local session_replication_role = replica;
    update public.loads set status = r.from_status,
           cancelled_reason = case when r.from_status = 'cancelled' then 'Fixture cancel' end
     where id = v_id;
    set local session_replication_role = origin;
    begin
      update public.loads set status = r.to_status,
             cancelled_reason = case when r.to_status = 'cancelled' then 'Fixture cancel' end
       where id = v_id;
      ok := true;
    exception when others then
      ok := false;
    end;
    insert into trigger_results values (r.from_status, r.to_status, ok);
  end loop;
  -- assignment requirement, from a legal predecessor, WITHOUT an assignment
  for r in select n.status, n.needs,
                  (select f.from_status from fx_load_transitions f where f.to_status = n.status and f.allowed
                    order by f.from_status limit 1) as pred
             from fx_load_needs_assignment n loop
    v_id := gen_random_uuid();
    perform pg_temp.mk_load(v_id, 'NEED');
    set local session_replication_role = replica;
    update public.loads set status = r.pred,
           cancelled_reason = case when r.pred = 'cancelled' then 'Fixture cancel' end where id = v_id;
    set local session_replication_role = origin;
    begin
      update public.loads set status = r.status,
             cancelled_reason = case when r.status = 'cancelled' then 'Fixture cancel' end where id = v_id;
      ok := true;
    exception when others then
      ok := false;
    end;
    insert into trigger_results values (null, r.status, ok);
  end loop;
  perform set_config('request.jwt.claims', '', true);
end $$;
select is((select count(*) from fx_load_transitions f join trigger_results t using (from_status, to_status)
            where t.allowed is distinct from f.allowed),
          0::bigint, 'the transition trigger accepts exactly the transitions in status.ts');
select is((select count(*) from fx_load_needs_assignment n join trigger_results t on t.from_status is null and t.to_status = n.status
            where t.allowed = n.needs),
          0::bigint, 'the trigger requires an active assignment exactly for the statuses in status.ts');

-- ---------------------------------------------------------------------------
-- 2. Dispatcher workflow through the RPCs: history with actor + note
-- ---------------------------------------------------------------------------
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select lives_ok($$select pg_temp.mk_load('b0000000-0000-4000-8000-000000000001', 'WF-1')$$, 'dispatcher creates a load');
select results_eq($$select pickup_timezone, delivery_timezone, created_by from public.loads where id = 'b0000000-0000-4000-8000-000000000001'$$,
                  $$values ('America/Denver', 'America/Denver', 'a0000000-0000-4000-8000-000000000002'::uuid)$$,
                  'stop timezones default to the company timezone; created_by stamped');
select throws_ok($$update public.loads set pickup_timezone = 'Mars/Base' where id = 'b0000000-0000-4000-8000-000000000001'$$,
                 '23514', null, 'invalid stop timezone rejected');
select throws_ok($$select public.change_load_status('b0000000-0000-4000-8000-000000000001', 'dispatched')$$,
                 'P0001', 'Assign a driver before marking the load dispatched', 'RPC: a load cannot be dispatched without an assignment');
select throws_ok($$update public.loads set status = 'dispatched' where id = 'b0000000-0000-4000-8000-000000000001'$$,
                 'P0001', null, 'direct update: a load cannot reach dispatched without an assignment');
select throws_ok($$select public.assign_load('b0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000003')$$,
                 'P0001', 'Loads Three is on leave and can''t be assigned to a load', 'drivers on leave cannot be assigned');
select throws_ok($$select public.assign_load('b0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002')$$,
                 'P0001', 'Truck TST-LD-T2 is out of service and can''t be dispatched', 'out-of-service trucks cannot be assigned');
select throws_ok($$select public.assign_load('b0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', null, null, 'd0000000-0000-4000-8000-000000000001')$$,
                 'P0001', 'The co-driver must be a different driver', 'co-driver must differ from the driver');
select isnt(public.assign_load('b0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001',
                               'c0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000001', null, 'First assignment'),
            null, 'assign_load returns the new assignment id');
select is((select status::text from public.loads where id = 'b0000000-0000-4000-8000-000000000001'), 'assigned', 'available → assigned on assign');
select is(public.assign_load('b0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001',
                             'c0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000001'),
          (select id from public.load_assignments where load_id = 'b0000000-0000-4000-8000-000000000001' and unassigned_at is null),
          'assigning the same driver and equipment again is a no-op');
select lives_ok($$select public.change_load_status('b0000000-0000-4000-8000-000000000001', 'dispatched', 'Sent to driver')$$, 'assigned → dispatched');
select lives_ok($$select public.assign_load('b0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000001')$$,
                'reassign a dispatched load to another driver');
select results_eq($$select count(*) filter (where unassigned_at is null), count(*) filter (where unassigned_at is not null and unassigned_by = 'a0000000-0000-4000-8000-000000000002')
                     from public.load_assignments where load_id = 'b0000000-0000-4000-8000-000000000001'$$,
                  $$values (1::bigint, 1::bigint)$$, 'reassigning closes the previous assignment (with the actor)');
select is((select status::text from public.loads where id = 'b0000000-0000-4000-8000-000000000001'), 'assigned',
          'a dispatched load steps back to assigned for the new driver');
select lives_ok($$select public.change_load_status('b0000000-0000-4000-8000-000000000001', 'dispatched')$$, 'dispatch again');
select lives_ok($$select public.change_load_status('b0000000-0000-4000-8000-000000000001', 'picked_up')$$, 'dispatched → picked up');
select isnt((select actual_pickup_at from public.loads where id = 'b0000000-0000-4000-8000-000000000001'), null, 'actual pickup time stamped');
select throws_ok($$select public.change_load_status('b0000000-0000-4000-8000-000000000001', 'cancelled', 'Too late')$$,
                 'P0001', 'Can''t move a load from picked up to cancelled', 'a picked-up load cannot be cancelled');
select throws_ok($$select public.unassign_load('b0000000-0000-4000-8000-000000000001')$$,
                 'P0001', null, 'a picked-up load cannot be unassigned');
select lives_ok($$select public.change_load_status('b0000000-0000-4000-8000-000000000001', 'in_transit')$$, 'picked up → in transit');
select lives_ok($$select public.change_load_status('b0000000-0000-4000-8000-000000000001', 'delivered', 'POD signed')$$, 'in transit → delivered');
select throws_ok($$select public.change_load_status('b0000000-0000-4000-8000-000000000001', 'in_transit')$$,
                 'P0001', 'Can''t move a load from delivered to in transit', 'delivered is terminal');
select throws_ok($$select public.assign_load('b0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001')$$,
                 'P0001', 'A delivered load can''t be reassigned', 'a delivered load cannot be reassigned');
select results_eq($$select coalesce(from_status::text, '-'), to_status::text, changed_by, coalesce(note, '-') from public.load_status_history
                     where load_id = 'b0000000-0000-4000-8000-000000000001' order by id$$,
                  $$values ('-', 'available', 'a0000000-0000-4000-8000-000000000002'::uuid, '-'),
                           ('available', 'assigned', 'a0000000-0000-4000-8000-000000000002'::uuid, 'First assignment'),
                           ('assigned', 'dispatched', 'a0000000-0000-4000-8000-000000000002'::uuid, 'Sent to driver'),
                           ('dispatched', 'assigned', 'a0000000-0000-4000-8000-000000000002'::uuid, 'Reassigned to Loads Two; dispatch again'),
                           ('assigned', 'dispatched', 'a0000000-0000-4000-8000-000000000002'::uuid, '-'),
                           ('dispatched', 'picked_up', 'a0000000-0000-4000-8000-000000000002'::uuid, '-'),
                           ('picked_up', 'in_transit', 'a0000000-0000-4000-8000-000000000002'::uuid, '-'),
                           ('in_transit', 'delivered', 'a0000000-0000-4000-8000-000000000002'::uuid, 'POD signed')$$,
                  'every status change wrote one history row with the actor and note');
select is((select count(*) from public.load_status_history where load_id = 'b0000000-0000-4000-8000-000000000001' and changed_by is null),
          0::bigint, 'no history row without an actor');

-- unassign from dispatched: two steps back, assignment closed
select pg_temp.mk_load('b0000000-0000-4000-8000-000000000002', 'WF-2');
select public.assign_load('b0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000001');
select public.change_load_status('b0000000-0000-4000-8000-000000000002', 'dispatched');
select lives_ok($$select public.unassign_load('b0000000-0000-4000-8000-000000000002', 'Driver sick')$$, 'unassign a dispatched load');
select results_eq($$select from_status::text, to_status::text, note from public.load_status_history
                     where load_id = 'b0000000-0000-4000-8000-000000000002' and id > (select min(id) from public.load_status_history
                       where load_id = 'b0000000-0000-4000-8000-000000000002' and to_status = 'dispatched') order by id$$,
                  $$values ('dispatched', 'assigned', 'Driver sick'), ('assigned', 'available', 'Driver sick')$$,
                  'unassign steps dispatched → assigned → available with the note');
select is((select count(*) from public.load_assignments where load_id = 'b0000000-0000-4000-8000-000000000002' and unassigned_at is null),
          0::bigint, 'unassign closes the assignment');
select throws_ok($$select public.unassign_load('b0000000-0000-4000-8000-000000000002')$$, 'P0001', null, 'an available load cannot be unassigned');

-- cancel needs a reason; cancelling closes the assignment; reopen is admin-only
select public.assign_load('b0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000002');
select throws_ok($$select public.change_load_status('b0000000-0000-4000-8000-000000000002', 'cancelled')$$,
                 '22023', 'A cancellation reason is required', 'cancelling without a reason is rejected');
select throws_ok($$select public.change_load_status('b0000000-0000-4000-8000-000000000002', 'cancelled', '  ')$$,
                 '22023', 'A cancellation reason is required', 'a blank reason is rejected');
select throws_ok($$update public.loads set status = 'cancelled', cancelled_reason = ' ' where id = 'b0000000-0000-4000-8000-000000000002'$$,
                 '23514', null, 'direct update: blank cancellation reason rejected by the constraint');
select lives_ok($$select public.change_load_status('b0000000-0000-4000-8000-000000000002', 'cancelled', 'Shipper cancelled the order')$$, 'cancel with a reason');
select results_eq($$select l.cancelled_reason, h.note, h.changed_by from public.loads l
                     join public.load_status_history h on h.load_id = l.id and h.to_status = 'cancelled'
                    where l.id = 'b0000000-0000-4000-8000-000000000002'$$,
                  $$values ('Shipper cancelled the order', 'Shipper cancelled the order', 'a0000000-0000-4000-8000-000000000002'::uuid)$$,
                  'the reason is stored on the load and in history with the actor');
select is((select count(*) from public.load_assignments where load_id = 'b0000000-0000-4000-8000-000000000002' and unassigned_at is null),
          0::bigint, 'cancelling closes the active assignment');
select throws_ok($$select public.change_load_status('b0000000-0000-4000-8000-000000000002', 'available')$$,
                 '42501', 'Only an admin can reopen a cancelled load', 'a dispatcher cannot reopen a cancelled load');
select throws_ok($$select public.assign_load('b0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000001')$$,
                 'P0001', null, 'a cancelled load cannot be assigned');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select lives_ok($$select public.change_load_status('b0000000-0000-4000-8000-000000000002', 'available', 'Re-tendered')$$, 'admin reopens a cancelled load');
select results_eq($$select status::text, cancelled_reason from public.loads where id = 'b0000000-0000-4000-8000-000000000002'$$,
                  $$values ('available', null::text)$$, 'reopening clears the cancellation reason');

-- ---------------------------------------------------------------------------
-- 3. load_notes: append-only, author = caller
-- ---------------------------------------------------------------------------
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select lives_ok($$insert into public.load_notes (load_id, body) values ('b0000000-0000-4000-8000-000000000002', 'Call receiver 1h before')$$,
                'dispatcher adds a note');
select is((select author_id from public.load_notes where load_id = 'b0000000-0000-4000-8000-000000000002'),
          'a0000000-0000-4000-8000-000000000002'::uuid, 'note author defaults to the caller');
select throws_ok($$insert into public.load_notes (load_id, body, author_id) values ('b0000000-0000-4000-8000-000000000002', 'x', 'a0000000-0000-4000-8000-000000000001')$$,
                 '42501', null, 'cannot write a note as someone else');
select is(pg_temp.affected($$update public.load_notes set body = 'changed'$$), 0, 'notes cannot be edited (no policy)');
select is(pg_temp.affected($$delete from public.load_notes$$), 0, 'notes cannot be deleted (no policy)');
select pg_temp.as_postgres();
select throws_ok($$update public.load_notes set body = 'changed'$$, '42501', null, 'notes are append-only even for the table owner');

-- ---------------------------------------------------------------------------
-- 4. RLS matrix (loads, load_assignments, load_status_history, load_notes, v_loads_list, RPCs)
-- ---------------------------------------------------------------------------
-- safety: read everything, write nothing
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select ok(pg_temp.visible($$select 1 from public.loads where broker_name = 'Loads Test Broker'$$) >= 2, 'safety reads loads');
select ok(pg_temp.visible($$select 1 from public.v_loads_list where broker_name = 'Loads Test Broker'$$) >= 2, 'safety reads v_loads_list');
select ok(pg_temp.visible($$select 1 from public.load_status_history where load_id = 'b0000000-0000-4000-8000-000000000001'$$) = 8, 'safety reads load history');
select is(pg_temp.visible($$select 1 from public.load_notes where load_id = 'b0000000-0000-4000-8000-000000000002'$$), 1::bigint, 'safety reads load notes');
select throws_ok($$select pg_temp.mk_load(gen_random_uuid(), 'S')$$, '42501', null, 'safety cannot create loads');
select is(pg_temp.affected($$update public.loads set broker_name = 'X' where id = 'b0000000-0000-4000-8000-000000000002'$$), 0, 'safety cannot edit loads');
select throws_ok($$select public.assign_load('b0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000001')$$,
                 '42501', null, 'safety cannot assign loads (RPC)');
select throws_ok($$select public.change_load_status('b0000000-0000-4000-8000-000000000002', 'cancelled', 'No way')$$,
                 '42501', null, 'safety cannot change load status (RPC)');
select throws_ok($$select public.unassign_load('b0000000-0000-4000-8000-000000000002')$$, '42501', null, 'safety cannot unassign (RPC)');
select throws_ok($$insert into public.load_notes (load_id, body) values ('b0000000-0000-4000-8000-000000000002', 'x')$$,
                 '42501', null, 'safety cannot add load notes');
-- dispatcher: write but never delete
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select is(pg_temp.affected($$update public.loads set special_instructions = 'Gate 4' where id = 'b0000000-0000-4000-8000-000000000002'$$), 1, 'dispatcher edits loads');
select throws_ok($$delete from public.loads where id = 'b0000000-0000-4000-8000-000000000002'$$, '42501', null, 'dispatcher cannot delete loads');
select is(pg_temp.affected($$delete from public.load_assignments where load_id = 'b0000000-0000-4000-8000-000000000001'$$), 0, 'load assignments cannot be deleted');
-- admin: loads are never deleted (DELETE revoked in phase4_fixes; cancel instead)
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select throws_ok($$delete from public.loads where id = 'b0000000-0000-4000-8000-000000000002'$$, '42501', null,
                 'a load with assignments cannot be deleted, even by an admin');
select pg_temp.mk_load('b0000000-0000-4000-8000-000000000003', 'DEL');
select throws_ok($$delete from public.loads where id = 'b0000000-0000-4000-8000-000000000003'$$, '42501', null,
                 'an available load cannot be deleted either (DELETE revoked)');
-- inactive staff and anon see nothing
select pg_temp.as_user('a0000000-0000-4000-8000-000000000004');
select is(pg_temp.visible($$select 1 from public.v_loads_list$$), 0::bigint, 'inactive users see no loads');
select throws_ok($$select public.change_load_status('b0000000-0000-4000-8000-000000000002', 'cancelled', 'x y z')$$, '42501', null,
                 'inactive users cannot change status');
select pg_temp.as_anon();
select throws_ok($$select 1 from public.loads$$, '42501', null, 'anon cannot read loads');
select throws_ok($$select 1 from public.load_notes$$, '42501', null, 'anon cannot read load notes');
select pg_temp.as_postgres();

select * from finish();
rollback;
