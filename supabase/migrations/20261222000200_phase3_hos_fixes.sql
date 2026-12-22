-- TruckPilot AI — Phase 3 fixes (HOS verification findings).
--   1. Engine violations the engine no longer finds ("superseded by recalculation") are
--      closed (status 'resolved' + resolution note), never left open. Existing rows are
--      closed here; a check constraint keeps them from being open again, so
--      get_dashboard_stats.open_violations (status in open/under_review) never counts them.
--   2. duty_event_corrections.cancelled_at (when a requester cancelled).
--   3. Semantic audit entry `duty_correction.requested` for every correction request.
-- Contract: docs/ARCHITECTURE_PLAN.md §2.3, §3.5, §4.2, §7 PHASE 3; docs/HOS_ENGINE.md §7.

-- ===========================================================================
-- 1. Superseded engine violations → resolved (audited by the row audit trigger)
-- ===========================================================================
update public.violations v
   set status = 'resolved',
       resolution_note = 'Auto-resolved: after a recalculation (e.g. a log correction or completed log entry) the HOS engine no longer detects this violation. The row is kept for the record.',
       details = v.details || jsonb_build_object('resolution', 'superseded_by_recalc')
 where v.source = 'hos_engine'
   and v.status in ('open','under_review')
   and coalesce(v.details ->> 'superseded_by_recalc', 'false') = 'true';

alter table public.violations
  add constraint violations_superseded_not_open check (
    source <> 'hos_engine'
    or status not in ('open','under_review')
    or coalesce(details ->> 'superseded_by_recalc', 'false') <> 'true');

comment on constraint violations_superseded_not_open on public.violations is
  'An engine violation flagged superseded_by_recalc is closed (resolved, details.resolution = superseded_by_recalc); it can never count as open.';

-- ===========================================================================
-- 2. duty_event_corrections.cancelled_at
-- ===========================================================================
alter table public.duty_event_corrections
  add column cancelled_at timestamptz;

update public.duty_event_corrections c
   set cancelled_at = c.requested_at
 where c.status = 'cancelled' and c.cancelled_at is null;

alter table public.duty_event_corrections
  add constraint duty_event_corrections_cancelled check ((status = 'cancelled') = (cancelled_at is not null));

comment on column public.duty_event_corrections.cancelled_at is
  'When the requester cancelled the pending request (status = cancelled).';

-- The update guard lets only the review/cancel fields change.
create or replace function app.guard_duty_correction_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (to_jsonb(new) - array['status','reviewed_by','reviewed_at','review_note','applied_event_id','cancelled_at'])
     is distinct from
     (to_jsonb(old) - array['status','reviewed_by','reviewed_at','review_note','applied_event_id','cancelled_at']) then
    raise exception 'Only the review fields of a correction can change' using errcode = '23514';
  end if;
  if old.status <> 'pending' and new.status is distinct from old.status then
    raise exception 'Correction already %', old.status using errcode = '23514';
  end if;
  return new;
end
$$;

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
  update public.duty_event_corrections c
     set status = 'cancelled', cancelled_at = now()
   where c.id = p_id
  returning * into v_corr;
  insert into public.audit_logs (actor_id, actor_role, action, table_name, record_id, new_data, context)
  values (v_uid, v_role, 'duty_correction.cancelled', 'duty_event_corrections', v_corr.id::text,
          to_jsonb(v_corr), jsonb_build_object('driver_id', v_corr.driver_id));
  return v_corr;
end
$$;
revoke all on function public.cancel_duty_correction(uuid) from public, anon;
grant execute on function public.cancel_duty_correction(uuid) to authenticated;

-- ===========================================================================
-- 3. duty_correction.requested audit entry (alongside the generic row audit)
-- ===========================================================================
create or replace function app.audit_correction_requested()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.audit_logs (actor_id, actor_role, action, table_name, record_id, new_data, context)
  values ((select auth.uid()), app.current_app_role(), 'duty_correction.requested', 'duty_event_corrections',
          new.id::text, to_jsonb(new),
          jsonb_build_object('driver_id', new.driver_id, 'kind', new.kind,
                             'target_event_id', new.target_event_id, 'requested_by', new.requested_by));
  return null;
end
$$;

create trigger audit_correction_requested after insert on public.duty_event_corrections
  for each row execute function app.audit_correction_requested();
