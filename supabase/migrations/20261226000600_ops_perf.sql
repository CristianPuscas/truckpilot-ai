-- TruckPilot AI — 20261226000600: query performance (Phase 7 load test)
--
-- Load test (scripts/load-test.ts; 500 synthetic drivers, 90 days of events, ~180k
-- snapshots) found three statements that grow with history instead of fleet size.
-- Same results, different plans:
--
-- 1. v_driver_hos_latest: DISTINCT ON over every hos_calculations row (index-only scan of
--    the whole table, ~475 ms at 180k snapshots and linear in retention) → one LIMIT 1
--    index probe per driver (hos_calculations_driver_computed_idx).
-- 2. v_recent_activity: unioned every effective duty event (193k rows hashed and sorted
--    for an ORDER BY occurred_at DESC LIMIT 15, ~1.9 s). The duty-event branch now only
--    considers the 500 most recent status-change events (index range scan); callers read
--    the newest rows (dashboard: LIMIT 15), so the feed is unchanged.
-- 3. app.report_duty_by_day: joined every duty segment to every report day with a range
--    predicate (17M join-filter evaluations for 90 days, ~9.7 s — past PostgREST's
--    statement timeout). Each segment now expands only to the local days it touches.

-- ---------------------------------------------------------------------------
-- 1. Latest snapshot per driver
-- ---------------------------------------------------------------------------
create or replace view public.v_driver_hos_latest
with (security_invoker = true) as
select h.*
  from public.drivers d
  cross join lateral (
    select hc.*
      from public.hos_calculations hc
     where hc.driver_id = d.id
     order by hc.computed_at desc
     limit 1
  ) h;

-- ---------------------------------------------------------------------------
-- 2. Activity feed: duty-event branch bounded to the newest 500 events
-- ---------------------------------------------------------------------------
create or replace view public.v_recent_activity
with (security_invoker = true) as
select a.occurred_at,
       a.kind,
       a.title,
       a.actor_id,
       p.full_name as actor_name,
       a.entity_table,
       a.entity_id,
       a.link_path,
       a.driver_id
  from (
    -- load status changes (incl. creation)
    select h.changed_at as occurred_at,
           case when h.from_status is null then 'load_created' else 'load_status' end as kind,
           case when h.from_status is null
                then 'Load ' || l.load_number || ' created'
                else 'Load ' || l.load_number || ': ' || app.load_status_label(h.from_status)
                     || ' → ' || app.load_status_label(h.to_status)
           end as title,
           h.changed_by as actor_id,
           'loads'::text as entity_table,
           l.id as entity_id,
           '/loads/' || l.id::text as link_path,
           la.driver_id
      from public.load_status_history h
      join public.loads l on l.id = h.load_id
      left join public.load_assignments la on la.load_id = l.id and la.unassigned_at is null
    union all
    -- effective duty-status events
    select e.started_at,
           'duty_status',
           d.full_name || ': ' || app.duty_status_label(e.status),
           e.created_by,
           'duty_status_events',
           e.id,
           '/hos/' || d.id::text,
           d.id
      from public.v_duty_events_effective e
      join public.drivers d on d.id = e.driver_id
     where e.started_at <= now()
       and e.started_at >= coalesce((
             select min(x.started_at)
               from (select r.started_at
                       from public.duty_status_events r
                      where r.kind = 'status_change' and r.started_at <= now()
                      order by r.started_at desc
                      limit 500) x), '-infinity'::timestamptz)
    union all
    -- document uploads
    select doc.uploaded_at,
           'document_uploaded',
           'Document uploaded: ' || doc.title,
           doc.uploaded_by,
           'documents',
           doc.id,
           '/documents',
           doc.driver_id
      from public.documents doc
    union all
    -- violations recorded
    select v.detected_at,
           'violation_created',
           'Violation: ' || app.violation_rule_label(v.rule) || ' — ' || d.full_name,
           v.created_by,
           'violations',
           v.id,
           '/safety?tab=violations',
           v.driver_id
      from public.violations v
      join public.drivers d on d.id = v.driver_id
    union all
    -- corrections requested
    select c.requested_at,
           'correction_requested',
           'Log correction requested — ' || d.full_name,
           c.requested_by,
           'duty_event_corrections',
           c.id,
           '/hos/' || d.id::text,
           c.driver_id
      from public.duty_event_corrections c
      join public.drivers d on d.id = c.driver_id
    union all
    -- corrections reviewed
    select c.reviewed_at,
           'correction_' || c.status::text,
           'Log correction ' || c.status::text || ' — ' || d.full_name,
           c.reviewed_by,
           'duty_event_corrections',
           c.id,
           '/hos/' || d.id::text,
           c.driver_id
      from public.duty_event_corrections c
      join public.drivers d on d.id = c.driver_id
     where c.reviewed_at is not null
  ) a
  left join public.profiles p on p.id = a.actor_id;

comment on view public.v_recent_activity is 'Activity feed. kind: load_created|load_status|duty_status|document_uploaded|violation_created|correction_requested|correction_approved|correction_rejected. Duty-status rows: the newest 500 events only. Query with ORDER BY occurred_at DESC LIMIT n (n <= 500).';

-- ---------------------------------------------------------------------------
-- 3. Duty minutes per driver per local day
-- ---------------------------------------------------------------------------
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
    -- Only the report days the segment touches (its local start date .. local end date,
    -- clipped to the range); the overlap test below is the same as before.
    select seg.driver_id, dd.d, seg.status,
           extract(epoch from least(seg.e, dd.de) - greatest(seg.s, dd.ds)) / 60.0 as m
      from seg
      cross join w
      cross join lateral (
        select g::date as d,
               (g::date)::timestamp at time zone w.tz     as ds,
               (g::date + 1)::timestamp at time zone w.tz as de
          from generate_series(greatest((seg.s at time zone w.tz)::date, p_from),
                               least((seg.e at time zone w.tz)::date, p_to),
                               interval '1 day') g
      ) dd
     where seg.s < dd.de and seg.e > dd.ds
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
