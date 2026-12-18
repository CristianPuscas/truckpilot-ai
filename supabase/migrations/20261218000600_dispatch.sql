-- TruckPilot AI — 000600: loads, load_assignments, load_status_history
-- Contract: docs/ARCHITECTURE_PLAN.md §2.2 (loads ...), §3.2
-- Transition table mirrors src/domain/loads/status.ts (single source of truth in TS).

create sequence public.load_number_seq as bigint start with 1001;

-- ===========================================================================
-- loads
-- ===========================================================================
create table public.loads (
  id                   uuid primary key default gen_random_uuid(),
  load_number          text not null unique
                         default ('TP-' || lpad(nextval('public.load_number_seq')::text, 6, '0')),
  status               public.load_status not null default 'available',
  broker_name          text not null check (char_length(broker_name) between 1 and 160),
  broker_mc            text,
  broker_reference     text,
  pickup_facility      text,
  pickup_address       text not null,
  pickup_city          text not null,
  pickup_state         char(2) not null check (pickup_state ~ '^[A-Z]{2}$'),
  pickup_postal_code   text,
  pickup_at            timestamptz not null,
  delivery_facility    text,
  delivery_address     text not null,
  delivery_city        text not null,
  delivery_state       char(2) not null check (delivery_state ~ '^[A-Z]{2}$'),
  delivery_postal_code text,
  delivery_at          timestamptz not null,
  actual_pickup_at     timestamptz,
  actual_delivery_at   timestamptz,
  rate_cents           bigint not null check (rate_cents >= 0),
  miles                numeric(8,1) check (miles > 0),
  deadhead_miles       numeric(8,1) check (deadhead_miles >= 0),
  commodity            text,
  weight_lbs           int check (weight_lbs between 0 and 200000),
  equipment_type       public.trailer_type,
  special_instructions text check (char_length(special_instructions) <= 2000),
  cancelled_reason     text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  created_by           uuid references public.profiles (id) on delete set null,
  updated_by           uuid references public.profiles (id) on delete set null,
  constraint loads_delivery_after_pickup check (delivery_at > pickup_at),
  constraint loads_cancelled_reason check (status <> 'cancelled' or cancelled_reason is not null)
);
alter sequence public.load_number_seq owned by public.loads.load_number;

create index loads_status_idx on public.loads (status);
create index loads_pickup_at_idx on public.loads (pickup_at);
create index loads_delivery_at_idx on public.loads (delivery_at);
create index loads_status_delivery_at_idx on public.loads (status, delivery_at);
create index loads_actual_delivery_at_idx on public.loads (actual_delivery_at);
create index loads_created_at_idx on public.loads (created_at);
create index loads_load_number_trgm_idx on public.loads using gin (load_number extensions.gin_trgm_ops);
create index loads_broker_name_trgm_idx on public.loads using gin (broker_name extensions.gin_trgm_ops);

-- ===========================================================================
-- load_assignments
-- ===========================================================================
create table public.load_assignments (
  id            uuid primary key default gen_random_uuid(),
  load_id       uuid not null references public.loads (id) on delete restrict,
  driver_id     uuid not null references public.drivers (id) on delete restrict,
  co_driver_id  uuid references public.drivers (id) on delete restrict,
  truck_id      uuid references public.trucks (id) on delete restrict,
  trailer_id    uuid references public.trailers (id) on delete restrict,
  assigned_at   timestamptz not null default now(),
  assigned_by   uuid default auth.uid() references public.profiles (id) on delete set null,
  unassigned_at timestamptz,
  unassigned_by uuid references public.profiles (id) on delete set null,
  note          text,
  constraint load_assignments_co_driver_differs check (co_driver_id <> driver_id),
  constraint load_assignments_period check (unassigned_at is null or unassigned_at > assigned_at)
);
create unique index load_assignments_active_load_uq on public.load_assignments (load_id) where unassigned_at is null;
create index load_assignments_active_driver_idx on public.load_assignments (driver_id) where unassigned_at is null;
create index load_assignments_active_co_driver_idx on public.load_assignments (co_driver_id) where unassigned_at is null and co_driver_id is not null;
create index load_assignments_active_truck_idx on public.load_assignments (truck_id) where unassigned_at is null;

create or replace function app.guard_load_assignment()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (to_jsonb(new) - array['unassigned_at','unassigned_by','note'])
     is distinct from (to_jsonb(old) - array['unassigned_at','unassigned_by','note']) then
    raise exception 'Only unassigned_at, unassigned_by and note can change on a load assignment'
      using errcode = '23514';
  end if;
  if old.unassigned_at is not null and new.unassigned_at is distinct from old.unassigned_at then
    raise exception 'A closed load assignment cannot be reopened' using errcode = '23514';
  end if;
  if new.unassigned_at is not null and old.unassigned_at is null and new.unassigned_by is null then
    new.unassigned_by := auth.uid();
  end if;
  return new;
end
$$;

create trigger guard_load_assignment before update on public.load_assignments
  for each row execute function app.guard_load_assignment();

-- ===========================================================================
-- load_status_history (append-only; written only by trigger)
-- ===========================================================================
create table public.load_status_history (
  id          bigint generated always as identity primary key,
  load_id     uuid not null references public.loads (id) on delete cascade,
  from_status public.load_status,
  to_status   public.load_status not null,
  changed_at  timestamptz not null default now(),
  changed_by  uuid references public.profiles (id) on delete set null,
  note        text
);
create index load_status_history_load_idx on public.load_status_history (load_id, changed_at);
create index load_status_history_changed_at_idx on public.load_status_history (changed_at desc);

create trigger no_update_delete before update or delete on public.load_status_history
  for each row execute function app.prevent_mutation('changed_by');
create trigger no_truncate before truncate on public.load_status_history
  for each statement execute function app.prevent_mutation();

-- ===========================================================================
-- Status transitions (mirror of src/domain/loads/status.ts)
-- ===========================================================================
create or replace function app.load_status_transition_allowed(p_from public.load_status, p_to public.load_status)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case p_from
    when 'available'  then p_to in ('assigned','cancelled')
    when 'assigned'   then p_to in ('dispatched','available','cancelled')
    when 'dispatched' then p_to in ('picked_up','assigned','cancelled')
    when 'picked_up'  then p_to in ('in_transit','delivered')
    when 'in_transit' then p_to in ('delivered')
    when 'delivered'  then false
    when 'cancelled'  then p_to in ('available')
    else false
  end
$$;

create or replace function app.enforce_load_status_transition()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.status is not distinct from old.status then
      return new;
    end if;
    if not app.load_status_transition_allowed(old.status, new.status) then
      raise exception 'Invalid load status transition: % → %', old.status, new.status;
    end if;
    if old.status = 'cancelled' and new.status = 'available'
       and auth.uid() is not null and not app.has_role('{admin}') then
      raise exception 'Only an admin can reopen a cancelled load' using errcode = '42501';
    end if;
  end if;

  if new.status in ('assigned','dispatched','picked_up','in_transit','delivered')
     and (tg_op = 'INSERT' or not exists (
          select 1 from public.load_assignments a
           where a.load_id = new.id and a.unassigned_at is null)) then
    raise exception 'Load status % requires an active driver assignment', new.status;
  end if;

  if new.status = 'picked_up' and new.actual_pickup_at is null then
    new.actual_pickup_at := now();
  end if;
  if new.status = 'delivered' then
    new.actual_pickup_at   := coalesce(new.actual_pickup_at, now());
    new.actual_delivery_at := coalesce(new.actual_delivery_at, now());
  end if;
  return new;
end
$$;

create trigger enforce_load_status_transition
  before insert or update of status on public.loads
  for each row execute function app.enforce_load_status_transition();

create or replace function app.log_load_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.load_status_history (load_id, from_status, to_status, changed_by)
    values (new.id, case when tg_op = 'UPDATE' then old.status end, new.status, auth.uid());
  end if;
  return null;
end
$$;

create trigger log_load_status
  after insert or update of status on public.loads
  for each row execute function app.log_load_status();

create trigger set_updated_at before update on public.loads
  for each row execute function app.set_updated_at();
create trigger set_actor before insert or update on public.loads
  for each row execute function app.set_actor();

-- ===========================================================================
-- v_loads_current
-- ===========================================================================
create view public.v_loads_current
with (security_invoker = true) as
select l.*,
       a.id            as assignment_id,
       a.driver_id,
       d.full_name     as driver_name,
       d.driver_code,
       a.co_driver_id,
       cd.full_name    as co_driver_name,
       a.truck_id,
       t.unit_number   as truck_unit,
       a.trailer_id,
       tr.unit_number  as trailer_unit,
       a.assigned_at,
       round(l.rate_cents / 100.0 / nullif(l.miles, 0), 2) as rate_per_mile
  from public.loads l
  left join public.load_assignments a on a.load_id = l.id and a.unassigned_at is null
  left join public.drivers  d  on d.id  = a.driver_id
  left join public.drivers  cd on cd.id = a.co_driver_id
  left join public.trucks   t  on t.id  = a.truck_id
  left join public.trailers tr on tr.id = a.trailer_id;

-- ===========================================================================
-- RLS (§3.2)
-- ===========================================================================
select app.lock_down_table('public.loads');
create policy loads_select on public.loads for select to authenticated
  using ((select app.is_staff()));
create policy loads_insert on public.loads for insert to authenticated
  with check ((select app.has_role('{admin,dispatcher}')));
create policy loads_update on public.loads for update to authenticated
  using ((select app.has_role('{admin,dispatcher}')))
  with check ((select app.has_role('{admin,dispatcher}')));
create policy loads_delete on public.loads for delete to authenticated
  using ((select app.has_role('{admin}')) and status in ('available','cancelled'));

select app.lock_down_table('public.load_assignments');
create policy load_assignments_select on public.load_assignments for select to authenticated
  using ((select app.is_staff()));
create policy load_assignments_insert on public.load_assignments for insert to authenticated
  with check ((select app.has_role('{admin,dispatcher}')));
create policy load_assignments_update on public.load_assignments for update to authenticated
  using ((select app.has_role('{admin,dispatcher}')))
  with check ((select app.has_role('{admin,dispatcher}')));

select app.lock_down_table('public.load_status_history');
create policy load_status_history_select on public.load_status_history for select to authenticated
  using ((select app.is_staff()));

revoke all on sequence public.load_number_seq from anon;
select app.lock_down_view('public.v_loads_current');
