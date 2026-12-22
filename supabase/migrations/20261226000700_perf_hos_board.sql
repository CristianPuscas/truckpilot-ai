-- TruckPilot AI — 20261226000700: HOS board input in one round trip (Phase 7 perf)
--
-- Load test (scripts/load-test.ts; 512 active drivers, 193k duty events): the /hos board
-- read the effective events of the 17-day input window with `driver_id IN (<every active
-- driver>)` in the query string (past ~200 drivers the URL is longer than the gateway
-- accepts: "URI too long") and made one "last event before the window" request per
-- driver (512 requests per page view).
--
-- public.hos_board_events returns, for each requested driver, exactly the rows the board
-- loaded before: the last effective event with started_at < p_from (ties: highest id)
-- followed by every effective event with started_at >= p_from, ordered by
-- (started_at, id). Reads public.v_duty_events_effective as the caller (security
-- invoker, so RLS applies exactly as before); the driver ids travel in the POST body.
-- One row per requested driver, so a call stays far below PostgREST's max_rows (the
-- caller sends at most 500 ids per call). Columns are only what the board's engine input
-- and "last event" cell need: [id, status, started_at, special_category,
-- adverse_driving, origin].

create or replace function public.hos_board_events(p_driver_ids uuid[], p_from timestamptz)
returns table (driver_id uuid, events json)
language sql
stable
security invoker
set search_path = ''
as $$
  select d.id,
         coalesce((
           select json_agg(json_build_array(x.id, x.status, x.started_at, x.special_category, x.adverse_driving, x.origin)
                           order by x.started_at, x.id)
             from (
               (select e.id, e.status, e.started_at, e.special_category, e.adverse_driving, e.origin
                  from public.v_duty_events_effective e
                 where e.driver_id = d.id
                   and e.started_at < p_from
                 order by e.started_at desc, e.id desc
                 limit 1)
               union all
               select e.id, e.status, e.started_at, e.special_category, e.adverse_driving, e.origin
                 from public.v_duty_events_effective e
                where e.driver_id = d.id
                  and e.started_at >= p_from
             ) x
         ), '[]'::json)
    from unnest(p_driver_ids) with ordinality as d(id, ord)
   order by d.ord
$$;

comment on function public.hos_board_events(uuid[], timestamptz) is
  'HOS board engine input: per driver, the last effective event before p_from plus every effective event from p_from, '
  'as a JSON array of [id, status, started_at, special_category, adverse_driving, origin] ordered by (started_at, id). '
  'Security invoker (RLS of v_duty_events_effective applies). Send at most 500 driver ids per call.';

revoke all on function public.hos_board_events(uuid[], timestamptz) from public, anon;
grant execute on function public.hos_board_events(uuid[], timestamptz) to authenticated;
