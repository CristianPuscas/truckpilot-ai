-- TruckPilot AI — 000500: duty_status_events (append-only), duty_event_corrections, hos_calculations
-- Contract: docs/ARCHITECTURE_PLAN.md §2.2, §3.2, §3.3
-- NOTE: no HOS computation happens in SQL. hos_calculations is written only by the
-- TypeScript engine (Phase 3) using the service role.

-- ===========================================================================
-- duty_status_events (raw, append-only)
-- ===========================================================================
create table public.duty_status_events (
  id                  uuid primary key default gen_random_uuid(),
  driver_id           uuid not null references public.drivers (id) on delete restrict,
  kind                public.duty_event_kind not null default 'status_change',
  status              public.duty_status,
  started_at          timestamptz not null,
  origin              public.duty_event_origin not null,
  supersedes_event_id uuid references public.duty_status_events (id) on delete restrict,
  correction_id       uuid, -- FK added below (circular with duty_event_corrections)
  special_category    public.special_driving_category not null default 'none',
  adverse_driving     boolean not null default false,
  location_text       text check (char_length(location_text) <= 200),
  latitude            numeric(9,6) check (latitude between -90 and 90),
  longitude           numeric(9,6) check (longitude between -180 and 180),
  odometer_miles      int check (odometer_miles >= 0),
  engine_hours        numeric(8,1) check (engine_hours >= 0),
  source_ref          text,
  notes               text check (char_length(notes) <= 500),
  created_by          uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at          timestamptz not null default now(),
  constraint duty_status_events_void_has_no_status check ((kind = 'void') = (status is null)),
  constraint duty_status_events_supersede_only_correction check (supersedes_event_id is null or origin = 'correction'),
  constraint duty_status_events_correction_link check ((origin = 'correction') = (correction_id is not null)),
  constraint duty_status_events_special_category check (
    special_category = 'none'
    or (special_category = 'personal_conveyance' and status = 'off_duty')
    or (special_category = 'yard_move' and status = 'on_duty_not_driving')),
  constraint duty_status_events_adverse_only_driving check (not adverse_driving or status = 'driving')
);
comment on table public.duty_status_events is 'Raw duty-status events. APPEND-ONLY: corrections insert a new row with supersedes_event_id; originals are never modified.';

create unique index duty_status_events_supersedes_uq on public.duty_status_events (supersedes_event_id) where supersedes_event_id is not null;
create unique index duty_status_events_source_ref_uq on public.duty_status_events (driver_id, source_ref) where source_ref is not null;
create index duty_status_events_driver_started_idx on public.duty_status_events (driver_id, started_at desc);
create index duty_status_events_started_idx on public.duty_status_events (started_at desc);

-- ===========================================================================
-- duty_event_corrections
-- ===========================================================================
create table public.duty_event_corrections (
  id                        uuid primary key default gen_random_uuid(),
  driver_id                 uuid not null references public.drivers (id) on delete restrict,
  kind                      public.correction_kind not null,
  target_event_id           uuid references public.duty_status_events (id) on delete restrict,
  original_snapshot         jsonb,
  proposed_status           public.duty_status,
  proposed_started_at       timestamptz,
  proposed_special_category public.special_driving_category,
  proposed_location_text    text check (char_length(proposed_location_text) <= 200),
  proposed_notes            text check (char_length(proposed_notes) <= 500),
  reason                    text not null check (char_length(reason) between 10 and 1000),
  requested_by              uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  requested_at              timestamptz not null default now(),
  status                    public.approval_status not null default 'pending',
  reviewed_by               uuid references public.profiles (id) on delete restrict,
  reviewed_at               timestamptz,
  review_note               text check (char_length(review_note) <= 1000),
  applied_event_id          uuid references public.duty_status_events (id) on delete restrict,
  constraint duty_event_corrections_target check ((kind = 'insert') = (target_event_id is null)),
  constraint duty_event_corrections_proposal check (
    kind = 'void' or (proposed_status is not null and proposed_started_at is not null)),
  constraint duty_event_corrections_reviewed check (
    (status in ('approved','rejected')) = (reviewed_by is not null and reviewed_at is not null)),
  constraint duty_event_corrections_applied check ((status = 'approved') = (applied_event_id is not null))
);
create unique index duty_event_corrections_pending_target_uq on public.duty_event_corrections (target_event_id) where status = 'pending';
create index duty_event_corrections_status_idx on public.duty_event_corrections (status, requested_at desc);
create index duty_event_corrections_driver_idx on public.duty_event_corrections (driver_id, requested_at desc);

alter table public.duty_status_events
  add constraint duty_status_events_correction_id_fkey
  foreign key (correction_id) references public.duty_event_corrections (id) on delete restrict;

-- ===========================================================================
-- Triggers: duty_status_events
-- ===========================================================================
create or replace function app.validate_duty_event()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.started_at > now() + interval '5 minutes' then
    raise exception 'Duty status events cannot start in the future (started_at %)', new.started_at
      using errcode = '23514';
  end if;
  if new.origin = 'correction'
     and coalesce(current_setting('app.applying_correction', true), '') <> 'on' then
    raise exception 'Correction events can only be created by the correction review process'
      using errcode = '42501';
  end if;
  if new.supersedes_event_id is not null and not exists (
       select 1 from public.duty_status_events t
        where t.id = new.supersedes_event_id and t.driver_id = new.driver_id) then
    raise exception 'Superseded event must belong to the same driver' using errcode = '23514';
  end if;
  return new;
end
$$;

create trigger validate_duty_event before insert on public.duty_status_events
  for each row execute function app.validate_duty_event();
create trigger no_update_delete before update or delete on public.duty_status_events
  for each row execute function app.prevent_mutation('created_by');
create trigger no_truncate before truncate on public.duty_status_events
  for each statement execute function app.prevent_mutation();

-- ===========================================================================
-- Triggers: duty_event_corrections
-- ===========================================================================
create or replace function app.prepare_duty_correction()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.duty_status_events;
begin
  if new.status <> 'pending' or new.reviewed_by is not null or new.reviewed_at is not null
     or new.applied_event_id is not null then
    raise exception 'New corrections must be pending and unreviewed' using errcode = '23514';
  end if;

  if new.target_event_id is not null then
    select * into v_target from public.duty_status_events e where e.id = new.target_event_id;
    if not found then
      raise exception 'Target event not found' using errcode = '23503';
    end if;
    if v_target.driver_id <> new.driver_id then
      raise exception 'Target event belongs to a different driver' using errcode = '23514';
    end if;
    if v_target.kind <> 'status_change' or exists (
         select 1 from public.duty_status_events s where s.supersedes_event_id = v_target.id) then
      raise exception 'Target event is not currently effective (already superseded or voided)'
        using errcode = '23514';
    end if;
    new.original_snapshot := to_jsonb(v_target);
  else
    new.original_snapshot := null;
  end if;

  new.requested_at := now();
  return new;
end
$$;

create trigger prepare_duty_correction before insert on public.duty_event_corrections
  for each row execute function app.prepare_duty_correction();

-- Corrections are reviewed/cancelled only via SECURITY DEFINER RPCs (Phase 3). Even then,
-- the request itself (what was asked, by whom, the snapshot) is immutable.
create or replace function app.guard_duty_correction_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (to_jsonb(new) - array['status','reviewed_by','reviewed_at','review_note','applied_event_id'])
     is distinct from
     (to_jsonb(old) - array['status','reviewed_by','reviewed_at','review_note','applied_event_id']) then
    raise exception 'Only the review fields of a correction can change' using errcode = '23514';
  end if;
  if old.status <> 'pending' and new.status is distinct from old.status then
    raise exception 'Correction already %', old.status using errcode = '23514';
  end if;
  return new;
end
$$;

create trigger guard_duty_correction_update before update on public.duty_event_corrections
  for each row execute function app.guard_duty_correction_update();

-- ===========================================================================
-- Views over events
-- ===========================================================================
create view public.v_duty_events_effective
with (security_invoker = true) as
select e.*
  from public.duty_status_events e
 where e.kind = 'status_change'
   and not exists (select 1 from public.duty_status_events s where s.supersedes_event_id = e.id);
comment on view public.v_duty_events_effective is 'Effective duty-status events (not superseded, not voids). The HOS engine and all reports read only this view.';

create view public.v_duty_events_history
with (security_invoker = true) as
select e.*,
       s.id        as superseded_by,
       (e.kind = 'status_change' and s.id is null) as is_effective
  from public.duty_status_events e
  left join public.duty_status_events s on s.supersedes_event_id = e.id;

-- ===========================================================================
-- hos_calculations (cached engine output; service role only writes)
-- ===========================================================================
create table public.hos_calculations (
  id                   uuid primary key default gen_random_uuid(),
  driver_id            uuid not null references public.drivers (id) on delete cascade,
  computed_at          timestamptz not null default now(),
  as_of                timestamptz not null,
  ruleset_version      text not null,
  input_hash           text not null,
  current_status       public.duty_status,
  current_status_since timestamptz,
  can_drive            boolean not null,
  limiting_factor      text check (limiting_factor in ('drive','shift','break','cycle')),
  alert_level          public.hos_alert_level not null,
  drive_remaining_min  int not null check (drive_remaining_min >= 0),
  shift_remaining_min  int not null check (shift_remaining_min >= 0),
  break_remaining_min  int not null check (break_remaining_min >= 0),
  cycle_remaining_min  int not null check (cycle_remaining_min >= 0),
  cycle_used_min       int not null check (cycle_used_min >= 0),
  shift_started_at     timestamptz,
  shift_ends_at        timestamptz,
  next_reset_at        timestamptz,
  restart_34_at        timestamptz,
  violation_count      int not null default 0,
  result               jsonb not null,
  constraint hos_calculations_snapshot_uq unique (driver_id, input_hash, as_of)
);
comment on table public.hos_calculations is 'Cached HOS engine output (Phase 3, TypeScript engine). Written only by the server with the service role. Empty in Phase 1.';
create index hos_calculations_driver_computed_idx on public.hos_calculations (driver_id, computed_at desc);

create view public.v_driver_hos_latest
with (security_invoker = true) as
select distinct on (h.driver_id) h.*
  from public.hos_calculations h
 order by h.driver_id, h.computed_at desc;

-- ===========================================================================
-- RLS (§3.2)
-- ===========================================================================
select app.lock_down_table('public.duty_status_events');
create policy duty_status_events_select on public.duty_status_events for select to authenticated
  using ((select app.is_staff()));
create policy duty_status_events_insert on public.duty_status_events for insert to authenticated
  with check (
    (select app.has_role('{admin,safety}'))
    and origin in ('manual','eld_import')
    and created_by = (select auth.uid())
  );
-- No UPDATE/DELETE policies; triggers block them for every role.

select app.lock_down_table('public.duty_event_corrections');
create policy duty_event_corrections_select on public.duty_event_corrections for select to authenticated
  using ((select app.is_staff()));
create policy duty_event_corrections_insert on public.duty_event_corrections for insert to authenticated
  with check (
    (select app.is_staff())
    and requested_by = (select auth.uid())
    and status = 'pending'
    and reviewed_by is null
  );
-- No UPDATE/DELETE policies: review/cancel only via SECURITY DEFINER RPCs (Phase 3).

select app.lock_down_table('public.hos_calculations');
create policy hos_calculations_select on public.hos_calculations for select to authenticated
  using ((select app.is_staff()));
-- Writes: service role only (bypasses RLS).

select app.lock_down_view('public.v_duty_events_effective');
select app.lock_down_view('public.v_duty_events_history');
select app.lock_down_view('public.v_driver_hos_latest');
