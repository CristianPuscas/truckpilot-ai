-- TruckPilot AI — 001000: dashboard views and RPCs
-- Contract: docs/ARCHITECTURE_PLAN.md §2.3, §4
-- All views are security_invoker (RLS of the caller applies). RPCs are SECURITY INVOKER.
-- "Active load statuses" = ('assigned','dispatched','picked_up','in_transit').
-- No HOS computation in SQL: HOS numbers come only from hos_calculations (Phase 3 engine).

-- ---------------------------------------------------------------------------
-- Label helpers (used for activity titles)
-- ---------------------------------------------------------------------------
create or replace function app.duty_status_label(p public.duty_status)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p
    when 'off_duty' then 'Off duty'
    when 'sleeper_berth' then 'Sleeper berth'
    when 'driving' then 'Driving'
    when 'on_duty_not_driving' then 'On duty (not driving)'
  end
$$;

create or replace function app.load_status_label(p public.load_status)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p
    when 'available' then 'Available'
    when 'assigned' then 'Assigned'
    when 'dispatched' then 'Dispatched'
    when 'picked_up' then 'Picked up'
    when 'in_transit' then 'In transit'
    when 'delivered' then 'Delivered'
    when 'cancelled' then 'Cancelled'
  end
$$;

create or replace function app.violation_rule_label(p public.violation_rule)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p
    when 'hos_11_hour_driving' then '11-hour driving limit'
    when 'hos_14_hour_window' then '14-hour window'
    when 'hos_30_min_break' then '30-minute break'
    when 'hos_60_7_cycle' then '60-hour/7-day cycle'
    when 'hos_70_8_cycle' then '70-hour/8-day cycle'
    when 'missing_log' then 'Missing log'
    when 'form_and_manner' then 'Form and manner'
    when 'cdl_expired' then 'CDL expired'
    when 'medical_card_expired' then 'Medical card expired'
    when 'other' then 'Other'
  end
$$;

-- ===========================================================================
-- v_driver_current_status (§4.1)
--   latest          = most recent effective event with started_at <= now()
--                     (ties broken by created_at desc)
--   previous_status = status of the effective event immediately before latest
--   activity_state  = no_data | driving | on_duty | sleeper | on_break | off_duty
--     on_break: off_duty AND now() - started_at < 10h AND previous_status in (driving, on_duty_not_driving)
--   has_active_load = an active (not unassigned) load assignment, as primary OR co-driver,
--                     on a load with an active status
--   availability    = inactive (employment_status <> 'active') > on_load > unavailable (driving) > available
-- ===========================================================================
create view public.v_driver_current_status
with (security_invoker = true) as
select d.id                    as driver_id,
       d.driver_code,
       d.full_name,
       d.employment_status,
       d.dispatcher_id,
       cur.status              as current_status,
       cur.started_at          as status_since,
       prev.status             as previous_status,
       st.activity_state,
       (al.load_id is not null) as has_active_load,
       al.load_id              as active_load_id,
       al.load_number          as active_load_number,
       al.load_status          as active_load_status,
       case
         when d.employment_status <> 'active' then 'inactive'
         when al.load_id is not null then 'on_load'
         when st.activity_state = 'driving' then 'unavailable'
         else 'available'
       end                     as availability
  from public.drivers d
  left join lateral (
    select e.id, e.status, e.started_at, e.created_at
      from public.v_duty_events_effective e
     where e.driver_id = d.id
       and e.started_at <= now()
     order by e.started_at desc, e.created_at desc, e.id desc
     limit 1
  ) cur on true
  left join lateral (
    select e.status
      from public.v_duty_events_effective e
     where e.driver_id = d.id
       and e.id <> cur.id
       and (e.started_at < cur.started_at
            or (e.started_at = cur.started_at and e.created_at < cur.created_at))
     order by e.started_at desc, e.created_at desc, e.id desc
     limit 1
  ) prev on true
  cross join lateral (
    select case
      when cur.id is null then 'no_data'
      when cur.status = 'driving' then 'driving'
      when cur.status = 'on_duty_not_driving' then 'on_duty'
      when cur.status = 'sleeper_berth' then 'sleeper'
      when cur.status = 'off_duty'
           and now() - cur.started_at < interval '10 hours'
           and prev.status in ('driving','on_duty_not_driving') then 'on_break'
      else 'off_duty'
    end as activity_state
  ) st
  left join lateral (
    select l.id as load_id, l.load_number, l.status as load_status
      from public.load_assignments a
      join public.loads l on l.id = a.load_id
     where a.unassigned_at is null
       and (a.driver_id = d.id or a.co_driver_id = d.id)
       and l.status in ('assigned','dispatched','picked_up','in_transit')
     order by case l.status when 'in_transit' then 1 when 'picked_up' then 2
                            when 'dispatched' then 3 else 4 end,
              l.pickup_at
     limit 1
  ) al on true;
comment on view public.v_driver_current_status is 'One row per driver. activity_state: driving|on_duty|sleeper|on_break|off_duty|no_data. availability: available|on_load|unavailable|inactive. See ARCHITECTURE_PLAN §4.1.';

select app.lock_down_view('public.v_driver_current_status');

-- ===========================================================================
-- v_recent_activity (§2.3, §4.4)
-- ===========================================================================
create view public.v_recent_activity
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
comment on view public.v_recent_activity is 'Activity feed. kind: load_created|load_status|duty_status|document_uploaded|violation_created|correction_requested|correction_approved|correction_rejected. Query with ORDER BY occurred_at DESC LIMIT n.';

select app.lock_down_view('public.v_recent_activity');

-- ===========================================================================
-- get_dashboard_stats(p_scope) → jsonb (§4.2)
-- ===========================================================================
create or replace function public.get_dashboard_stats(p_scope text default 'all')
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_mine   boolean;
  v_engine boolean;
  v_result jsonb;
begin
  if p_scope is null or p_scope not in ('all','mine') then
    raise exception 'p_scope must be ''all'' or ''mine''' using errcode = '22023';
  end if;
  if not app.is_staff() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  v_mine := (p_scope = 'mine');

  -- The HOS engine is "active" once any snapshot exists (Phase 3+). Until then HOS
  -- warnings are UNKNOWN (null), never approximated in SQL.
  v_engine := exists (select 1 from public.hos_calculations);

  with drv as (
    select s.*
      from public.v_driver_current_status s
     where not v_mine or s.dispatcher_id = v_uid
  ),
  my_drivers as (
    select d.id from public.drivers d where not v_mine or d.dispatcher_id = v_uid
  ),
  lds as (
    select l.*
      from public.loads l
     where not v_mine
        or exists (select 1
                     from public.load_assignments a
                     join public.drivers d on d.id = a.driver_id
                    where a.load_id = l.id and a.unassigned_at is null and d.dispatcher_id = v_uid)
  ),
  driver_stats as (
    select count(*) filter (where employment_status <> 'terminated')                                     as total_drivers,
           count(*) filter (where employment_status = 'active')                                          as active_drivers,
           count(*) filter (where employment_status = 'active' and availability = 'available')           as available_drivers,
           count(*) filter (where employment_status = 'active' and activity_state in ('driving','on_duty')) as drivers_on_duty,
           count(*) filter (where employment_status = 'active' and activity_state = 'driving')            as drivers_driving,
           count(*) filter (where employment_status = 'active' and activity_state = 'on_duty')            as drivers_on_duty_not_driving,
           count(*) filter (where employment_status = 'active' and activity_state = 'sleeper')            as drivers_sleeper,
           count(*) filter (where employment_status = 'active' and activity_state = 'on_break')           as drivers_on_break,
           count(*) filter (where employment_status = 'active' and activity_state = 'off_duty')           as drivers_off_duty,
           count(*) filter (where employment_status = 'active' and activity_state = 'no_data')            as drivers_no_data,
           count(*) filter (where employment_status = 'active' and availability = 'on_load')             as drivers_on_load
      from drv
  ),
  hos as (
    select count(*) as hos_warnings
      from public.v_driver_hos_latest h
      join drv on drv.driver_id = h.driver_id and drv.employment_status = 'active'
     where h.alert_level in ('warning','out_of_hours','violation')
       and h.computed_at > now() - interval '30 minutes'
  ),
  load_stats as (
    select count(*) filter (where status in ('assigned','dispatched','picked_up','in_transit'))          as active_loads,
           count(*) filter (where status in ('picked_up','in_transit'))                                  as pending_deliveries,
           count(*) filter (where status in ('picked_up','in_transit') and delivery_at < now())          as overdue_deliveries,
           count(*) filter (where status = 'delivered' and actual_delivery_at >= now() - interval '30 days') as completed_loads_30d,
           count(*) filter (where status = 'available')                                                  as unassigned_loads
      from lds
  )
  select jsonb_build_object(
           'scope',                       p_scope,
           'total_drivers',               ds.total_drivers,
           'active_drivers',              ds.active_drivers,
           'available_drivers',           ds.available_drivers,
           'drivers_on_duty',             ds.drivers_on_duty,
           'drivers_driving',             ds.drivers_driving,
           'drivers_on_duty_not_driving', ds.drivers_on_duty_not_driving,
           'drivers_sleeper',             ds.drivers_sleeper,
           'drivers_on_break',            ds.drivers_on_break,
           'drivers_off_duty',            ds.drivers_off_duty,
           'drivers_no_data',             ds.drivers_no_data,
           'drivers_on_load',             ds.drivers_on_load,
           'hos_engine_active',           v_engine,
           'hos_warnings',                case when v_engine then (select hos_warnings from hos) end,
           'active_loads',                ls.active_loads,
           'pending_deliveries',          ls.pending_deliveries,
           'overdue_deliveries',          ls.overdue_deliveries,
           'completed_loads_30d',         ls.completed_loads_30d,
           'unassigned_loads',            ls.unassigned_loads,
           'open_violations',             (select count(*) from public.violations v
                                             where v.status in ('open','under_review')
                                               and v.driver_id in (select id from my_drivers)),
           'pending_corrections',         (select count(*) from public.duty_event_corrections c
                                             where c.status = 'pending'
                                               and c.driver_id in (select id from my_drivers)),
           'expiring_items',              (select count(*) from public.v_compliance_expirations x
                                             where x.state in ('expiring','expired')
                                               and (not v_mine or (x.subject_type = 'driver'
                                                    and x.subject_id in (select id from my_drivers)))),
           'expired_items',               (select count(*) from public.v_compliance_expirations x
                                             where x.state = 'expired'
                                               and (not v_mine or (x.subject_type = 'driver'
                                                    and x.subject_id in (select id from my_drivers)))),
           'duty_data_available',         exists (select 1 from public.duty_status_events),
           'generated_at',                now()
         )
    into v_result
    from driver_stats ds cross join load_stats ls;

  return v_result;
end
$$;
comment on function public.get_dashboard_stats(text) is 'Dashboard KPIs (ARCHITECTURE_PLAN §4.2). p_scope: all | mine (drivers.dispatcher_id = auth.uid(); loads via current assignment''s primary driver). hos_warnings is NULL while hos_engine_active = false.';

revoke all on function public.get_dashboard_stats(text) from public, anon;
grant execute on function public.get_dashboard_stats(text) to authenticated, service_role;

-- ===========================================================================
-- get_fleet_activity(p_days, p_scope) → daily series (§4.3)
--   day            local date in company_settings.home_terminal_timezone (last p_days, incl. today)
--   driving_hours  sum of effective 'driving' segments clipped to the local day
--   on_duty_hours  sum of effective 'driving' + 'on_duty_not_driving' segments (FMCSA on-duty
--                  time includes driving), clipped to the local day
--   segment        [started_at, next effective event's started_at), open segment ends at now()
--   loads_*        load_status_history.to_status = picked_up / delivered by changed_at local day;
--                  loads_created by loads.created_at local day
-- ===========================================================================
create or replace function public.get_fleet_activity(p_days integer default 14, p_scope text default 'all')
returns table (
  day             date,
  driving_hours   numeric,
  on_duty_hours   numeric,
  loads_picked_up integer,
  loads_delivered integer,
  loads_created   integer
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_tz    text := app.company_timezone();
  v_today date;
  v_mine  boolean;
begin
  if p_days is null or p_days < 1 or p_days > 90 then
    raise exception 'p_days must be between 1 and 90' using errcode = '22023';
  end if;
  if p_scope is null or p_scope not in ('all','mine') then
    raise exception 'p_scope must be ''all'' or ''mine''' using errcode = '22023';
  end if;
  if not app.is_staff() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  v_mine  := (p_scope = 'mine');
  v_today := (now() at time zone v_tz)::date;

  return query
  with days as (
    select g::date as d,
           (g::date)::timestamp at time zone v_tz       as day_start,
           (g::date + 1)::timestamp at time zone v_tz   as day_end
      from generate_series(v_today - (p_days - 1), v_today, interval '1 day') g
  ),
  win as (select min(day_start) as ws, max(day_end) as we from days),
  my_drivers as (
    select dr.id from public.drivers dr where not v_mine or dr.dispatcher_id = v_uid
  ),
  ev as (
    select e.driver_id, e.status, e.started_at,
           lead(e.started_at) over (partition by e.driver_id order by e.started_at, e.created_at, e.id) as next_at
      from public.v_duty_events_effective e, win
     where e.started_at <= now()
       and e.started_at >= win.ws - interval '31 days'
       and e.driver_id in (select id from my_drivers)
  ),
  seg as (
    select ev.status, ev.started_at as s, least(coalesce(ev.next_at, now()), now()) as e
      from ev, win
     where ev.status in ('driving','on_duty_not_driving')
       and coalesce(ev.next_at, now()) > win.ws
  ),
  hours as (
    select days.d,
           coalesce(sum(extract(epoch from least(seg.e, days.day_end) - greatest(seg.s, days.day_start)))
                    filter (where seg.status = 'driving'), 0) / 3600.0 as drive_h,
           coalesce(sum(extract(epoch from least(seg.e, days.day_end) - greatest(seg.s, days.day_start)))
                    filter (where seg.status is not null), 0) / 3600.0 as on_duty_h
      from days
      left join seg on seg.s < days.day_end and seg.e > days.day_start
     group by days.d
  ),
  my_loads as (
    select l.id, l.created_at
      from public.loads l
     where not v_mine
        or exists (select 1 from public.load_assignments a
                    where a.load_id = l.id and a.unassigned_at is null
                      and a.driver_id in (select id from my_drivers))
  ),
  hist as (
    select days.d,
           count(*) filter (where h.to_status = 'picked_up') as picked,
           count(*) filter (where h.to_status = 'delivered') as delivered
      from days
      join public.load_status_history h on h.changed_at >= days.day_start and h.changed_at < days.day_end
      join my_loads ml on ml.id = h.load_id
     group by days.d
  ),
  created as (
    select days.d, count(*) as n
      from days
      join my_loads ml on ml.created_at >= days.day_start and ml.created_at < days.day_end
     group by days.d
  )
  select days.d,
         round(hours.drive_h::numeric, 1),
         round(hours.on_duty_h::numeric, 1),
         coalesce(hist.picked, 0)::integer,
         coalesce(hist.delivered, 0)::integer,
         coalesce(created.n, 0)::integer
    from days
    join hours on hours.d = days.d
    left join hist on hist.d = days.d
    left join created on created.d = days.d
   order by days.d;
end
$$;
comment on function public.get_fleet_activity(integer, text) is 'Daily fleet activity (ARCHITECTURE_PLAN §4.3). on_duty_hours includes driving. p_scope: all | mine.';

revoke all on function public.get_fleet_activity(integer, text) from public, anon;
grant execute on function public.get_fleet_activity(integer, text) to authenticated, service_role;

-- ===========================================================================
-- Final sweep: every public table/view/sequence closed to anon; no TRUNCATE etc. for
-- authenticated (TRUNCATE bypasses RLS). Policies/grants above stay in force.
-- ===========================================================================
do $$
declare
  r record;
begin
  for r in
    select c.oid::regclass as rel, c.relkind
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r','p','v','m','S')
  loop
    execute format('revoke all on %s from anon', r.rel);
    if r.relkind in ('r','p') then
      execute format('revoke truncate, references, trigger on %s from authenticated', r.rel);
    end if;
  end loop;
end
$$;
