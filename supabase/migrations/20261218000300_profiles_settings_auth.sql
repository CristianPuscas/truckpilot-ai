-- TruckPilot AI — 000300: profiles, company_settings, role helpers, auth.users triggers
-- Contract: docs/ARCHITECTURE_PLAN.md §2.2 (profiles, company_settings), §3.1, §3.2, §3.4

-- ===========================================================================
-- profiles (staff only; 1:1 with auth.users)
-- ===========================================================================
create table public.profiles (
  id              uuid primary key references auth.users (id) on delete cascade,
  email           extensions.citext not null unique,
  full_name       text not null check (char_length(full_name) between 1 and 120),
  phone           text check (phone ~ '^\+?[0-9 ()\-.]{7,20}$'),
  role            public.app_role not null,
  is_active       boolean not null default true,
  deactivated_at  timestamptz,
  last_sign_in_at timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  created_by      uuid references public.profiles (id) on delete set null
);
comment on table public.profiles is 'Staff users (admin, dispatcher, safety). Rows are created only by app.handle_new_auth_user(). Drivers never log in.';

create index profiles_active_role_idx on public.profiles (role) where is_active;

-- ===========================================================================
-- company_settings (singleton, id = 1)
-- ===========================================================================
create table public.company_settings (
  id                                    smallint primary key default 1 check (id = 1),
  company_name                          text not null check (char_length(company_name) between 1 and 160),
  usdot_number                          text check (usdot_number ~ '^[0-9]{1,8}$'),
  mc_number                             text,
  home_terminal_timezone                text not null default 'America/Chicago',
  home_terminal_address                 text,
  hos_cycle_rule                        public.hos_cycle_rule not null default 'us_70_8',
  hos_day_start_time                    time not null default '00:00',
  hos_split_sleeper_enabled             boolean not null default true,
  hos_restart_34_enabled                boolean not null default true,
  hos_adverse_driving_enabled           boolean not null default false,
  hos_short_haul_enabled                boolean not null default false,
  hos_big_day_16h_enabled               boolean not null default false,
  hos_warn_drive_min                    int not null default 60   check (hos_warn_drive_min between 0 and 660),
  hos_warn_shift_min                    int not null default 60   check (hos_warn_shift_min between 0 and 840),
  hos_warn_break_min                    int not null default 30   check (hos_warn_break_min between 0 and 480),
  hos_warn_cycle_min                    int not null default 120  check (hos_warn_cycle_min between 0 and 4200),
  doc_expiry_alert_days                 int not null default 30   check (doc_expiry_alert_days between 1 and 365),
  cdl_expiry_alert_days                 int not null default 60   check (cdl_expiry_alert_days between 1 and 365),
  require_independent_correction_review boolean not null default true,
  planning_avg_speed_mph                numeric(4,1) not null default 50.0 check (planning_avg_speed_mph between 20 and 70),
  ai_enabled                            boolean not null default true,
  updated_at                            timestamptz not null default now(),
  updated_by                            uuid references public.profiles (id) on delete set null
);
comment on table public.company_settings is 'Singleton (id = 1) company-wide configuration. HOS options marked reserved are not applied by the engine.';

insert into public.company_settings (id, company_name) values (1, 'Unconfigured Company')
on conflict (id) do nothing;

-- ===========================================================================
-- Role helpers (§3.1). SECURITY DEFINER so they can read profiles under RLS.
-- ===========================================================================
create or replace function app.current_app_role()
returns public.app_role
language sql
stable
security definer
set search_path = ''
as $$
  select p.role from public.profiles p
  where p.id = (select auth.uid()) and p.is_active
$$;

create or replace function app.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select app.current_app_role() is not null $$;

create or replace function app.has_role(roles public.app_role[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select coalesce(app.current_app_role() = any (roles), false) $$;

revoke all on function app.current_app_role(), app.is_staff(), app.has_role(public.app_role[]) from public, anon;
grant execute on function app.current_app_role(), app.is_staff(), app.has_role(public.app_role[]) to authenticated, service_role;

-- Company timezone / default driver timezone (readable regardless of caller's RLS).
create or replace function app.company_timezone()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select s.home_terminal_timezone from public.company_settings s where s.id = 1),
                  'America/Chicago')
$$;

-- ===========================================================================
-- auth.users → profiles
-- Role ONLY from raw_app_meta_data.app_role (settable only with the service key).
-- user_metadata is user-editable and is NEVER trusted for roles.
-- No/invalid role ⇒ inactive 'dispatcher' profile with zero access.
-- ===========================================================================
create or replace function app.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role_txt text := nullif(new.raw_app_meta_data ->> 'app_role', '');
  v_role     public.app_role;
begin
  if v_role_txt in ('admin','dispatcher','safety') then
    v_role := v_role_txt::public.app_role;
  end if;

  insert into public.profiles (id, email, full_name, role, is_active)
  values (
    new.id,
    coalesce(new.email, new.id::text || '@no-email.invalid'),
    left(coalesce(nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
                  nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
                  'Unnamed user'), 120),
    coalesce(v_role, 'dispatcher'),
    v_role is not null
  );
  return new;
end
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function app.handle_new_auth_user();

-- Keep profiles.email and last_sign_in_at in sync with auth.users.
create or replace function app.handle_auth_user_updated()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email is distinct from old.email
     or new.last_sign_in_at is distinct from old.last_sign_in_at then
    perform set_config('app.syncing_auth_user', 'on', true);
    update public.profiles p
       set email           = coalesce(new.email, p.email),
           last_sign_in_at = new.last_sign_in_at
     where p.id = new.id;
    perform set_config('app.syncing_auth_user', 'off', true);
  end if;
  return new;
end
$$;

create trigger on_auth_user_updated
  after update of email, last_sign_in_at on auth.users
  for each row execute function app.handle_auth_user_updated();

-- ===========================================================================
-- app.guard_profile_update (§3.4)
-- ===========================================================================
create or replace function app.guard_profile_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid    := auth.uid();
  v_is_admin boolean;
  v_syncing  boolean := coalesce(current_setting('app.syncing_auth_user', true), '') = 'on';
begin
  if new.id is distinct from old.id then
    raise exception 'profiles.id is immutable' using errcode = '42501';
  end if;
  new.created_at := old.created_at;
  new.created_by := old.created_by;

  if v_uid is not null and not v_syncing then
    v_is_admin := app.has_role('{admin}');

    if (new.role is distinct from old.role
        or new.is_active is distinct from old.is_active
        or new.email is distinct from old.email) and not v_is_admin then
      raise exception 'Only an admin can change role, active status or email' using errcode = '42501';
    end if;

    if not v_is_admin then
      if new.id <> v_uid then
        raise exception 'You can only update your own profile' using errcode = '42501';
      end if;
      if new.last_sign_in_at is distinct from old.last_sign_in_at
         or new.deactivated_at is distinct from old.deactivated_at then
        raise exception 'Only full_name and phone can be changed on your own profile' using errcode = '42501';
      end if;
    end if;

    if v_is_admin and new.id = v_uid
       and (new.role <> 'admin' or not new.is_active) then
      raise exception 'Admins cannot demote or deactivate themselves' using errcode = '42501';
    end if;
  end if;

  -- Last-admin guard: applies to every caller, including the service role.
  if old.role = 'admin' and old.is_active and (new.role <> 'admin' or not new.is_active) then
    perform pg_advisory_xact_lock(hashtext('truckpilot.profiles.last_admin'));
    if not exists (select 1 from public.profiles p
                    where p.role = 'admin' and p.is_active and p.id <> old.id) then
      raise exception 'Cannot remove the last active admin';
    end if;
  end if;

  if new.is_active is distinct from old.is_active then
    new.deactivated_at := case when new.is_active then null else now() end;
  end if;

  return new;
end
$$;

create trigger guard_profile_update
  before update on public.profiles
  for each row execute function app.guard_profile_update();

create or replace function app.guard_profile_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.role = 'admin' and old.is_active then
    perform pg_advisory_xact_lock(hashtext('truckpilot.profiles.last_admin'));
    if not exists (select 1 from public.profiles p
                    where p.role = 'admin' and p.is_active and p.id <> old.id) then
      raise exception 'Cannot delete the last active admin';
    end if;
  end if;
  return old;
end
$$;

create trigger guard_profile_delete
  before delete on public.profiles
  for each row execute function app.guard_profile_delete();

create trigger set_updated_at before update on public.profiles
  for each row execute function app.set_updated_at();

-- company_settings triggers
create trigger validate_timezone before insert or update of home_terminal_timezone on public.company_settings
  for each row execute function app.validate_timezone_column('home_terminal_timezone');
create trigger set_updated_at before update on public.company_settings
  for each row execute function app.set_updated_at();
create trigger set_actor before insert or update on public.company_settings
  for each row execute function app.set_actor();

-- ===========================================================================
-- RLS
-- ===========================================================================
select app.lock_down_table('public.profiles');
create policy profiles_select on public.profiles
  for select to authenticated
  using ((select app.is_staff()));
create policy profiles_update on public.profiles
  for update to authenticated
  using ((id = (select auth.uid()) and (select app.is_staff())) or (select app.has_role('{admin}')))
  with check ((id = (select auth.uid()) and (select app.is_staff())) or (select app.has_role('{admin}')));
-- No INSERT policy (auth trigger only). No DELETE policy (service role via auth.admin.deleteUser).

select app.lock_down_table('public.company_settings');
create policy company_settings_select on public.company_settings
  for select to authenticated
  using ((select app.is_staff()));
create policy company_settings_update on public.company_settings
  for update to authenticated
  using ((select app.has_role('{admin}')))
  with check ((select app.has_role('{admin}')));
