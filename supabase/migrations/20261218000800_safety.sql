-- TruckPilot AI — 000800: violations, safety_reviews, safety_review_notes
-- Contract: docs/ARCHITECTURE_PLAN.md §2.2, §3.2

-- ===========================================================================
-- violations
-- ===========================================================================
create table public.violations (
  id                  uuid primary key default gen_random_uuid(),
  driver_id           uuid not null references public.drivers (id) on delete restrict,
  rule                public.violation_rule not null,
  severity            public.violation_severity not null,
  status              public.violation_status not null default 'open',
  source              public.violation_source not null,
  occurred_at         timestamptz not null,
  ended_at            timestamptz,
  over_by_min         int check (over_by_min >= 0),
  hos_ruleset_version text,
  hos_calculation_id  uuid references public.hos_calculations (id) on delete set null,
  related_event_ids   uuid[],
  description         text not null check (char_length(description) between 1 and 2000),
  details             jsonb not null default '{}',
  assigned_to         uuid references public.profiles (id) on delete set null,
  resolution_note     text,
  resolved_by         uuid references public.profiles (id) on delete set null,
  resolved_at         timestamptz,
  detected_at         timestamptz not null default now(),
  created_by          uuid references public.profiles (id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint violations_engine_ruleset check (source <> 'hos_engine' or hos_ruleset_version is not null),
  constraint violations_resolution_note check (status not in ('dismissed','resolved') or resolution_note is not null),
  constraint violations_period check (ended_at is null or ended_at >= occurred_at)
);
create unique index violations_engine_uq on public.violations (driver_id, rule, occurred_at) where source = 'hos_engine';
create index violations_status_idx on public.violations (status, occurred_at desc);
create index violations_driver_idx on public.violations (driver_id, occurred_at desc);
create index violations_detected_at_idx on public.violations (detected_at desc);

create or replace function app.set_violation_resolution()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.source is distinct from old.source then
    raise exception 'violations.source is immutable' using errcode = '23514';
  end if;
  if new.status in ('dismissed','resolved')
     and (tg_op = 'INSERT' or old.status not in ('dismissed','resolved')) then
    new.resolved_by := coalesce(auth.uid(), new.resolved_by);
    new.resolved_at := coalesce(new.resolved_at, now());
  elsif new.status not in ('dismissed','resolved') then
    new.resolved_by := null;
    new.resolved_at := null;
  end if;
  return new;
end
$$;

create trigger set_violation_resolution before insert or update on public.violations
  for each row execute function app.set_violation_resolution();
create trigger set_updated_at before update on public.violations
  for each row execute function app.set_updated_at();
create trigger set_actor before insert or update on public.violations
  for each row execute function app.set_actor();

-- ===========================================================================
-- safety_reviews
-- ===========================================================================
create table public.safety_reviews (
  id            uuid primary key default gen_random_uuid(),
  review_type   public.safety_review_type not null,
  status        public.safety_review_status not null default 'open',
  title         text not null check (char_length(title) between 1 and 200),
  summary       text check (char_length(summary) <= 5000),
  driver_id     uuid references public.drivers (id) on delete restrict,
  violation_id  uuid references public.violations (id) on delete restrict,
  document_id   uuid references public.documents (id) on delete restrict,
  correction_id uuid references public.duty_event_corrections (id) on delete restrict,
  period_start  date,
  period_end    date,
  assigned_to   uuid references public.profiles (id) on delete set null,
  opened_by     uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  opened_at     timestamptz not null default now(),
  outcome       public.safety_review_outcome,
  closed_by     uuid references public.profiles (id) on delete set null,
  closed_at     timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint safety_reviews_period check (period_end is null or period_start is null or period_end >= period_start),
  constraint safety_reviews_closed check ((status = 'closed') = (closed_at is not null and outcome is not null))
);
create index safety_reviews_status_idx on public.safety_reviews (status, opened_at desc);
create index safety_reviews_driver_idx on public.safety_reviews (driver_id);
create index safety_reviews_assigned_open_idx on public.safety_reviews (assigned_to) where status <> 'closed';

create or replace function app.set_safety_review_closure()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'closed' and (tg_op = 'INSERT' or old.status <> 'closed') then
    new.closed_at := coalesce(new.closed_at, now());
    new.closed_by := coalesce(auth.uid(), new.closed_by);
  elsif new.status <> 'closed' then
    new.closed_at := null;
    new.closed_by := null;
  end if;
  if tg_op = 'UPDATE' then
    new.opened_by := old.opened_by;
    new.opened_at := old.opened_at;
  end if;
  return new;
end
$$;

create trigger set_safety_review_closure before insert or update on public.safety_reviews
  for each row execute function app.set_safety_review_closure();
create trigger set_updated_at before update on public.safety_reviews
  for each row execute function app.set_updated_at();

-- ===========================================================================
-- safety_review_notes (append-only investigation notes)
-- ===========================================================================
create table public.safety_review_notes (
  id         bigint generated always as identity primary key,
  review_id  uuid not null references public.safety_reviews (id) on delete restrict,
  author_id  uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  body       text not null check (char_length(body) between 1 and 5000),
  created_at timestamptz not null default now()
);
create index safety_review_notes_review_idx on public.safety_review_notes (review_id, created_at);

create trigger no_update_delete before update or delete on public.safety_review_notes
  for each row execute function app.prevent_mutation();
create trigger no_truncate before truncate on public.safety_review_notes
  for each statement execute function app.prevent_mutation();

-- ===========================================================================
-- RLS (§3.2)
-- ===========================================================================
select app.lock_down_table('public.violations');
create policy violations_select on public.violations for select to authenticated
  using ((select app.is_staff()));
create policy violations_insert on public.violations for insert to authenticated
  with check ((select app.has_role('{admin,safety}')) and source <> 'hos_engine');
create policy violations_update on public.violations for update to authenticated
  using ((select app.has_role('{admin,safety}')))
  with check ((select app.has_role('{admin,safety}')));

select app.lock_down_table('public.safety_reviews');
create policy safety_reviews_select on public.safety_reviews for select to authenticated
  using ((select app.has_role('{admin,safety}')));
create policy safety_reviews_insert on public.safety_reviews for insert to authenticated
  with check ((select app.has_role('{admin,safety}')) and opened_by = (select auth.uid()));
create policy safety_reviews_update on public.safety_reviews for update to authenticated
  using ((select app.has_role('{admin,safety}')))
  with check ((select app.has_role('{admin,safety}')));

select app.lock_down_table('public.safety_review_notes');
create policy safety_review_notes_select on public.safety_review_notes for select to authenticated
  using ((select app.has_role('{admin,safety}')));
create policy safety_review_notes_insert on public.safety_review_notes for insert to authenticated
  with check ((select app.has_role('{admin,safety}')) and author_id = (select auth.uid()));
