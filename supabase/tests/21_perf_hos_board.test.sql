begin;
create extension if not exists pgtap with schema extensions;

-- 20261226000700_perf_hos_board.sql: public.hos_board_events returns, per driver, the rows
-- the HOS board loaded per driver before (last effective event before p_from, then every
-- effective event from p_from, by (started_at, id)), as the caller (RLS). Own fixtures,
-- rolled back.

select plan(10);

create function pg_temp.mk_user(p_id uuid, p_email text, p_role text default null)
returns uuid language plpgsql as $$
begin
  insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', p_id, 'authenticated', 'authenticated', p_email,
          case when p_role is null then '{}'::jsonb else jsonb_build_object('app_role', p_role) end,
          jsonb_build_object('full_name', 'Test ' || split_part(p_email, '@', 1)), now(), now());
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

-- The same rows computed the way the board did before (one window + one prior query per driver).
create function pg_temp.per_driver(p_driver_ids uuid[], p_from timestamptz)
returns table (driver_id uuid, events jsonb) language sql stable as $$
  select d.id,
         coalesce((select jsonb_agg(jsonb_build_array(x.id, x.status, x.started_at, x.special_category, x.adverse_driving, x.origin)
                                    order by x.started_at, x.id)
                     from ((select e.* from public.v_duty_events_effective e
                             where e.driver_id = d.id and e.started_at < p_from
                             order by e.started_at desc, e.id desc limit 1)
                           union all
                           (select e.* from public.v_duty_events_effective e
                             where e.driver_id = d.id and e.started_at >= p_from)) x), '[]'::jsonb)
    from unnest(p_driver_ids) d(id)
$$;

select pg_temp.mk_user('a7700000-0000-4000-8000-000000000001', 'p7.board.admin@tests.truckpilot.test', 'admin');
select pg_temp.mk_user('a7700000-0000-4000-8000-000000000002', 'p7.board.nobody@tests.truckpilot.test');

insert into public.drivers (id, driver_code, full_name, cdl_number, cdl_state, cdl_expires_on)
values ('d7700000-0000-4000-8000-000000000001', 'TST-P7B-1', 'Board Perf Driver One', 'TSTP7B001', 'TX', current_date + 400),
       ('d7700000-0000-4000-8000-000000000002', 'TST-P7B-2', 'Board Perf Driver Two', 'TSTP7B002', 'TX', current_date + 400);

-- Driver one: an old event, two events at the same instant before the window (the higher id
-- is the prior event), events inside the window. Driver two: only events inside the window.
insert into public.duty_status_events (id, driver_id, status, started_at, origin, special_category, adverse_driving)
values ('e7700000-0000-4000-8000-000000000001', 'd7700000-0000-4000-8000-000000000001', 'off_duty',            now() - interval '30 days', 'manual', 'none', false),
       ('e7700000-0000-4000-8000-000000000003', 'd7700000-0000-4000-8000-000000000001', 'sleeper_berth',       date_trunc('minute', now()) - interval '20 days', 'manual', 'none', false),
       ('e7700000-0000-4000-8000-000000000002', 'd7700000-0000-4000-8000-000000000001', 'off_duty',            date_trunc('minute', now()) - interval '20 days', 'manual', 'none', false),
       ('e7700000-0000-4000-8000-000000000004', 'd7700000-0000-4000-8000-000000000001', 'on_duty_not_driving', now() - interval '3 hours', 'eld_import', 'yard_move', false),
       ('e7700000-0000-4000-8000-000000000005', 'd7700000-0000-4000-8000-000000000001', 'driving',             now() - interval '2 hours', 'manual', 'none', true),
       ('e7700000-0000-4000-8000-000000000006', 'd7700000-0000-4000-8000-000000000002', 'on_duty_not_driving', now() - interval '5 hours', 'manual', 'none', false);

select pg_temp.as_user('a7700000-0000-4000-8000-000000000001');

select is((select array_agg(r.driver_id::text order by ord)
             from public.hos_board_events(array['d7700000-0000-4000-8000-000000000002',
                                                'd7700000-0000-4000-8000-000000000001',
                                                'd7700000-0000-4000-9000-00000000dead']::uuid[],
                                          now() - interval '17 days') with ordinality r(driver_id, events, ord)),
          array['d7700000-0000-4000-8000-000000000002', 'd7700000-0000-4000-8000-000000000001',
                'd7700000-0000-4000-9000-00000000dead'],
          'one row per requested driver, in request order');

select is((select array_agg(e ->> 0 order by n)
             from public.hos_board_events(array['d7700000-0000-4000-8000-000000000001']::uuid[], now() - interval '17 days') r,
                  json_array_elements(r.events) with ordinality j(e, n)),
          array['e7700000-0000-4000-8000-000000000003', 'e7700000-0000-4000-8000-000000000004',
                'e7700000-0000-4000-8000-000000000005'],
          'prior event (ties: highest id) then the window, oldest first');

select is((select (r.events -> 2)::jsonb
             from public.hos_board_events(array['d7700000-0000-4000-8000-000000000001']::uuid[], now() - interval '17 days') r),
          (select jsonb_build_array(e.id, e.status, e.started_at, e.special_category, e.adverse_driving, e.origin)
             from public.duty_status_events e where e.id = 'e7700000-0000-4000-8000-000000000005'),
          'element = [id, status, started_at, special_category, adverse_driving, origin]');

select is((select r.events::text
             from public.hos_board_events(array['d7700000-0000-4000-9000-00000000dead']::uuid[], now() - interval '17 days') r),
          '[]', 'a driver without visible events gets an empty array');

select is((select array_agg(e ->> 0 order by n)
             from public.hos_board_events(array['d7700000-0000-4000-8000-000000000001']::uuid[], now() - interval '31 days') r,
                  json_array_elements(r.events) with ordinality j(e, n)),
          array['e7700000-0000-4000-8000-000000000001', 'e7700000-0000-4000-8000-000000000002',
                'e7700000-0000-4000-8000-000000000003', 'e7700000-0000-4000-8000-000000000004',
                'e7700000-0000-4000-8000-000000000005'],
          'no prior event when the window covers the whole log');

-- Equivalence with the per-driver formulation for every driver the caller can see (fixtures + seed).
select is((select count(*)::int
             from public.hos_board_events((select array_agg(id) from public.drivers), now() - interval '17 days') r
             join pg_temp.per_driver((select array_agg(id) from public.drivers), now() - interval '17 days') p using (driver_id)
            where r.events::jsonb is distinct from p.events),
          0, 'same rows as one window + one prior query per driver, for every driver');

-- RLS: a signed-in user who is not staff sees no events (security invoker).
select pg_temp.as_user('a7700000-0000-4000-8000-000000000002');
select is((select r.events::text
             from public.hos_board_events(array['d7700000-0000-4000-8000-000000000001']::uuid[], now() - interval '17 days') r),
          '[]', 'non-staff caller: RLS hides the events');

select pg_temp.as_anon();
select throws_ok($$select * from public.hos_board_events(array['d7700000-0000-4000-8000-000000000001']::uuid[], now())$$,
                 '42501', null, 'anon cannot execute hos_board_events');

reset role;
select ok(not (select prosecdef from pg_proc where oid = 'public.hos_board_events(uuid[], timestamptz)'::regprocedure),
          'hos_board_events is security invoker');
select ok(not has_function_privilege('anon', 'public.hos_board_events(uuid[], timestamptz)', 'EXECUTE')
          and has_function_privilege('authenticated', 'public.hos_board_events(uuid[], timestamptz)', 'EXECUTE'),
          'EXECUTE: authenticated only');

select * from finish();
rollback;
