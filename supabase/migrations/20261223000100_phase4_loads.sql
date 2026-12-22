-- TruckPilot AI — Phase 4 (loads): stop timezones, load notes, dispatch RPCs,
-- status-history notes, the loads list view.
-- Contract: docs/ARCHITECTURE_PLAN.md §2.2 (loads, load_assignments,
-- load_status_history), §3.2, §6.6, §7 PHASE 4.
--
--   * loads.pickup_timezone / delivery_timezone: IANA zone of each stop, so
--     scheduled windows are entered and shown in local stop time (stored UTC).
--   * public.load_notes: append-only dispatcher notes on a load.
--   * app.log_load_status: also records an optional note (transaction-local
--     setting app.load_status_note, set only by the RPCs below).
--   * public.assign_load / unassign_load / change_load_status: transactional,
--     SECURITY INVOKER (RLS + transition trigger still apply) with user-safe
--     P0001 messages; the DB trigger remains the final word.
--   * public.v_loads_list: loads + current assignment + driver's dispatcher.

-- ===========================================================================
-- Stop timezones
-- ===========================================================================
alter table public.loads
  add column pickup_timezone   text not null default app.company_timezone(),
  add column delivery_timezone text not null default app.company_timezone();
comment on column public.loads.pickup_timezone is 'IANA timezone of the pickup stop (scheduled time entered/shown in it). Defaults to the home terminal.';
comment on column public.loads.delivery_timezone is 'IANA timezone of the delivery stop. Defaults to the home terminal.';

create trigger validate_pickup_timezone before insert or update of pickup_timezone on public.loads
  for each row execute function app.validate_timezone_column('pickup_timezone');
create trigger validate_delivery_timezone before insert or update of delivery_timezone on public.loads
  for each row execute function app.validate_timezone_column('delivery_timezone');

-- Search by city (list page).
create index if not exists loads_pickup_city_trgm_idx on public.loads using gin (pickup_city extensions.gin_trgm_ops);
create index if not exists loads_delivery_city_trgm_idx on public.loads using gin (delivery_city extensions.gin_trgm_ops);
create index if not exists loads_broker_reference_trgm_idx on public.loads using gin (broker_reference extensions.gin_trgm_ops);
create index if not exists load_assignments_load_assigned_idx on public.load_assignments (load_id, assigned_at desc);
create index if not exists load_assignments_driver_assigned_idx on public.load_assignments (driver_id, assigned_at desc);

-- Cancelling needs a real reason (not only whitespace).
alter table public.loads
  add constraint loads_cancelled_reason_not_blank
  check (cancelled_reason is null or char_length(btrim(cancelled_reason)) between 3 and 500);

-- ===========================================================================
-- load_notes (append-only)
-- ===========================================================================
create table public.load_notes (
  id         bigint generated always as identity primary key,
  load_id    uuid not null references public.loads (id) on delete restrict,
  author_id  uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  body       text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index load_notes_load_idx on public.load_notes (load_id, created_at desc);

create trigger no_update_delete before update or delete on public.load_notes
  for each row execute function app.prevent_mutation();
create trigger no_truncate before truncate on public.load_notes
  for each statement execute function app.prevent_mutation();
create trigger audit_row_change after insert or update or delete on public.load_notes
  for each row execute function app.audit_row_change();

select app.lock_down_table('public.load_notes');
create policy load_notes_select on public.load_notes for select to authenticated
  using ((select app.is_staff()));
create policy load_notes_insert on public.load_notes for insert to authenticated
  with check ((select app.has_role('{admin,dispatcher}')) and author_id = (select auth.uid()));
grant select, insert on public.load_notes to authenticated;

-- ===========================================================================
-- Status history: optional note from the dispatch RPCs
-- ===========================================================================
create or replace function app.log_load_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.load_status_history (load_id, from_status, to_status, changed_by, note)
    values (new.id, case when tg_op = 'UPDATE' then old.status end, new.status, auth.uid(),
            left(nullif(btrim(coalesce(current_setting('app.load_status_note', true), '')), ''), 500));
  end if;
  return null;
end
$$;

-- Lower-case label for messages: 'picked_up' → 'picked up'
-- (app.load_status_label from 001000 stays the Title-case label used by the activity feed).
create or replace function app.load_status_text(p public.load_status)
returns text
language sql
immutable
set search_path = ''
as $$ select replace(p::text, '_', ' ') $$;

-- Updates one load's status with a history note, inside the caller's transaction.
create or replace function app.set_load_status(p_load_id uuid, p_status public.load_status, p_note text)
returns void
language plpgsql
set search_path = ''
as $$
begin
  perform set_config('app.load_status_note', coalesce(p_note, ''), true);
  update public.loads set status = p_status where id = p_load_id;
  perform set_config('app.load_status_note', '', true);
end
$$;
revoke execute on function app.set_load_status(uuid, public.load_status, text) from public, anon;
grant execute on function app.set_load_status(uuid, public.load_status, text) to authenticated, service_role;

-- ===========================================================================
-- change_load_status: one validated transition (incl. cancel with reason and
-- admin reopen). Cancelling closes the active assignment.
-- ===========================================================================
create or replace function public.change_load_status(
  p_load_id uuid,
  p_status  public.load_status,
  p_note    text default null
)
returns public.load_status
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_load  public.loads;
  v_note  text := nullif(btrim(coalesce(p_note, '')), '');
  v_has   boolean;
begin
  if not app.has_role('{admin,dispatcher}') then
    raise exception 'Only admins and dispatchers can change load status' using errcode = '42501';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'The note must be at most 500 characters' using errcode = '22023';
  end if;

  select * into v_load from public.loads where id = p_load_id for update;
  if not found then
    raise exception 'Load not found' using errcode = 'P0001';
  end if;
  if v_load.status = p_status then
    raise exception 'The load is already %', app.load_status_text(p_status) using errcode = 'P0001';
  end if;
  select exists (select 1 from public.load_assignments a where a.load_id = p_load_id and a.unassigned_at is null)
    into v_has;
  if p_status in ('assigned','dispatched','picked_up','in_transit','delivered') and not v_has then
    raise exception 'Assign a driver before marking the load %', app.load_status_text(p_status) using errcode = 'P0001';
  end if;
  if not app.load_status_transition_allowed(v_load.status, p_status) then
    raise exception 'Can''t move a load from % to %', app.load_status_text(v_load.status), app.load_status_text(p_status)
      using errcode = 'P0001';
  end if;
  if v_load.status = 'cancelled' and p_status = 'available' and not app.has_role('{admin}') then
    raise exception 'Only an admin can reopen a cancelled load' using errcode = '42501';
  end if;

  if p_status = 'cancelled' then
    if v_note is null or char_length(v_note) < 3 then
      raise exception 'A cancellation reason is required' using errcode = '22023';
    end if;
    perform set_config('app.load_status_note', v_note, true);
    update public.loads set status = 'cancelled', cancelled_reason = v_note where id = p_load_id;
    perform set_config('app.load_status_note', '', true);
    update public.load_assignments
       set unassigned_at = greatest(clock_timestamp(), assigned_at + interval '1 millisecond'),
           unassigned_by = auth.uid()
     where load_id = p_load_id and unassigned_at is null;
  elsif v_load.status = 'cancelled' and p_status = 'available' then
    perform set_config('app.load_status_note', coalesce(v_note, 'Reopened'), true);
    update public.loads set status = 'available', cancelled_reason = null where id = p_load_id;
    perform set_config('app.load_status_note', '', true);
  elsif p_status = 'available' then
    -- assigned → available is an unassign: use unassign_load (closes the assignment).
    raise exception 'Use unassign to return the load to available' using errcode = 'P0001';
  else
    perform app.set_load_status(p_load_id, p_status, v_note);
  end if;
  return p_status;
end
$$;
revoke execute on function public.change_load_status(uuid, public.load_status, text) from public, anon;
grant execute on function public.change_load_status(uuid, public.load_status, text) to authenticated, service_role;

-- ===========================================================================
-- assign_load: (re)assign driver, co-driver, truck, trailer. Closes the
-- previous assignment. available → assigned; a dispatched load steps back to
-- assigned for the new driver; picked up / in transit keep their status (relay).
-- Same driver/co-driver/truck/trailer as now → no-op (returns the current id).
-- ===========================================================================
create or replace function public.assign_load(
  p_load_id      uuid,
  p_driver_id    uuid,
  p_truck_id     uuid default null,
  p_trailer_id   uuid default null,
  p_co_driver_id uuid default null,
  p_note         text default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_load   public.loads;
  v_driver public.drivers;
  v_co     public.drivers;
  v_cur    public.load_assignments;
  v_unit   text;
  v_status public.equipment_status;
  v_note   text := nullif(btrim(coalesce(p_note, '')), '');
  v_now    timestamptz := clock_timestamp();
  v_id     uuid;
begin
  if not app.has_role('{admin,dispatcher}') then
    raise exception 'Only admins and dispatchers can assign loads' using errcode = '42501';
  end if;
  if p_driver_id is null then
    raise exception 'Choose a driver' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'The note must be at most 500 characters' using errcode = '22023';
  end if;

  select * into v_load from public.loads where id = p_load_id for update;
  if not found then
    raise exception 'Load not found' using errcode = 'P0001';
  end if;
  if v_load.status = 'delivered' then
    raise exception 'A delivered load can''t be reassigned' using errcode = 'P0001';
  end if;
  if v_load.status = 'cancelled' then
    raise exception 'A cancelled load must be reopened before it can be assigned' using errcode = 'P0001';
  end if;

  select * into v_driver from public.drivers where id = p_driver_id;
  if not found then
    raise exception 'Driver not found' using errcode = 'P0001';
  end if;
  if v_driver.employment_status <> 'active' then
    raise exception '% is % and can''t be assigned to a load', v_driver.full_name,
      replace(v_driver.employment_status::text, '_', ' ') using errcode = 'P0001';
  end if;

  if p_co_driver_id is not null then
    if p_co_driver_id = p_driver_id then
      raise exception 'The co-driver must be a different driver' using errcode = 'P0001';
    end if;
    select * into v_co from public.drivers where id = p_co_driver_id;
    if not found then
      raise exception 'Co-driver not found' using errcode = 'P0001';
    end if;
    if v_co.employment_status <> 'active' then
      raise exception 'Co-driver % is % and can''t be assigned', v_co.full_name,
        replace(v_co.employment_status::text, '_', ' ') using errcode = 'P0001';
    end if;
  end if;

  if p_truck_id is not null then
    select unit_number, status into v_unit, v_status from public.trucks where id = p_truck_id;
    if not found then
      raise exception 'Truck not found' using errcode = 'P0001';
    end if;
    if v_status in ('out_of_service','retired') then
      raise exception 'Truck % is % and can''t be dispatched', v_unit, replace(v_status::text, '_', ' ')
        using errcode = 'P0001';
    end if;
  end if;
  if p_trailer_id is not null then
    select unit_number, status into v_unit, v_status from public.trailers where id = p_trailer_id;
    if not found then
      raise exception 'Trailer not found' using errcode = 'P0001';
    end if;
    if v_status in ('out_of_service','retired') then
      raise exception 'Trailer % is % and can''t be dispatched', v_unit, replace(v_status::text, '_', ' ')
        using errcode = 'P0001';
    end if;
  end if;

  select * into v_cur from public.load_assignments
   where load_id = p_load_id and unassigned_at is null
   for update;
  if found
     and v_cur.driver_id = p_driver_id
     and v_cur.co_driver_id is not distinct from p_co_driver_id
     and v_cur.truck_id is not distinct from p_truck_id
     and v_cur.trailer_id is not distinct from p_trailer_id then
    return v_cur.id;
  end if;

  if v_cur.id is not null then
    update public.load_assignments
       set unassigned_at = greatest(v_now, v_cur.assigned_at + interval '1 millisecond'),
           unassigned_by = auth.uid()
     where id = v_cur.id;
    v_now := greatest(v_now, v_cur.assigned_at + interval '2 milliseconds');
  end if;

  insert into public.load_assignments (load_id, driver_id, co_driver_id, truck_id, trailer_id, assigned_at, note)
  values (p_load_id, p_driver_id, p_co_driver_id, p_truck_id, p_trailer_id, v_now, v_note)
  returning id into v_id;

  if v_load.status = 'available' then
    perform app.set_load_status(p_load_id, 'assigned', coalesce(v_note, 'Assigned to ' || v_driver.full_name));
  elsif v_load.status = 'dispatched' and v_cur.driver_id is distinct from p_driver_id then
    perform app.set_load_status(p_load_id, 'assigned',
      'Reassigned to ' || v_driver.full_name || coalesce(' — ' || v_note, '') || '; dispatch again');
  end if;
  return v_id;
end
$$;
revoke execute on function public.assign_load(uuid, uuid, uuid, uuid, uuid, text) from public, anon;
grant execute on function public.assign_load(uuid, uuid, uuid, uuid, uuid, text) to authenticated, service_role;

-- ===========================================================================
-- unassign_load: assigned/dispatched → available, closing the assignment.
-- ===========================================================================
create or replace function public.unassign_load(p_load_id uuid, p_note text default null)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_load public.loads;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if not app.has_role('{admin,dispatcher}') then
    raise exception 'Only admins and dispatchers can unassign loads' using errcode = '42501';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'The note must be at most 500 characters' using errcode = '22023';
  end if;
  select * into v_load from public.loads where id = p_load_id for update;
  if not found then
    raise exception 'Load not found' using errcode = 'P0001';
  end if;
  if v_load.status not in ('assigned','dispatched') then
    raise exception 'Only assigned or dispatched loads can be unassigned (this load is %)',
      app.load_status_text(v_load.status) using errcode = 'P0001';
  end if;

  if v_load.status = 'dispatched' then
    perform app.set_load_status(p_load_id, 'assigned', coalesce(v_note, 'Dispatch withdrawn'));
  end if;
  perform app.set_load_status(p_load_id, 'available', coalesce(v_note, 'Driver unassigned'));
  update public.load_assignments
     set unassigned_at = greatest(clock_timestamp(), assigned_at + interval '1 millisecond'),
         unassigned_by = auth.uid()
   where load_id = p_load_id and unassigned_at is null;
end
$$;
revoke execute on function public.unassign_load(uuid, text) from public, anon;
grant execute on function public.unassign_load(uuid, text) to authenticated, service_role;

-- ===========================================================================
-- v_loads_list: one row per load for the Loads table and detail header.
-- ===========================================================================
create view public.v_loads_list
with (security_invoker = true) as
select l.id,
       l.load_number,
       l.status,
       l.broker_name,
       l.broker_mc,
       l.broker_reference,
       l.pickup_facility,
       l.pickup_address,
       l.pickup_city,
       l.pickup_state,
       l.pickup_postal_code,
       l.pickup_at,
       l.pickup_timezone,
       l.delivery_facility,
       l.delivery_address,
       l.delivery_city,
       l.delivery_state,
       l.delivery_postal_code,
       l.delivery_at,
       l.delivery_timezone,
       l.actual_pickup_at,
       l.actual_delivery_at,
       l.rate_cents,
       l.miles,
       l.deadhead_miles,
       l.commodity,
       l.weight_lbs,
       l.equipment_type,
       l.special_instructions,
       l.cancelled_reason,
       l.created_at,
       l.updated_at,
       l.created_by,
       a.id               as assignment_id,
       a.driver_id,
       d.full_name        as driver_name,
       d.driver_code,
       d.dispatcher_id    as driver_dispatcher_id,
       a.co_driver_id,
       cd.full_name       as co_driver_name,
       a.truck_id,
       t.unit_number      as truck_unit,
       a.trailer_id,
       tr.unit_number     as trailer_unit,
       a.assigned_at,
       round(l.rate_cents / 100.0 / nullif(l.miles, 0), 2) as rate_per_mile,
       (l.status in ('picked_up','in_transit') and l.delivery_at < now()) as is_overdue
  from public.loads l
  left join public.load_assignments a on a.load_id = l.id and a.unassigned_at is null
  left join public.drivers  d  on d.id  = a.driver_id
  left join public.drivers  cd on cd.id = a.co_driver_id
  left join public.trucks   t  on t.id  = a.truck_id
  left join public.trailers tr on tr.id = a.trailer_id;
comment on view public.v_loads_list is
  'Phase 4 Loads table: load + current assignment (driver, co-driver, truck, trailer, driver''s dispatcher) + rate per mile. security_invoker.';
select app.lock_down_view('public.v_loads_list');
