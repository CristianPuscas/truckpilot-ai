-- TruckPilot AI — Phase 5: report RPCs
-- Contract: docs/ARCHITECTURE_PLAN.md §7 PHASE 5 (Reports table), §6.6 permissions, SPEC §13.
--
-- Every RPC is SECURITY INVOKER (the caller's RLS applies) and checks the report
-- permission itself, because RLS lets every staff role read the underlying tables:
--   operations  = admin, dispatcher, safety   (reports.operations)
--   financial   = admin, dispatcher           (reports.financial)
--   compliance  = admin, safety               (reports.compliance)
-- A denied call raises 42501; a bad range raises 22023.
--
-- Date range: p_from / p_to are LOCAL calendar dates in the company timezone
-- (company_settings.home_terminal_timezone). The window is
-- [p_from 00:00 local, (p_to + 1) 00:00 local), at most 367 days.
--
-- Duty hours use the same segmenting as get_fleet_activity (§4.3): an effective event
-- lasts until the next effective event of the driver (ties by created_at, id); the open
-- segment ends at now(); future events are ignored. Unlike the dashboard, the event that
-- was in force at the window start is always included (it is the last event before it).
-- No HOS limit arithmetic happens here: limits, remaining time and cycle usage come
-- from the TypeScript engine (hos_calculations snapshots, /cycle), never from SQL.
--
-- Loads are attributed to the primary driver / truck of the load's open assignment
-- (a delivered load keeps it; see phase4_fixes).

-- ===========================================================================
-- Helpers
-- ===========================================================================
create or replace function app.report_require(p_kind text)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if not app.is_staff() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_kind = 'financial' and not app.has_role('{admin,dispatcher}') then
    raise exception 'Financial reports need the reports.financial permission' using errcode = '42501';
  elsif p_kind = 'compliance' and not app.has_role('{admin,safety}') then
    raise exception 'Compliance reports need the reports.compliance permission' using errcode = '42501';
  elsif p_kind not in ('operations','financial','compliance') then
    raise exception 'Unknown report kind %', p_kind using errcode = '22023';
  end if;
end
$$;

-- [window start, window end) for a local date range in the company timezone.
create or replace function app.report_window(p_from date, p_to date, out ws timestamptz, out we timestamptz)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_tz text := app.company_timezone();
begin
  if p_from is null or p_to is null then
    raise exception 'p_from and p_to are required' using errcode = '22023';
  end if;
  if p_to < p_from then
    raise exception 'p_to must be on or after p_from' using errcode = '22023';
  end if;
  if p_to - p_from > 366 then
    raise exception 'The report range is limited to 367 days' using errcode = '22023';
  end if;
  ws := p_from::timestamp at time zone v_tz;
  we := (p_to + 1)::timestamp at time zone v_tz;
end
$$;

-- Minutes per driver per local day and duty status (effective events, clipped to the day
-- and to now()). Only driver-days with time in them are returned.
create or replace function app.report_duty_by_day(p_from date, p_to date)
returns table (
  driver_id    uuid,
  day          date,
  drive_min    numeric,
  on_duty_min  numeric,
  off_duty_min numeric,
  sleeper_min  numeric
)
language sql
stable
security invoker
set search_path = ''
as $$
  with w as (
    select r.ws, r.we, app.company_timezone() as tz from app.report_window(p_from, p_to) r
  ),
  days as (
    select g::date as d,
           (g::date)::timestamp at time zone w.tz     as ds,
           (g::date + 1)::timestamp at time zone w.tz as de
      from w, generate_series(p_from, p_to, interval '1 day') g
  ),
  prior as (
    select distinct on (e.driver_id) e.id
      from public.v_duty_events_effective e, w
     where e.started_at < w.ws
     order by e.driver_id, e.started_at desc, e.created_at desc, e.id desc
  ),
  ev as (
    select e.driver_id, e.status, e.started_at,
           lead(e.started_at) over (partition by e.driver_id order by e.started_at, e.created_at, e.id) as next_at
      from public.v_duty_events_effective e, w
     where e.started_at <= now()
       and e.started_at < w.we
       and (e.started_at >= w.ws or e.id in (select id from prior))
  ),
  seg as (
    select ev.driver_id, ev.status, ev.started_at as s, least(coalesce(ev.next_at, now()), now()) as e
      from ev, w
     where least(coalesce(ev.next_at, now()), now()) > w.ws
  ),
  parts as (
    select seg.driver_id, days.d, seg.status,
           extract(epoch from least(seg.e, days.de) - greatest(seg.s, days.ds)) / 60.0 as m
      from seg
      join days on seg.s < days.de and seg.e > days.ds
  )
  select p.driver_id, p.d,
         coalesce(sum(p.m) filter (where p.status = 'driving'), 0),
         coalesce(sum(p.m) filter (where p.status = 'on_duty_not_driving'), 0),
         coalesce(sum(p.m) filter (where p.status = 'off_duty'), 0),
         coalesce(sum(p.m) filter (where p.status = 'sleeper_berth'), 0)
    from parts p
   where p.m > 0
   group by p.driver_id, p.d
$$;

revoke all on function app.report_require(text), app.report_window(date, date), app.report_duty_by_day(date, date)
  from public, anon;
grant execute on function app.report_require(text), app.report_window(date, date), app.report_duty_by_day(date, date)
  to authenticated, service_role;

-- ===========================================================================
-- Driver activity (operations): hours per duty status, delivered loads and their miles.
-- Drivers listed: active drivers plus any driver with hours or delivered loads in range.
-- ===========================================================================
create or replace function public.report_driver_activity(p_from date, p_to date)
returns table (
  driver_id           uuid,
  driver_code         text,
  driver_name         text,
  employment_status   public.employment_status,
  drive_hours         numeric,
  on_duty_hours       numeric,
  on_duty_total_hours numeric,
  sleeper_hours       numeric,
  off_duty_hours      numeric,
  loads_delivered     integer,
  loaded_miles        numeric
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ws timestamptz;
  v_we timestamptz;
begin
  perform app.report_require('operations');
  select r.ws, r.we into v_ws, v_we from app.report_window(p_from, p_to) r;

  return query
  with dd as (
    select x.driver_id,
           sum(x.drive_min) as dm, sum(x.on_duty_min) as om,
           sum(x.sleeper_min) as sm, sum(x.off_duty_min) as fm
      from app.report_duty_by_day(p_from, p_to) x
     group by x.driver_id
  ),
  lds as (
    select a.driver_id, count(*) as n, coalesce(sum(l.miles), 0) as mi
      from public.loads l
      join public.load_assignments a on a.load_id = l.id and a.unassigned_at is null
     where l.status = 'delivered'
       and l.actual_delivery_at >= v_ws and l.actual_delivery_at < v_we
     group by a.driver_id
  )
  select d.id, d.driver_code, d.full_name, d.employment_status,
         round(coalesce(dd.dm, 0) / 60.0, 2),
         round(coalesce(dd.om, 0) / 60.0, 2),
         round((coalesce(dd.dm, 0) + coalesce(dd.om, 0)) / 60.0, 2),
         round(coalesce(dd.sm, 0) / 60.0, 2),
         round(coalesce(dd.fm, 0) / 60.0, 2),
         coalesce(lds.n, 0)::integer,
         coalesce(lds.mi, 0)::numeric
    from public.drivers d
    left join dd  on dd.driver_id = d.id
    left join lds on lds.driver_id = d.id
   where d.employment_status = 'active' or dd.driver_id is not null or lds.driver_id is not null
   order by d.full_name, d.driver_code;
end
$$;

-- ===========================================================================
-- HOS usage (compliance): daily drive / on-duty hours (local days with on-duty time),
-- and "near limits" evidence from the engine: hos_calculations snapshots computed in
-- range with alert_level warning / out_of_hours / violation, the lowest remaining
-- drive and cycle minutes they recorded, and HOS violations (not dismissed) in range.
-- ===========================================================================
create or replace function public.report_hos_usage(p_from date, p_to date)
returns table (
  driver_id               uuid,
  driver_code             text,
  driver_name             text,
  days_in_range           integer,
  days_worked             integer,
  drive_hours             numeric,
  on_duty_total_hours     numeric,
  avg_drive_hours         numeric,
  avg_on_duty_hours       numeric,
  max_drive_hours         numeric,
  max_on_duty_hours       numeric,
  snapshots               integer,
  warning_snapshots       integer,
  min_drive_remaining_min integer,
  min_cycle_remaining_min integer,
  hos_violations          integer,
  near_limit              boolean
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ws timestamptz;
  v_we timestamptz;
begin
  perform app.report_require('compliance');
  select r.ws, r.we into v_ws, v_we from app.report_window(p_from, p_to) r;

  return query
  with dd as (
    select x.driver_id, x.day, x.drive_min, x.drive_min + x.on_duty_min as work_min
      from app.report_duty_by_day(p_from, p_to) x
  ),
  agg as (
    select dd.driver_id,
           count(*) filter (where dd.work_min > 0)                 as worked,
           sum(dd.drive_min)                                       as dm,
           sum(dd.work_min)                                        as wm,
           max(dd.drive_min)                                       as max_dm,
           max(dd.work_min)                                        as max_wm
      from dd
     group by dd.driver_id
  ),
  snap as (
    select h.driver_id,
           count(*) as n,
           count(*) filter (where h.alert_level in ('warning','out_of_hours','violation')) as warn,
           min(h.drive_remaining_min) as min_drive,
           min(h.cycle_remaining_min) as min_cycle
      from public.hos_calculations h
     where h.computed_at >= v_ws and h.computed_at < v_we
     group by h.driver_id
  ),
  vio as (
    select v.driver_id, count(*) as n
      from public.violations v
     where v.rule in ('hos_11_hour_driving','hos_14_hour_window','hos_30_min_break','hos_60_7_cycle','hos_70_8_cycle')
       and v.status <> 'dismissed'
       and v.occurred_at >= v_ws and v.occurred_at < v_we
     group by v.driver_id
  )
  select d.id, d.driver_code, d.full_name,
         (p_to - p_from + 1)::integer,
         coalesce(agg.worked, 0)::integer,
         round(coalesce(agg.dm, 0) / 60.0, 2),
         round(coalesce(agg.wm, 0) / 60.0, 2),
         case when coalesce(agg.worked, 0) > 0 then round(agg.dm / agg.worked / 60.0, 2) else 0 end,
         case when coalesce(agg.worked, 0) > 0 then round(agg.wm / agg.worked / 60.0, 2) else 0 end,
         round(coalesce(agg.max_dm, 0) / 60.0, 2),
         round(coalesce(agg.max_wm, 0) / 60.0, 2),
         coalesce(snap.n, 0)::integer,
         coalesce(snap.warn, 0)::integer,
         snap.min_drive,
         snap.min_cycle,
         coalesce(vio.n, 0)::integer,
         (coalesce(snap.warn, 0) > 0 or coalesce(vio.n, 0) > 0)
    from public.drivers d
    left join agg  on agg.driver_id = d.id
    left join snap on snap.driver_id = d.id
    left join vio  on vio.driver_id = d.id
   where d.employment_status = 'active'
      or coalesce(agg.worked, 0) > 0 or snap.driver_id is not null or vio.driver_id is not null
   order by d.full_name, d.driver_code;
end
$$;

-- ===========================================================================
-- Load performance (financial): loads whose scheduled pickup falls in range, by status
-- (every status listed, zero included) plus a total row (status NULL).
--   planned transit = delivery_at - pickup_at (scheduled appointments)
--   actual transit  = actual_delivery_at - actual_pickup_at (delivered loads with both)
-- ===========================================================================
create or replace function public.report_load_performance(p_from date, p_to date)
returns table (
  status                    public.load_status,
  loads                     integer,
  delivered_with_actuals    integer,
  avg_planned_transit_hours numeric,
  avg_actual_transit_hours  numeric,
  revenue_cents             bigint,
  loaded_miles              numeric
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ws timestamptz;
  v_we timestamptz;
begin
  perform app.report_require('financial');
  select r.ws, r.we into v_ws, v_we from app.report_window(p_from, p_to) r;

  return query
  with c as (
    select l.status,
           extract(epoch from l.delivery_at - l.pickup_at) / 3600.0 as planned_h,
           case when l.status = 'delivered' and l.actual_pickup_at is not null and l.actual_delivery_at is not null
                then extract(epoch from l.actual_delivery_at - l.actual_pickup_at) / 3600.0 end as actual_h,
           l.rate_cents, l.miles
      from public.loads l
     where l.pickup_at >= v_ws and l.pickup_at < v_we
  ),
  per_status as (
    select s.s as status,
           count(c.status) as n,
           count(c.actual_h) as n_actual,
           avg(c.planned_h) as planned,
           avg(c.actual_h) as actual,
           coalesce(sum(c.rate_cents), 0) as rev,
           coalesce(sum(c.miles), 0) as mi,
           array_position(enum_range(null::public.load_status), s.s) as ord
      from unnest(enum_range(null::public.load_status)) s(s)
      left join c on c.status = s.s
     group by s.s
  )
  select x.status, x.n::integer, x.n_actual::integer, round(x.planned::numeric, 2), round(x.actual::numeric, 2),
         x.rev::bigint, x.mi::numeric
    from (
      select ps.status, ps.n, ps.n_actual, ps.planned, ps.actual, ps.rev, ps.mi, ps.ord from per_status ps
      union all
      select null, count(*), count(c.actual_h), avg(c.planned_h), avg(c.actual_h),
             coalesce(sum(c.rate_cents), 0), coalesce(sum(c.miles), 0), 99
        from c
    ) x
   order by x.ord;
end
$$;

-- ===========================================================================
-- Miles driven (operations): delivered loads in range (by actual delivery time), loaded
-- (loads.miles) and deadhead (loads.deadhead_miles) miles per primary driver and per
-- truck of the open assignment. Missing values count as 0 and are counted separately.
-- ===========================================================================
create or replace function public.report_miles_driven(p_from date, p_to date)
returns table (
  dimension              text,
  subject_id             uuid,
  subject_label          text,
  loads                  integer,
  loaded_miles           numeric,
  deadhead_miles         numeric,
  total_miles            numeric,
  loads_missing_miles    integer,
  loads_missing_deadhead integer
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ws timestamptz;
  v_we timestamptz;
begin
  perform app.report_require('operations');
  select r.ws, r.we into v_ws, v_we from app.report_window(p_from, p_to) r;

  return query
  with c as (
    select a.driver_id, a.truck_id, l.miles, l.deadhead_miles
      from public.loads l
      join public.load_assignments a on a.load_id = l.id and a.unassigned_at is null
     where l.status = 'delivered'
       and l.actual_delivery_at >= v_ws and l.actual_delivery_at < v_we
  )
  select x.dimension, x.subject_id, x.subject_label, x.n::integer,
         x.lm, x.dh, x.lm + x.dh, x.miss_m::integer, x.miss_d::integer
    from (
      select 'driver'::text as dimension, c.driver_id as subject_id,
             d.full_name || ' (' || d.driver_code || ')' as subject_label,
             count(*) as n, coalesce(sum(c.miles), 0) as lm, coalesce(sum(c.deadhead_miles), 0) as dh,
             count(*) filter (where c.miles is null) as miss_m,
             count(*) filter (where c.deadhead_miles is null) as miss_d
        from c join public.drivers d on d.id = c.driver_id
       group by c.driver_id, d.full_name, d.driver_code
      union all
      select 'truck', c.truck_id, coalesce(t.unit_number, 'No truck recorded'),
             count(*), coalesce(sum(c.miles), 0), coalesce(sum(c.deadhead_miles), 0),
             count(*) filter (where c.miles is null),
             count(*) filter (where c.deadhead_miles is null)
        from c left join public.trucks t on t.id = c.truck_id
       group by c.truck_id, t.unit_number
    ) x
   order by x.dimension, x.lm + x.dh desc, x.subject_label;
end
$$;

-- ===========================================================================
-- Revenue (financial): delivered loads in range (by actual delivery time).
--   revenue_per_mile = revenue of loads WITH miles / their miles (loads without miles
--   are excluded from the per-mile figure only).
-- Rows: one 'total', then per 'broker' (loads.broker_name) and per 'driver'.
-- ===========================================================================
create or replace function public.report_revenue(p_from date, p_to date)
returns table (
  dimension          text,
  subject_id         uuid,
  subject_label      text,
  loads              integer,
  revenue_cents      bigint,
  avg_revenue_cents  bigint,
  loads_with_miles   integer,
  loaded_miles       numeric,
  revenue_per_mile   numeric
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ws timestamptz;
  v_we timestamptz;
begin
  perform app.report_require('financial');
  select r.ws, r.we into v_ws, v_we from app.report_window(p_from, p_to) r;

  return query
  with c as (
    select l.broker_name, a.driver_id, l.rate_cents, l.miles
      from public.loads l
      join public.load_assignments a on a.load_id = l.id and a.unassigned_at is null
     where l.status = 'delivered'
       and l.actual_delivery_at >= v_ws and l.actual_delivery_at < v_we
  ),
  g as (
    select 'total'::text as dimension, null::uuid as subject_id, 'All delivered loads'::text as subject_label, 0 as ord,
           count(*) as n, coalesce(sum(c.rate_cents), 0) as rev,
           count(c.miles) as n_m, coalesce(sum(c.miles), 0) as mi,
           coalesce(sum(c.rate_cents) filter (where c.miles is not null), 0) as rev_m
      from c
    union all
    select 'broker', null, c.broker_name, 1,
           count(*), sum(c.rate_cents), count(c.miles), coalesce(sum(c.miles), 0),
           coalesce(sum(c.rate_cents) filter (where c.miles is not null), 0)
      from c group by c.broker_name
    union all
    select 'driver', c.driver_id, d.full_name || ' (' || d.driver_code || ')', 2,
           count(*), sum(c.rate_cents), count(c.miles), coalesce(sum(c.miles), 0),
           coalesce(sum(c.rate_cents) filter (where c.miles is not null), 0)
      from c join public.drivers d on d.id = c.driver_id
     group by c.driver_id, d.full_name, d.driver_code
  )
  select g.dimension, g.subject_id, g.subject_label, g.n::integer, g.rev::bigint,
         case when g.n > 0 then round(g.rev::numeric / g.n)::bigint else 0 end,
         g.n_m::integer, g.mi::numeric,
         case when g.mi > 0 then round(g.rev_m / 100.0 / g.mi, 2) end
    from g
   order by g.ord, g.rev desc, g.subject_label;
end
$$;

-- ===========================================================================
-- Delivery performance (operations): one row per delivered load in range (by actual
-- delivery time). on_time = actual_delivery_at <= delivery_at + p_grace_minutes.
-- minutes_late = whole minutes after the appointment (negative = early).
-- The grace is a configurable constant in TypeScript (DELIVERY_GRACE_MINUTES = 15).
-- ===========================================================================
create or replace function public.report_delivery_performance(p_from date, p_to date, p_grace_minutes integer default 15)
returns table (
  load_id            uuid,
  load_number        text,
  broker_name        text,
  driver_id          uuid,
  driver_label       text,
  delivery_at        timestamptz,
  actual_delivery_at timestamptz,
  minutes_late       integer,
  on_time            boolean
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ws timestamptz;
  v_we timestamptz;
begin
  perform app.report_require('operations');
  if p_grace_minutes is null or p_grace_minutes < 0 or p_grace_minutes > 1440 then
    raise exception 'p_grace_minutes must be between 0 and 1440' using errcode = '22023';
  end if;
  select r.ws, r.we into v_ws, v_we from app.report_window(p_from, p_to) r;

  return query
  select l.id, l.load_number, l.broker_name, a.driver_id,
         case when d.id is null then null else d.full_name || ' (' || d.driver_code || ')' end,
         l.delivery_at, l.actual_delivery_at,
         floor(extract(epoch from l.actual_delivery_at - l.delivery_at) / 60.0)::integer,
         l.actual_delivery_at <= l.delivery_at + make_interval(mins => p_grace_minutes)
    from public.loads l
    left join public.load_assignments a on a.load_id = l.id and a.unassigned_at is null
    left join public.drivers d on d.id = a.driver_id
   where l.status = 'delivered'
     and l.actual_delivery_at >= v_ws and l.actual_delivery_at < v_we
   order by l.actual_delivery_at, l.load_number;
end
$$;

-- ===========================================================================
-- Compliance events (compliance): counts by category, type and outcome.
--   violation  : violations.occurred_at in range; type = rule; outcome = status
--   correction : duty_event_corrections.requested_at in range; type = kind; outcome = status
--   review     : safety_reviews.opened_at in range; type = review_type;
--                outcome = outcome when closed, otherwise the open status
-- ===========================================================================
create or replace function public.report_compliance_events(p_from date, p_to date)
returns table (
  category   text,
  event_type text,
  outcome    text,
  events     integer
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ws timestamptz;
  v_we timestamptz;
begin
  perform app.report_require('compliance');
  select r.ws, r.we into v_ws, v_we from app.report_window(p_from, p_to) r;

  return query
  select x.category, x.event_type, x.outcome, count(*)::integer
    from (
      select 'violation'::text as category, v.rule::text as event_type, v.status::text as outcome, 1 as ord
        from public.violations v
       where v.occurred_at >= v_ws and v.occurred_at < v_we
      union all
      select 'correction', c.kind::text, c.status::text, 2
        from public.duty_event_corrections c
       where c.requested_at >= v_ws and c.requested_at < v_we
      union all
      select 'review', r.review_type::text, coalesce(r.outcome::text, r.status::text), 3
        from public.safety_reviews r
       where r.opened_at >= v_ws and r.opened_at < v_we
    ) x
   group by x.ord, x.category, x.event_type, x.outcome
   order by x.ord, count(*) desc, x.event_type, x.outcome;
end
$$;

-- ===========================================================================
-- Grants
-- ===========================================================================
revoke all on function public.report_driver_activity(date, date) from public, anon;
revoke all on function public.report_hos_usage(date, date) from public, anon;
revoke all on function public.report_load_performance(date, date) from public, anon;
revoke all on function public.report_miles_driven(date, date) from public, anon;
revoke all on function public.report_revenue(date, date) from public, anon;
revoke all on function public.report_delivery_performance(date, date, integer) from public, anon;
revoke all on function public.report_compliance_events(date, date) from public, anon;

grant execute on function public.report_driver_activity(date, date) to authenticated, service_role;
grant execute on function public.report_hos_usage(date, date) to authenticated, service_role;
grant execute on function public.report_load_performance(date, date) to authenticated, service_role;
grant execute on function public.report_miles_driven(date, date) to authenticated, service_role;
grant execute on function public.report_revenue(date, date) to authenticated, service_role;
grant execute on function public.report_delivery_performance(date, date, integer) to authenticated, service_role;
grant execute on function public.report_compliance_events(date, date) to authenticated, service_role;

comment on function public.report_driver_activity(date, date) is 'Phase 5 report (operations): duty hours per status from effective events, delivered loads and miles per driver. Local dates in company tz.';
comment on function public.report_hos_usage(date, date) is 'Phase 5 report (compliance): average/max daily drive and on-duty hours, engine snapshot warnings and HOS violations per driver.';
comment on function public.report_load_performance(date, date) is 'Phase 5 report (financial): loads by status (scheduled pickup in range), average planned/actual transit; status NULL = total.';
comment on function public.report_miles_driven(date, date) is 'Phase 5 report (operations): loaded and deadhead miles of delivered loads per driver and truck.';
comment on function public.report_revenue(date, date) is 'Phase 5 report (financial): revenue of delivered loads, total / per broker / per driver, revenue per mile.';
comment on function public.report_delivery_performance(date, date, integer) is 'Phase 5 report (operations): delivered loads with on-time flag (actual <= scheduled + grace minutes).';
comment on function public.report_compliance_events(date, date) is 'Phase 5 report (compliance): violations, corrections and safety reviews by type and outcome.';
