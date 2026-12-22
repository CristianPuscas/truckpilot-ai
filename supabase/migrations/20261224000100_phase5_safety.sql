-- TruckPilot AI — Phase 5 safety module (docs/ARCHITECTURE_PLAN.md §7 PHASE 5, §2.2, §3.2)
--
-- The tables (violations, safety_reviews, safety_review_notes, audit_logs) and their RLS
-- already exist (000800 / 000900). This migration adds the rules the /safety workflows
-- rely on, enforced in the database so a REST client cannot bypass them:
--   1. A dismissed / resolved violation needs a NON-BLANK resolution note (the Phase 1
--      check only required NOT NULL).
--   2. violations.assigned_to / safety_reviews.assigned_to must be an active admin or
--      safety user; a new assignee (other than the actor) is notified.
--   3. A log_review names a driver and a period; a violation_investigation names the
--      violation it investigates; a review may link a load (new safety_reviews.load_id).
--   4. get_safety_log_reviews_due(): active drivers with duty events in the last 7 days
--      and no closed log_review whose period reaches into those 7 days (the "Log reviews
--      due" card and list). Admin / safety only.
-- Duty logs are never modified here: corrections stay in the Phase 3 workflow.

-- ===========================================================================
-- 1. Resolution note: non-blank when a violation is dismissed or resolved
-- ===========================================================================
alter table public.violations
  add constraint violations_resolution_note_not_blank check (
    status not in ('dismissed','resolved')
    or (resolution_note is not null and btrim(resolution_note) <> '')
  );
alter table public.violations
  add constraint violations_resolution_note_length check (
    resolution_note is null or char_length(resolution_note) <= 2000
  );
comment on constraint violations_resolution_note_not_blank on public.violations is
  'Dismissing or resolving a violation requires a non-blank resolution note (Phase 5 safety).';

-- ===========================================================================
-- 2. Assignees: active admin or safety users only; notify a new assignee
-- ===========================================================================
create or replace function app.check_safety_assignee()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.assigned_to is not null
     and (tg_op = 'INSERT' or new.assigned_to is distinct from old.assigned_to) then
    if not exists (select 1 from public.profiles p
                    where p.id = new.assigned_to and p.is_active and p.role in ('admin','safety')) then
      raise exception 'Assignee must be an active admin or safety user' using errcode = 'P0001';
    end if;
  end if;
  return new;
end
$$;
revoke all on function app.check_safety_assignee() from public, anon, authenticated;

create trigger check_assignee before insert or update of assigned_to on public.violations
  for each row execute function app.check_safety_assignee();
create trigger check_assignee before insert or update of assigned_to on public.safety_reviews
  for each row execute function app.check_safety_assignee();

create or replace function app.notify_safety_assignee()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_title text;
  v_link  text;
begin
  if new.assigned_to is null
     or (tg_op = 'UPDATE' and new.assigned_to is not distinct from old.assigned_to)
     or new.assigned_to = (select auth.uid()) then
    return null;
  end if;
  if tg_table_name = 'violations' then
    v_title := 'Violation assigned to you';
    v_link  := '/safety?tab=violations&status=all&violation=' || new.id;
  else
    v_title := 'Safety review assigned to you';
    v_link  := '/safety?tab=investigations&review=' || new.id;
  end if;
  insert into public.notifications (recipient_id, type, severity, title, body, link_path,
                                    entity_table, entity_id, dedupe_key)
  values (new.assigned_to, 'safety_review_assigned', 'info', v_title,
          case when tg_table_name = 'violations' then left(new.description, 500)
               else left(new.title, 500) end,
          v_link, tg_table_name, new.id,
          'assigned:' || tg_table_name || ':' || new.id || ':' || new.assigned_to || ':' ||
            extract(epoch from now())::bigint)
  on conflict do nothing;
  return null;
end
$$;
revoke all on function app.notify_safety_assignee() from public, anon, authenticated;

create trigger notify_assignee after insert or update of assigned_to on public.violations
  for each row execute function app.notify_safety_assignee();
create trigger notify_assignee after insert or update of assigned_to on public.safety_reviews
  for each row execute function app.notify_safety_assignee();

-- ===========================================================================
-- 3. Review shape by type
-- ===========================================================================
alter table public.safety_reviews
  add constraint safety_reviews_log_review_shape check (
    review_type <> 'log_review'
    or (driver_id is not null and period_start is not null and period_end is not null)
  );
alter table public.safety_reviews
  add constraint safety_reviews_investigation_shape check (
    review_type <> 'violation_investigation' or violation_id is not null
  );

-- An investigation can be about a load (e.g. missing BOL/POD, a delivery incident).
alter table public.safety_reviews
  add column load_id uuid references public.loads (id) on delete restrict;
create index safety_reviews_load_idx on public.safety_reviews (load_id) where load_id is not null;
create index safety_reviews_violation_idx on public.safety_reviews (violation_id) where violation_id is not null;
comment on column public.safety_reviews.load_id is 'Optional load the review is about (Phase 5).';

-- ===========================================================================
-- 4. Log reviews due
-- ===========================================================================
create or replace function public.get_safety_log_reviews_due(p_days integer default 7)
returns table (
  driver_id            uuid,
  driver_code          text,
  full_name            text,
  events_in_window     integer,
  last_event_at        timestamptz,
  last_reviewed_through date
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_days  integer := least(greatest(coalesce(p_days, 7), 1), 31);
  v_today date := (now() at time zone app.company_timezone())::date;
begin
  if not (select app.has_role('{admin,safety}')) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  return query
  with ev as (
    select e.driver_id, count(*)::integer as n, max(e.started_at) as last_at
      from public.v_duty_events_effective e
     where e.started_at >= now() - make_interval(days => v_days)
       and e.started_at <= now()
     group by e.driver_id
  ),
  rv as (
    select r.driver_id, max(r.period_end) as through
      from public.safety_reviews r
     where r.review_type = 'log_review' and r.status = 'closed'
     group by r.driver_id
  )
  select d.id, d.driver_code::text, d.full_name, ev.n, ev.last_at, rv.through
    from public.drivers d
    join ev on ev.driver_id = d.id
    left join rv on rv.driver_id = d.id
   where d.employment_status = 'active'
     and (rv.through is null or rv.through < v_today - v_days)
   order by ev.last_at desc, d.full_name;
end
$$;
comment on function public.get_safety_log_reviews_due(integer) is
  'Active drivers with effective duty events in the last p_days (default 7) and no closed log_review whose period_end is on or after company-today − p_days. Admin / safety only.';
revoke all on function public.get_safety_log_reviews_due(integer) from public, anon;
grant execute on function public.get_safety_log_reviews_due(integer) to authenticated;
