-- TruckPilot AI — Phase 8: per-user UI language (docs/I18N.md §"Locale resolution").
--
-- profiles.locale is the user's chosen UI language. The app resolves the language as
-- profiles.locale → tp_locale cookie → Accept-Language → 'en'. The column is a pure
-- preference: it grants nothing and no policy depends on it.
--
-- Who may change it: only the user themselves (any staff role, through the existing
-- profiles_update policy on their own row) or the service role. An admin editing
-- another user's profile may not change that user's language.

alter table public.profiles
  add column locale text not null default 'en'
    constraint profiles_locale_check check (locale in ('en', 'ro', 'ru'));

comment on column public.profiles.locale is
  'UI language chosen by the user: en (default), ro or ru. Self-service only (app.guard_profile_update).';

-- ---------------------------------------------------------------------------
-- app.guard_profile_update: same rules as 000300, plus "locale is self-only".
-- ---------------------------------------------------------------------------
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

    -- The UI language is a personal preference: nobody else sets it (admins included).
    if new.locale is distinct from old.locale and new.id <> v_uid then
      raise exception 'Only the user can change their own language' using errcode = '42501';
    end if;

    if not v_is_admin then
      if new.id <> v_uid then
        raise exception 'You can only update your own profile' using errcode = '42501';
      end if;
      if new.last_sign_in_at is distinct from old.last_sign_in_at
         or new.deactivated_at is distinct from old.deactivated_at then
        raise exception 'Only full_name, phone and locale can be changed on your own profile' using errcode = '42501';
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
