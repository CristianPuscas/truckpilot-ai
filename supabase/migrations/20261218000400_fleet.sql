-- TruckPilot AI — 000400: drivers, trucks, trailers, driver_assignments
-- Contract: docs/ARCHITECTURE_PLAN.md §2.2, §3.2

-- ===========================================================================
-- drivers (records only; drivers never log in)
-- ===========================================================================
create table public.drivers (
  id                      uuid primary key default gen_random_uuid(),
  driver_code             text not null unique check (driver_code ~ '^[A-Z0-9-]{2,20}$'),
  full_name               text not null check (char_length(full_name) between 1 and 120),
  phone                   text check (phone ~ '^\+?[0-9 ()\-.]{7,20}$'),
  email                   extensions.citext,
  cdl_number              text not null check (char_length(cdl_number) between 4 and 25),
  cdl_state               char(2) not null check (cdl_state ~ '^[A-Z]{2}$'),
  cdl_class               public.cdl_class,
  cdl_expires_on          date not null,
  medical_card_expires_on date,
  employment_status       public.employment_status not null default 'active',
  hire_date               date,
  termination_date        date,
  timezone                text not null default app.company_timezone(),
  dispatcher_id           uuid references public.profiles (id) on delete set null,
  notes                   text check (char_length(notes) <= 2000),
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  created_by              uuid references public.profiles (id) on delete set null,
  updated_by              uuid references public.profiles (id) on delete set null,
  constraint drivers_termination_after_hire
    check (termination_date is null or hire_date is null or termination_date >= hire_date),
  constraint drivers_cdl_unique unique (cdl_state, cdl_number)
);
comment on column public.drivers.timezone is 'Driver home-terminal IANA timezone used for HOS. Defaults to company_settings.home_terminal_timezone.';
comment on column public.drivers.dispatcher_id is '"My drivers" relation for dispatchers. A UI/query filter, not a security boundary.';

create index drivers_employment_status_idx on public.drivers (employment_status);
create index drivers_dispatcher_id_idx on public.drivers (dispatcher_id);
create index drivers_cdl_expires_on_idx on public.drivers (cdl_expires_on);
create index drivers_medical_card_expires_on_idx on public.drivers (medical_card_expires_on);
create index drivers_full_name_trgm_idx on public.drivers using gin (full_name extensions.gin_trgm_ops);

create trigger validate_timezone before insert or update of timezone on public.drivers
  for each row execute function app.validate_timezone_column('timezone');
create trigger set_updated_at before update on public.drivers
  for each row execute function app.set_updated_at();
create trigger set_actor before insert or update on public.drivers
  for each row execute function app.set_actor();

-- ===========================================================================
-- trucks
-- ===========================================================================
create table public.trucks (
  id                       uuid primary key default gen_random_uuid(),
  unit_number              text not null unique check (char_length(unit_number) between 1 and 20),
  vin                      text unique check (vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
  make                     text,
  model                    text,
  model_year               smallint check (model_year between 1980 and 2100),
  license_plate            text,
  plate_state              char(2) check (plate_state ~ '^[A-Z]{2}$'),
  status                   public.equipment_status not null default 'active',
  odometer_miles           int check (odometer_miles >= 0),
  eld_device_serial        text,
  annual_inspection_due_on date,
  registration_expires_on  date,
  notes                    text,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  created_by               uuid references public.profiles (id) on delete set null,
  updated_by               uuid references public.profiles (id) on delete set null
);
create index trucks_status_idx on public.trucks (status);
create index trucks_unit_number_trgm_idx on public.trucks using gin (unit_number extensions.gin_trgm_ops);

create trigger set_updated_at before update on public.trucks
  for each row execute function app.set_updated_at();
create trigger set_actor before insert or update on public.trucks
  for each row execute function app.set_actor();

-- ===========================================================================
-- trailers
-- ===========================================================================
create table public.trailers (
  id                       uuid primary key default gen_random_uuid(),
  unit_number              text not null unique check (char_length(unit_number) between 1 and 20),
  vin                      text unique check (vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
  make                     text,
  model                    text,
  model_year               smallint check (model_year between 1980 and 2100),
  license_plate            text,
  plate_state              char(2) check (plate_state ~ '^[A-Z]{2}$'),
  status                   public.equipment_status not null default 'active',
  trailer_type             public.trailer_type not null default 'dry_van',
  length_ft                smallint check (length_ft between 10 and 60),
  annual_inspection_due_on date,
  registration_expires_on  date,
  notes                    text,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  created_by               uuid references public.profiles (id) on delete set null,
  updated_by               uuid references public.profiles (id) on delete set null
);
create index trailers_status_idx on public.trailers (status);
create index trailers_unit_number_trgm_idx on public.trailers using gin (unit_number extensions.gin_trgm_ops);

create trigger set_updated_at before update on public.trailers
  for each row execute function app.set_updated_at();
create trigger set_actor before insert or update on public.trailers
  for each row execute function app.set_actor();

-- ===========================================================================
-- driver_assignments (effective-dated driver ↔ truck ↔ trailer ↔ co-driver)
-- ===========================================================================
create table public.driver_assignments (
  id             uuid primary key default gen_random_uuid(),
  driver_id      uuid not null references public.drivers (id) on delete restrict,
  co_driver_id   uuid references public.drivers (id) on delete restrict,
  truck_id       uuid references public.trucks (id) on delete restrict,
  trailer_id     uuid references public.trailers (id) on delete restrict,
  effective_from timestamptz not null default now(),
  effective_to   timestamptz,
  notes          text,
  created_by     uuid references public.profiles (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint driver_assignments_co_driver_differs check (co_driver_id <> driver_id),
  constraint driver_assignments_period check (effective_to is null or effective_to > effective_from),
  constraint driver_assignments_something_assigned
    check (truck_id is not null or trailer_id is not null or co_driver_id is not null)
);
create unique index driver_assignments_active_driver_uq   on public.driver_assignments (driver_id)    where effective_to is null;
create unique index driver_assignments_active_co_driver_uq on public.driver_assignments (co_driver_id) where effective_to is null and co_driver_id is not null;
create unique index driver_assignments_active_truck_uq    on public.driver_assignments (truck_id)     where effective_to is null and truck_id is not null;
create unique index driver_assignments_active_trailer_uq  on public.driver_assignments (trailer_id)   where effective_to is null and trailer_id is not null;
create index driver_assignments_driver_from_idx on public.driver_assignments (driver_id, effective_from desc);

create or replace function app.guard_assignment()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if (to_jsonb(new) - array['effective_to','notes','updated_at'])
       is distinct from (to_jsonb(old) - array['effective_to','notes','updated_at']) then
      raise exception 'Only effective_to and notes can change on an assignment; close it and create a new one to reassign'
        using errcode = '23514';
    end if;
    if old.effective_to is not null and new.effective_to is distinct from old.effective_to then
      raise exception 'A closed assignment cannot be reopened or re-dated' using errcode = '23514';
    end if;
    return new;
  end if;

  -- INSERT: a driver may not be active as primary in one row and co-driver in another.
  if new.effective_to is null then
    if exists (select 1 from public.driver_assignments a
                where a.effective_to is null
                  and (a.co_driver_id = new.driver_id
                       or (new.co_driver_id is not null and a.driver_id = new.co_driver_id))) then
      raise exception 'Driver already has an active assignment in another role (primary/co-driver)'
        using errcode = '23505';
    end if;
  end if;
  return new;
end
$$;

create trigger guard_assignment before insert or update on public.driver_assignments
  for each row execute function app.guard_assignment();
create trigger set_updated_at before update on public.driver_assignments
  for each row execute function app.set_updated_at();
create trigger set_actor before insert or update on public.driver_assignments
  for each row execute function app.set_actor();

-- Current truck/trailer/co-driver per driver. Unioned so a co-driver also sees the truck.
create view public.v_driver_current_assignment
with (security_invoker = true) as
select a.driver_id,
       a.id                  as assignment_id,
       'primary'::text       as assignment_role,
       a.truck_id,
       t.unit_number         as truck_unit,
       a.trailer_id,
       tr.unit_number        as trailer_unit,
       a.co_driver_id        as partner_driver_id,
       p.full_name           as partner_driver_name,
       a.effective_from
  from public.driver_assignments a
  left join public.trucks   t  on t.id  = a.truck_id
  left join public.trailers tr on tr.id = a.trailer_id
  left join public.drivers  p  on p.id  = a.co_driver_id
 where a.effective_to is null
union all
select a.co_driver_id        as driver_id,
       a.id                  as assignment_id,
       'co_driver'::text     as assignment_role,
       a.truck_id,
       t.unit_number         as truck_unit,
       a.trailer_id,
       tr.unit_number        as trailer_unit,
       a.driver_id           as partner_driver_id,
       p.full_name           as partner_driver_name,
       a.effective_from
  from public.driver_assignments a
  left join public.trucks   t  on t.id  = a.truck_id
  left join public.trailers tr on tr.id = a.trailer_id
  left join public.drivers  p  on p.id  = a.driver_id
 where a.effective_to is null
   and a.co_driver_id is not null;
comment on view public.v_driver_current_assignment is 'Active assignment per driver. assignment_role = primary | co_driver; partner_* is the other team driver.';

-- ===========================================================================
-- RLS (§3.2)
-- ===========================================================================
select app.lock_down_table('public.drivers');
create policy drivers_select on public.drivers for select to authenticated
  using ((select app.is_staff()));
create policy drivers_insert on public.drivers for insert to authenticated
  with check ((select app.has_role('{admin,safety}')));
create policy drivers_update on public.drivers for update to authenticated
  using ((select app.has_role('{admin,safety}')))
  with check ((select app.has_role('{admin,safety}')));
create policy drivers_delete on public.drivers for delete to authenticated
  using ((select app.has_role('{admin}')));

select app.lock_down_table('public.trucks');
create policy trucks_select on public.trucks for select to authenticated
  using ((select app.is_staff()));
create policy trucks_insert on public.trucks for insert to authenticated
  with check ((select app.has_role('{admin,dispatcher}')));
create policy trucks_update on public.trucks for update to authenticated
  using ((select app.has_role('{admin,dispatcher}')))
  with check ((select app.has_role('{admin,dispatcher}')));
create policy trucks_delete on public.trucks for delete to authenticated
  using ((select app.has_role('{admin}')));

select app.lock_down_table('public.trailers');
create policy trailers_select on public.trailers for select to authenticated
  using ((select app.is_staff()));
create policy trailers_insert on public.trailers for insert to authenticated
  with check ((select app.has_role('{admin,dispatcher}')));
create policy trailers_update on public.trailers for update to authenticated
  using ((select app.has_role('{admin,dispatcher}')))
  with check ((select app.has_role('{admin,dispatcher}')));
create policy trailers_delete on public.trailers for delete to authenticated
  using ((select app.has_role('{admin}')));

select app.lock_down_table('public.driver_assignments');
create policy driver_assignments_select on public.driver_assignments for select to authenticated
  using ((select app.is_staff()));
create policy driver_assignments_insert on public.driver_assignments for insert to authenticated
  with check ((select app.has_role('{admin,dispatcher}')));
create policy driver_assignments_update on public.driver_assignments for update to authenticated
  using ((select app.has_role('{admin,dispatcher}')))
  with check ((select app.has_role('{admin,dispatcher}')));
create policy driver_assignments_delete on public.driver_assignments for delete to authenticated
  using ((select app.has_role('{admin}')));

select app.lock_down_view('public.v_driver_current_assignment');
