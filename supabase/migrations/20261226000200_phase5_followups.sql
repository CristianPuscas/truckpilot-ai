-- TruckPilot AI — Phase 7: Phase 5 verification follow-ups (docs/ARCHITECTURE_PLAN.md, end)
--
-- L-1  Every violation status change made through the app path carries a note.
--      Before: the DB required a resolution note only for dismissed / resolved, while the
--      server action required a note for every change (and kept it only in the audit log
--      for open / under review). Decision: the DB enforces the action's rule for every
--      signed-in caller (auth.uid() is not null — the Data API with a user JWT, i.e. the
--      app and anyone holding a user session). `resolution_note` now holds the note of the
--      latest status change (the resolution note once closed). The HOS engine (service
--      role, auth.uid() is null) keeps writing its own fixed notes / reopening with null.
--      Limitation: the trigger cannot tell a re-sent identical note from a fresh one; the
--      audit log (violation.status_changed) keeps every note with its change.
--
-- I-3  Revenue joined the active load assignment with an INNER join, so a delivered load
--      without an active assignment was missing from the total and broker rows while
--      delivery performance (LEFT join) listed it. Revenue now LEFT-joins like delivery
--      performance: such loads count in the total and per broker, and appear in the
--      per-driver table as "No driver assigned" so the driver rows still add up to the
--      total. Driver activity is per driver by definition (an unassigned load has no driver
--      to credit), so its result does not change; its join is documented below.

-- ===========================================================================
-- L-1
-- ===========================================================================
create or replace function app.require_violation_status_note()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status is distinct from old.status
     and auth.uid() is not null
     and nullif(btrim(coalesce(new.resolution_note, '')), '') is null then
    raise exception 'A note is required for every violation status change'
      using errcode = '23514', hint = 'Set resolution_note in the same update as status.';
  end if;
  return new;
end
$$;
comment on function app.require_violation_status_note() is
  'L-1 (Phase 7): a signed-in caller must store a non-blank resolution_note (the note of this status change) with every violation status change. Service-role / engine writes are exempt.';
revoke execute on function app.require_violation_status_note() from public, anon;

create trigger require_violation_status_note
  before update of status on public.violations
  for each row execute function app.require_violation_status_note();

comment on column public.violations.resolution_note is
  'Note of the latest status change: the resolution note for dismissed / resolved / confirmed, the reason for open / under review (required for every status change by a signed-in caller). Full history: audit_logs violation.status_changed.';

-- ===========================================================================
-- I-3: revenue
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
    -- Same join as report_delivery_performance: every delivered load, with its driver if any.
    select l.broker_name, a.driver_id, l.rate_cents, l.miles
      from public.loads l
      left join public.load_assignments a on a.load_id = l.id and a.unassigned_at is null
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
    select 'driver', c.driver_id,
           case when c.driver_id is null then 'No driver assigned'
                else d.full_name || ' (' || d.driver_code || ')' end,
           2,
           count(*), sum(c.rate_cents), count(c.miles), coalesce(sum(c.miles), 0),
           coalesce(sum(c.rate_cents) filter (where c.miles is not null), 0)
      from c left join public.drivers d on d.id = c.driver_id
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

revoke all on function public.report_revenue(date, date) from public, anon;
grant execute on function public.report_revenue(date, date) to authenticated, service_role;
comment on function public.report_revenue(date, date) is
  'Phase 5 report (financial): revenue of delivered loads, total / per broker / per driver ("No driver assigned" for delivered loads without an active assignment), revenue per mile. Joins assignments like report_delivery_performance (I-3).';

comment on function public.report_driver_activity(date, date) is
  'Phase 5 report (operations): duty hours per status from effective events, delivered loads and miles per driver (credited to the active assignment''s driver, the same attribution as report_delivery_performance; unassigned delivered loads have no driver to credit and are reported by revenue / delivery performance). Local dates in company tz.';
