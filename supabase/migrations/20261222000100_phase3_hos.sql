-- TruckPilot AI — Phase 3 (HOS data): correction review/cancel RPCs, correction
-- notifications, ELD CSV import RPC, HOS service helpers (stale-snapshot finder,
-- notification fan-out), HOS-aware driver availability.
-- Contract: docs/ARCHITECTURE_PLAN.md §2.2, §2.3, §3, §4.1, §7 PHASE 3.
-- No HOS arithmetic happens in SQL: snapshots are written by the TypeScript engine
-- (src/server/services/hos.ts) with the service role.

-- ===========================================================================
-- duty_event_corrections: adverse-driving flag on the proposal + consistency checks
-- (same rules as duty_status_events, so an approved proposal always fits the table)
-- ===========================================================================
alter table public.duty_event_corrections
  add column proposed_adverse_driving boolean;

alter table public.duty_event_corrections
  add constraint duty_event_corrections_proposed_special_category check (
    proposed_special_category is null
    or proposed_special_category = 'none'
    or (proposed_special_category = 'personal_conveyance' and proposed_status = 'off_duty')
    or (proposed_special_category = 'yard_move' and proposed_status = 'on_duty_not_driving')),
  add constraint duty_event_corrections_proposed_adverse check (
    not coalesce(proposed_adverse_driving, false) or proposed_status = 'driving'),
  add constraint duty_event_corrections_void_has_no_proposal check (
    kind <> 'void' or (proposed_status is null and proposed_started_at is null
                       and proposed_special_category is null and proposed_adverse_driving is null));

comment on column public.duty_event_corrections.proposed_adverse_driving is
  'Proposed adverse-driving flag (driving only). NULL = false.';

-- ===========================================================================
-- Notify reviewers (admin + safety, except the requester) when a correction is requested
-- ===========================================================================
create or replace function app.notify_correction_requested()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_driver text;
begin
  select d.full_name || ' (' || d.driver_code || ')' into v_driver
    from public.drivers d where d.id = new.driver_id;
  insert into public.notifications (recipient_id, type, severity, title, body, link_path,
                                    entity_table, entity_id, dedupe_key)
  select p.id, 'correction_requested', 'info',
         left('Log correction requested — ' || coalesce(v_driver, 'driver'), 200),
         left('A ' || new.kind::text || ' correction is waiting for review. Reason: ' || new.reason, 2000),
         '/hos/' || new.driver_id::text,
         'duty_event_corrections', new.id, 'correction_requested:' || new.id::text
    from public.profiles p
   where p.is_active and p.role in ('admin','safety') and p.id is distinct from new.requested_by
  on conflict (recipient_id, dedupe_key) where dedupe_key is not null do nothing;
  return null;
end
$$;

create trigger notify_correction_requested after insert on public.duty_event_corrections
  for each row execute function app.notify_correction_requested();

-- ===========================================================================
-- review_duty_correction(p_id, p_decision, p_note) — SECURITY DEFINER (§2.3, §7)
--   * admin/safety only; pending only (row locked)
--   * independent review when company_settings.require_independent_correction_review
--   * approve: inserts the correcting event (origin 'correction', supersedes the target
--     for edit/void, kind 'void' for voids) — the original row is never touched
--   * updates the correction, writes duty_correction.approved|rejected to audit_logs,
--     notifies the requester
-- ===========================================================================
create or replace function public.review_duty_correction(
  p_id       uuid,
  p_decision public.approval_status,
  p_note     text default null
)
returns public.duty_event_corrections
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid         uuid := auth.uid();
  v_role        public.app_role := app.current_app_role();
  v_note        text := nullif(btrim(coalesce(p_note, '')), '');
  v_independent boolean;
  v_corr        public.duty_event_corrections;
  v_target      public.duty_status_events;
  v_event_id    uuid;
  v_driver      text;
begin
  if v_uid is null or v_role is null or v_role not in ('admin','safety') then
    raise exception 'Only admin or safety staff can review log corrections' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('approved','rejected') then
    raise exception 'The decision must be approved or rejected' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 1000 then
    raise exception 'The review note must be at most 1000 characters' using errcode = '22023';
  end if;
  if p_decision = 'rejected' and v_note is null then
    raise exception 'A note explaining the rejection is required';
  end if;

  select * into v_corr from public.duty_event_corrections c where c.id = p_id for update;
  if not found then
    raise exception 'Correction not found';
  end if;
  if v_corr.status <> 'pending' then
    raise exception 'This correction is already %', v_corr.status;
  end if;

  select coalesce(s.require_independent_correction_review, true) into v_independent
    from public.company_settings s where s.id = 1;
  if coalesce(v_independent, true) and v_corr.requested_by = v_uid then
    raise exception 'Independent review is required: a correction must be reviewed by someone other than the person who requested it';
  end if;

  if p_decision = 'approved' then
    if v_corr.target_event_id is not null then
      select * into v_target from public.duty_status_events e where e.id = v_corr.target_event_id;
      if v_target.kind <> 'status_change' or exists (
           select 1 from public.duty_status_events s where s.supersedes_event_id = v_target.id) then
        raise exception 'The original event has already been changed by another correction. Reject this request and file a new one.';
      end if;
    end if;

    perform set_config('app.applying_correction', 'on', true);
    if v_corr.kind = 'void' then
      insert into public.duty_status_events (driver_id, kind, status, started_at, origin,
                                             supersedes_event_id, correction_id, notes, created_by)
      values (v_corr.driver_id, 'void', null, v_target.started_at, 'correction',
              v_target.id, v_corr.id, left('Voided by correction: ' || v_corr.reason, 500), v_uid)
      returning id into v_event_id;
    else
      insert into public.duty_status_events (driver_id, kind, status, started_at, origin,
                                             supersedes_event_id, correction_id, special_category,
                                             adverse_driving, location_text, notes, created_by)
      values (v_corr.driver_id, 'status_change', v_corr.proposed_status, v_corr.proposed_started_at,
              'correction', v_corr.target_event_id, v_corr.id,
              coalesce(v_corr.proposed_special_category, 'none'),
              coalesce(v_corr.proposed_adverse_driving, false) and v_corr.proposed_status = 'driving',
              case when v_corr.kind = 'edit' then coalesce(v_corr.proposed_location_text, v_target.location_text)
                   else v_corr.proposed_location_text end,
              case when v_corr.kind = 'edit' then coalesce(v_corr.proposed_notes, v_target.notes)
                   else v_corr.proposed_notes end,
              v_uid)
      returning id into v_event_id;
    end if;
    perform set_config('app.applying_correction', 'off', true);
  end if;

  update public.duty_event_corrections c
     set status = p_decision,
         reviewed_by = v_uid,
         reviewed_at = now(),
         review_note = v_note,
         applied_event_id = v_event_id
   where c.id = v_corr.id
  returning * into v_corr;

  insert into public.audit_logs (actor_id, actor_role, action, table_name, record_id, new_data, context)
  values (v_uid, v_role, 'duty_correction.' || p_decision::text, 'duty_event_corrections', v_corr.id::text,
          to_jsonb(v_corr),
          jsonb_build_object('driver_id', v_corr.driver_id, 'kind', v_corr.kind,
                             'target_event_id', v_corr.target_event_id, 'applied_event_id', v_event_id));

  if v_corr.requested_by <> v_uid then
    select d.full_name || ' (' || d.driver_code || ')' into v_driver
      from public.drivers d where d.id = v_corr.driver_id;
    insert into public.notifications (recipient_id, type, severity, title, body, link_path,
                                      entity_table, entity_id, dedupe_key)
    select p.id, 'correction_reviewed',
           case when p_decision = 'approved' then 'info' else 'warning' end::public.notification_severity,
           left('Log correction ' || p_decision::text || ' — ' || coalesce(v_driver, 'driver'), 200),
           left(coalesce('Reviewer note: ' || v_note, 'No reviewer note.'), 2000),
           '/hos/' || v_corr.driver_id::text, 'duty_event_corrections', v_corr.id,
           'correction_reviewed:' || v_corr.id::text
      from public.profiles p
     where p.id = v_corr.requested_by and p.is_active
    on conflict (recipient_id, dedupe_key) where dedupe_key is not null do nothing;
  end if;

  return v_corr;
end
$$;
comment on function public.review_duty_correction(uuid, public.approval_status, text) is
  'Approve/reject a pending duty-event correction (admin/safety; independent reviewer when required). Approval appends the correcting event; originals are never modified.';
revoke all on function public.review_duty_correction(uuid, public.approval_status, text) from public, anon;
grant execute on function public.review_duty_correction(uuid, public.approval_status, text) to authenticated;

-- ===========================================================================
-- cancel_duty_correction(p_id) — requester only, pending only
-- ===========================================================================
create or replace function public.cancel_duty_correction(p_id uuid)
returns public.duty_event_corrections
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := auth.uid();
  v_role public.app_role := app.current_app_role();
  v_corr public.duty_event_corrections;
begin
  if v_uid is null or v_role is null then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_corr from public.duty_event_corrections c where c.id = p_id for update;
  if not found then
    raise exception 'Correction not found';
  end if;
  if v_corr.requested_by <> v_uid then
    raise exception 'Only the person who requested a correction can cancel it' using errcode = '42501';
  end if;
  if v_corr.status <> 'pending' then
    raise exception 'This correction is already %', v_corr.status;
  end if;
  update public.duty_event_corrections c set status = 'cancelled' where c.id = p_id returning * into v_corr;
  insert into public.audit_logs (actor_id, actor_role, action, table_name, record_id, new_data, context)
  values (v_uid, v_role, 'duty_correction.cancelled', 'duty_event_corrections', v_corr.id::text,
          to_jsonb(v_corr), jsonb_build_object('driver_id', v_corr.driver_id));
  return v_corr;
end
$$;
revoke all on function public.cancel_duty_correction(uuid) from public, anon;
grant execute on function public.cancel_duty_correction(uuid) to authenticated;

-- ===========================================================================
-- import_eld_duty_events(p_rows jsonb) — ELD CSV commit (SECURITY INVOKER: RLS applies,
-- created_by = auth.uid()). Atomic; idempotent by (driver_id, source_ref).
-- p_rows: [{row_no, driver_id, status, started_at, location_text, source_ref}, ...]
-- Returns one row per input row: inserted = false when the source_ref already existed.
-- ===========================================================================
create or replace function public.import_eld_duty_events(p_rows jsonb)
returns table (row_no integer, event_id uuid, inserted boolean)
language plpgsql
volatile
security invoker
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.has_role('{admin,safety}') then
    raise exception 'Only admin or safety staff can import duty events' using errcode = '42501';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0
     or jsonb_array_length(p_rows) > 2000 then
    raise exception 'Import must contain between 1 and 2000 rows' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p_rows) r
              where coalesce(btrim(r ->> 'source_ref'), '') = '') then
    raise exception 'Every imported row needs a source_ref' using errcode = '22023';
  end if;

  return query
  with src as (
    select (r ->> 'row_no')::integer                      as rn,
           (r ->> 'driver_id')::uuid                      as drv,
           (r ->> 'status')::public.duty_status           as st,
           (r ->> 'started_at')::timestamptz              as at,
           nullif(btrim(coalesce(r ->> 'location_text', '')), '') as loc,
           btrim(r ->> 'source_ref')                      as ref
      from jsonb_array_elements(p_rows) r
  ),
  ins as (
    insert into public.duty_status_events (driver_id, status, started_at, origin, location_text, source_ref)
    select s.drv, s.st, s.at, 'eld_import', s.loc, s.ref
      from src s
     order by s.drv, s.at, s.ref
    on conflict (driver_id, source_ref) where source_ref is not null do nothing
    returning id, driver_id, source_ref
  )
  select s.rn, i.id, (i.id is not null)
    from src s
    left join ins i on i.driver_id = s.drv and i.source_ref = s.ref
   order by s.rn;
end
$$;
comment on function public.import_eld_duty_events(jsonb) is
  'ELD CSV import commit (admin/safety, RLS applies). Idempotent by (driver_id, source_ref).';
revoke all on function public.import_eld_duty_events(jsonb) from public, anon;
grant execute on function public.import_eld_duty_events(jsonb) to authenticated;

-- ===========================================================================
-- HOS service helpers (service role only; called by src/server/services/hos.ts)
-- ===========================================================================

-- Drivers whose latest snapshot is missing, older than p_max_age_minutes, or older than
-- any change to their input (a duty event appended — incl. corrections/voids —, the
-- driver row (timezone) or company settings). Without p_driver_ids: active drivers with
-- an event in the last 9 days (the engine's input window).
create or replace function public.hos_stale_drivers(
  p_driver_ids      uuid[] default null,
  p_max_age_minutes integer default 15,
  p_limit           integer default 200
)
returns table (driver_id uuid, last_computed_at timestamptz)
language sql
stable
security invoker
set search_path = ''
as $$
  with settings as (
    select coalesce((select s.updated_at from public.company_settings s where s.id = 1), '-infinity'::timestamptz) as changed_at
  ),
  candidates as (
    select d.id, d.updated_at
      from public.drivers d
     where case when p_driver_ids is null
                then d.employment_status = 'active'
                     and exists (select 1 from public.duty_status_events e
                                  where e.driver_id = d.id and e.started_at >= now() - interval '9 days')
                else d.id = any (p_driver_ids) end
  )
  select c.id, h.computed_at
    from candidates c
    cross join settings st
    left join lateral (
      select hc.computed_at from public.hos_calculations hc
       where hc.driver_id = c.id order by hc.computed_at desc limit 1
    ) h on true
   where h.computed_at is null
      or h.computed_at < now() - make_interval(mins => greatest(coalesce(p_max_age_minutes, 15), 0))
      or c.updated_at > h.computed_at
      or st.changed_at > h.computed_at
      or exists (select 1 from public.duty_status_events e
                  where e.driver_id = c.id and e.created_at > h.computed_at)
   order by h.computed_at nulls first, c.id
   limit greatest(coalesce(p_limit, 200), 0)
$$;
revoke all on function public.hos_stale_drivers(uuid[], integer, integer) from public, anon, authenticated;
grant execute on function public.hos_stale_drivers(uuid[], integer, integer) to service_role;

-- Deduped HOS notification fan-out. p_rows: [{recipient_id, type, severity, title, body,
-- link_path, entity_table, entity_id, dedupe_key}]. Only hos_warning / hos_violation;
-- inactive recipients are skipped; (recipient_id, dedupe_key) duplicates do nothing.
create or replace function public.hos_insert_notifications(p_rows jsonb)
returns integer
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'p_rows must be a JSON array' using errcode = '22023';
  end if;
  insert into public.notifications (recipient_id, type, severity, title, body, link_path,
                                    entity_table, entity_id, dedupe_key)
  select p.id,
         (r ->> 'type')::public.notification_type,
         coalesce(r ->> 'severity', 'info')::public.notification_severity,
         left(r ->> 'title', 200),
         left(r ->> 'body', 2000),
         r ->> 'link_path',
         r ->> 'entity_table',
         (r ->> 'entity_id')::uuid,
         r ->> 'dedupe_key'
    from jsonb_array_elements(p_rows) r
    join public.profiles p on p.id = (r ->> 'recipient_id')::uuid and p.is_active
   where r ->> 'type' in ('hos_warning','hos_violation')
     and coalesce(r ->> 'dedupe_key', '') <> ''
  on conflict (recipient_id, dedupe_key) where dedupe_key is not null do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end
$$;
revoke all on function public.hos_insert_notifications(jsonb) from public, anon, authenticated;
grant execute on function public.hos_insert_notifications(jsonb) to service_role;

-- ===========================================================================
-- v_driver_current_status: Phase 3 availability rule (§4.1) — a driver whose latest
-- FRESH (≤ 30 min) engine snapshot says can_drive = false is 'unavailable'.
-- Same columns as before (create or replace keeps dependents valid).
-- ===========================================================================
create or replace view public.v_driver_current_status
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
         when hos.can_drive = false then 'unavailable'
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
  ) al on true
  left join lateral (
    select h.can_drive
      from public.hos_calculations h
     where h.driver_id = d.id
       and h.computed_at > now() - interval '30 minutes'
     order by h.computed_at desc
     limit 1
  ) hos on true;
comment on view public.v_driver_current_status is 'One row per driver. activity_state: driving|on_duty|sleeper|on_break|off_duty|no_data. availability: available|on_load|unavailable|inactive (unavailable also when the latest fresh HOS snapshot has can_drive = false). See ARCHITECTURE_PLAN §4.1.';
select app.lock_down_view('public.v_driver_current_status');

-- Dashboard (§4.2): get_dashboard_stats already reports hos_engine_active = any snapshot
-- exists and hos_warnings = active drivers whose latest snapshot (≤ 30 min old) has
-- alert_level in (warning, out_of_hours, violation). The server refreshes stale
-- snapshots (services/hos.ensureFreshSnapshots) before calling it. No change needed.
