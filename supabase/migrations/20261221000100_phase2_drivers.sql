-- TruckPilot AI — Phase 2: drivers module support
-- Contract: docs/ARCHITECTURE_PLAN.md §2.2 (drivers, driver_assignments), §3.2, §7 PHASE 2
--
--   * trigram search indexes for driver code / CDL number (full_name already has one)
--   * history indexes on driver_assignments (co-driver / truck / trailer timelines)
--   * drivers: a terminated driver must carry a termination_date; new home_state column
--   * app.end_assignments_on_driver_exit(): deactivating a driver (inactive/terminated)
--     ends every active assignment it takes part in
--   * public.assign_driver_equipment(...): transactional reassignment RPC (invoker)
--   * public.end_driver_assignment(...): closes one active assignment (invoker)
--   * public.v_drivers_list: one row per driver for the Drivers table (invoker)

-- ===========================================================================
-- Search / history indexes
-- ===========================================================================
create index if not exists drivers_driver_code_trgm_idx
  on public.drivers using gin (driver_code extensions.gin_trgm_ops);
create index if not exists drivers_cdl_number_trgm_idx
  on public.drivers using gin (cdl_number extensions.gin_trgm_ops);

create index if not exists driver_assignments_co_driver_from_idx
  on public.driver_assignments (co_driver_id, effective_from desc) where co_driver_id is not null;
create index if not exists driver_assignments_truck_from_idx
  on public.driver_assignments (truck_id, effective_from desc) where truck_id is not null;
create index if not exists driver_assignments_trailer_from_idx
  on public.driver_assignments (trailer_id, effective_from desc) where trailer_id is not null;

-- ===========================================================================
-- drivers: termination bookkeeping
-- ===========================================================================
alter table public.drivers
  add constraint drivers_terminated_has_date
  check (employment_status <> 'terminated' or termination_date is not null);

-- Driver's home state (where they live / are based). Distinct from cdl_state (issuing state).
alter table public.drivers
  add column home_state char(2) check (home_state ~ '^[A-Z]{2}$');
comment on column public.drivers.home_state is 'Driver home state/province (2-letter). cdl_state is the CDL issuing jurisdiction.';

-- ===========================================================================
-- Deactivation ends active assignments.
--   Fires when employment_status moves to inactive/terminated.
--   * rows where the driver is PRIMARY are closed;
--   * rows where the driver is CO-DRIVER are closed and, if the row still has a
--     truck or trailer, re-opened for the primary driver without the co-driver
--     (the primary keeps the equipment).
--   SECURITY DEFINER: Safety may deactivate drivers but has no write access to
--   driver_assignments. auth.uid() still reaches the audit/actor triggers.
-- ===========================================================================
create or replace function app.end_assignments_on_driver_exit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  r     public.driver_assignments;
begin
  for r in
    select a.* from public.driver_assignments a
     where a.effective_to is null
       and (a.driver_id = new.id or a.co_driver_id = new.id)
     for update
  loop
    update public.driver_assignments
       set effective_to = greatest(v_now, r.effective_from + interval '1 millisecond')
     where id = r.id;

    if r.co_driver_id = new.id and (r.truck_id is not null or r.trailer_id is not null) then
      insert into public.driver_assignments (driver_id, truck_id, trailer_id, effective_from, notes)
      values (r.driver_id, r.truck_id, r.trailer_id,
              greatest(v_now, r.effective_from + interval '1 millisecond'),
              left('Co-driver ' || new.full_name || ' deactivated', 2000));
    end if;
  end loop;
  return null;
end
$$;
revoke execute on function app.end_assignments_on_driver_exit() from public, authenticated;

create trigger end_assignments_on_driver_exit
  after update of employment_status on public.drivers
  for each row
  when (new.employment_status in ('inactive','terminated')
        and old.employment_status is distinct from new.employment_status)
  execute function app.end_assignments_on_driver_exit();

-- ===========================================================================
-- assign_driver_equipment: close the driver's current (primary) assignment and
-- open a new one, in one transaction.
--   * SECURITY INVOKER: RLS (admin, dispatcher) and app.guard_assignment apply.
--   * All of truck/trailer/co-driver null → only ends the current assignment.
--   * Same truck/trailer/co-driver as now → no-op (returns the current id).
--   * Friendly P0001 errors for business rules; the partial unique indexes
--     remain the final word under concurrency (23505).
--   Returns the id of the driver's active assignment afterwards (null if none).
-- ===========================================================================
create or replace function public.assign_driver_equipment(
  p_driver_id    uuid,
  p_truck_id     uuid default null,
  p_trailer_id   uuid default null,
  p_co_driver_id uuid default null,
  p_notes        text default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_now      timestamptz := clock_timestamp();
  v_driver   public.drivers;
  v_co       public.drivers;
  v_cur      public.driver_assignments;
  v_other    text;
  v_unit     text;
  v_status   public.equipment_status;
  v_notes    text := nullif(btrim(coalesce(p_notes, '')), '');
  v_new_id   uuid;
begin
  if not app.has_role('{admin,dispatcher}') then
    raise exception 'Only admins and dispatchers can manage equipment assignments'
      using errcode = '42501';
  end if;
  if p_driver_id is null then
    raise exception 'Driver is required' using errcode = '22023';
  end if;
  if v_notes is not null and char_length(v_notes) > 500 then
    raise exception 'Notes must be at most 500 characters' using errcode = '22023';
  end if;

  select * into v_driver from public.drivers where id = p_driver_id;
  if not found then
    raise exception 'Driver not found' using errcode = 'P0001';
  end if;

  -- Serialize concurrent reassignments of the same driver.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('driver_assignment:' || p_driver_id::text, 0));

  select * into v_cur
    from public.driver_assignments
   where driver_id = p_driver_id and effective_to is null
   for update;

  -- Nothing to assign → just end the current assignment.
  if p_truck_id is null and p_trailer_id is null and p_co_driver_id is null then
    if v_cur.id is not null then
      update public.driver_assignments
         set effective_to = greatest(v_now, v_cur.effective_from + interval '1 millisecond'),
             notes = coalesce(v_notes, notes)
       where id = v_cur.id;
    end if;
    return null;
  end if;

  if v_driver.employment_status <> 'active' then
    raise exception '% is not active (%). Only active drivers can be assigned equipment.',
      v_driver.full_name, replace(v_driver.employment_status::text, '_', ' ')
      using errcode = 'P0001';
  end if;

  -- The driver must not be riding as someone else's co-driver.
  select d.full_name into v_other
    from public.driver_assignments a join public.drivers d on d.id = a.driver_id
   where a.effective_to is null and a.co_driver_id = p_driver_id;
  if found then
    raise exception '% is currently co-driver with %. End that assignment first.', v_driver.full_name, v_other
      using errcode = 'P0001';
  end if;

  -- Co-driver checks.
  if p_co_driver_id is not null then
    if p_co_driver_id = p_driver_id then
      raise exception 'A driver cannot be their own co-driver' using errcode = 'P0001';
    end if;
    select * into v_co from public.drivers where id = p_co_driver_id;
    if not found then
      raise exception 'Co-driver not found' using errcode = 'P0001';
    end if;
    if v_co.employment_status <> 'active' then
      raise exception 'Co-driver % is not active', v_co.full_name using errcode = 'P0001';
    end if;
    if exists (select 1 from public.driver_assignments a
                where a.effective_to is null and a.driver_id = p_co_driver_id) then
      raise exception '% already has an active assignment of their own. End it first.', v_co.full_name
        using errcode = 'P0001';
    end if;
    select d.full_name into v_other
      from public.driver_assignments a join public.drivers d on d.id = a.driver_id
     where a.effective_to is null and a.co_driver_id = p_co_driver_id and a.driver_id <> p_driver_id;
    if found then
      raise exception '% is already co-driver with %', v_co.full_name, v_other using errcode = 'P0001';
    end if;
  end if;

  -- Truck checks.
  if p_truck_id is not null then
    select t.unit_number, t.status into v_unit, v_status from public.trucks t where t.id = p_truck_id;
    if not found then
      raise exception 'Truck not found' using errcode = 'P0001';
    end if;
    if v_status in ('retired','out_of_service') and p_truck_id is distinct from v_cur.truck_id then
      raise exception 'Truck % is %; it cannot be assigned', v_unit, replace(v_status::text, '_', ' ')
        using errcode = 'P0001';
    end if;
    select d.full_name into v_other
      from public.driver_assignments a join public.drivers d on d.id = a.driver_id
     where a.effective_to is null and a.truck_id = p_truck_id and a.driver_id <> p_driver_id;
    if found then
      raise exception 'Truck % is already assigned to %. End that assignment first.', v_unit, v_other
        using errcode = 'P0001';
    end if;
  end if;

  -- Trailer checks.
  if p_trailer_id is not null then
    select t.unit_number, t.status into v_unit, v_status from public.trailers t where t.id = p_trailer_id;
    if not found then
      raise exception 'Trailer not found' using errcode = 'P0001';
    end if;
    if v_status in ('retired','out_of_service') and p_trailer_id is distinct from v_cur.trailer_id then
      raise exception 'Trailer % is %; it cannot be assigned', v_unit, replace(v_status::text, '_', ' ')
        using errcode = 'P0001';
    end if;
    select d.full_name into v_other
      from public.driver_assignments a join public.drivers d on d.id = a.driver_id
     where a.effective_to is null and a.trailer_id = p_trailer_id and a.driver_id <> p_driver_id;
    if found then
      raise exception 'Trailer % is already assigned to %. End that assignment first.', v_unit, v_other
        using errcode = 'P0001';
    end if;
  end if;

  -- No change → keep the current row.
  if v_cur.id is not null
     and v_cur.truck_id is not distinct from p_truck_id
     and v_cur.trailer_id is not distinct from p_trailer_id
     and v_cur.co_driver_id is not distinct from p_co_driver_id then
    if v_notes is not null and v_notes is distinct from v_cur.notes then
      update public.driver_assignments set notes = v_notes where id = v_cur.id;
    end if;
    return v_cur.id;
  end if;

  if v_cur.id is not null then
    v_now := greatest(v_now, v_cur.effective_from + interval '1 millisecond');
    update public.driver_assignments set effective_to = v_now where id = v_cur.id;
  end if;

  insert into public.driver_assignments (driver_id, co_driver_id, truck_id, trailer_id, effective_from, notes)
  values (p_driver_id, p_co_driver_id, p_truck_id, p_trailer_id, v_now, v_notes)
  returning id into v_new_id;

  return v_new_id;
end
$$;
comment on function public.assign_driver_equipment(uuid, uuid, uuid, uuid, text) is
  'Phase 2. Closes the driver''s active (primary) assignment and opens a new one in one transaction. All equipment null = end only. SECURITY INVOKER (admin, dispatcher via RLS).';
revoke execute on function public.assign_driver_equipment(uuid, uuid, uuid, uuid, text) from public, anon;
grant execute on function public.assign_driver_equipment(uuid, uuid, uuid, uuid, text) to authenticated, service_role;

-- ===========================================================================
-- end_driver_assignment: close one active assignment (from either team driver's page).
-- ===========================================================================
create or replace function public.end_driver_assignment(p_assignment_id uuid, p_notes text default null)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_cur   public.driver_assignments;
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
begin
  if not app.has_role('{admin,dispatcher}') then
    raise exception 'Only admins and dispatchers can manage equipment assignments'
      using errcode = '42501';
  end if;
  if v_notes is not null and char_length(v_notes) > 500 then
    raise exception 'Notes must be at most 500 characters' using errcode = '22023';
  end if;
  select * into v_cur from public.driver_assignments where id = p_assignment_id for update;
  if not found then
    raise exception 'Assignment not found' using errcode = 'P0001';
  end if;
  if v_cur.effective_to is not null then
    raise exception 'This assignment has already ended' using errcode = 'P0001';
  end if;
  update public.driver_assignments
     set effective_to = greatest(clock_timestamp(), v_cur.effective_from + interval '1 millisecond'),
         notes = coalesce(v_notes, notes)
   where id = p_assignment_id;
end
$$;
comment on function public.end_driver_assignment(uuid, text) is
  'Phase 2. Ends one active driver assignment. SECURITY INVOKER (admin, dispatcher via RLS).';
revoke execute on function public.end_driver_assignment(uuid, text) from public, anon;
grant execute on function public.end_driver_assignment(uuid, text) to authenticated, service_role;

-- ===========================================================================
-- v_drivers_list: one row per driver for the Drivers table.
--   Current equipment comes from v_driver_current_assignment (primary OR co-driver
--   role), duty/availability from v_driver_current_status, expiry states use the
--   same rules as v_compliance_expirations (company-timezone "today";
--   CDL → cdl_expiry_alert_days, medical card → doc_expiry_alert_days).
-- ===========================================================================
create view public.v_drivers_list
with (security_invoker = true) as
with cfg as (
  select (now() at time zone coalesce(s.home_terminal_timezone, 'America/Chicago'))::date as today,
         coalesce(s.doc_expiry_alert_days, 30) as doc_days,
         coalesce(s.cdl_expiry_alert_days, 60) as cdl_days
    from (select 1) one
    left join public.company_settings s on s.id = 1
)
select d.id,
       d.driver_code,
       d.full_name,
       d.phone,
       d.email,
       d.cdl_number,
       d.cdl_state,
       d.cdl_class,
       d.cdl_expires_on,
       d.medical_card_expires_on,
       d.employment_status,
       d.hire_date,
       d.termination_date,
       d.timezone,
       d.dispatcher_id,
       dp.full_name                         as dispatcher_name,
       d.created_at,
       d.updated_at,
       ca.assignment_id,
       ca.assignment_role,
       ca.truck_id,
       ca.truck_unit,
       ca.trailer_id,
       ca.trailer_unit,
       ca.partner_driver_id                 as co_driver_id,
       ca.partner_driver_name               as co_driver_name,
       cs.current_status,
       cs.status_since,
       cs.activity_state,
       cs.availability,
       cs.has_active_load,
       cs.active_load_id,
       cs.active_load_number,
       (d.cdl_expires_on - cfg.today)       as cdl_days_remaining,
       case when d.cdl_expires_on < cfg.today then 'expired'
            when d.cdl_expires_on - cfg.today <= cfg.cdl_days then 'expiring'
            else 'valid' end                as cdl_expiry_state,
       (d.medical_card_expires_on - cfg.today) as medical_days_remaining,
       case when d.medical_card_expires_on is null then null
            when d.medical_card_expires_on < cfg.today then 'expired'
            when d.medical_card_expires_on - cfg.today <= cfg.doc_days then 'expiring'
            else 'valid' end                as medical_expiry_state,
       d.notes,
       d.home_state
  from public.drivers d
 cross join cfg
  left join public.profiles dp on dp.id = d.dispatcher_id
  left join public.v_driver_current_assignment ca on ca.driver_id = d.id
  left join public.v_driver_current_status cs on cs.driver_id = d.id;
comment on view public.v_drivers_list is
  'Phase 2 Drivers table: driver + current equipment/co-driver + duty/availability + expiry states. security_invoker.';

select app.lock_down_view('public.v_drivers_list');
