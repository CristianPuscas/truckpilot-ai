-- TruckPilot AI — 000200: `app` schema and generic helper/trigger functions
-- Contract: docs/ARCHITECTURE_PLAN.md §2.0, §3.3, §3.5
--
-- The `app` schema is NOT exposed through PostgREST (config api.schemas = public, graphql_public).
-- It holds helper functions used by RLS policies, triggers and RPCs.

create schema if not exists app;
grant usage on schema app to authenticated, service_role;

-- Functions created in `app` are not executable by PUBLIC/anon by default.
alter default privileges in schema app revoke execute on functions from public;
alter default privileges in schema app grant execute on functions to authenticated, service_role;

-- Future tables/functions in `public` (later phases) are not readable by `anon` by default.
-- Every table still gets an explicit lock-down via app.lock_down_table().
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on functions from anon;
alter default privileges in schema public revoke all on sequences from anon;

-- ---------------------------------------------------------------------------
-- app.is_valid_timezone(text): IANA name lookup in pg_timezone_names
-- ---------------------------------------------------------------------------
create or replace function app.is_valid_timezone(p_tz text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_tz is not null
     and exists (select 1 from pg_catalog.pg_timezone_names t where t.name = p_tz)
$$;

-- Generic BEFORE INSERT/UPDATE trigger: validates the timezone column named in TG_ARGV[0].
create or replace function app.validate_timezone_column()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_col text := tg_argv[0];
  v_tz  text := to_jsonb(new) ->> v_col;
begin
  if v_tz is not null and not app.is_valid_timezone(v_tz) then
    raise exception 'Invalid IANA timezone "%" for %.%', v_tz, tg_table_name, v_col
      using errcode = '23514';
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------
-- app.set_updated_at(): BEFORE UPDATE → updated_at = now()
-- ---------------------------------------------------------------------------
create or replace function app.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end
$$;

-- ---------------------------------------------------------------------------
-- app.set_actor(): BEFORE INSERT/UPDATE. Works for any table that has a
-- `created_by` and/or `updated_by` column (columns that don't exist are ignored).
--   INSERT: created_by := coalesce(created_by, auth.uid()); updated_by := auth.uid() (if known)
--   UPDATE: created_by is immutable; updated_by := auth.uid() (if known)
-- auth.uid() is null for the service role / migrations; values passed explicitly are then kept.
-- ---------------------------------------------------------------------------
create or replace function app.set_actor()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_uid  uuid  := auth.uid();
  v_row  jsonb := to_jsonb(new);
  v_set  jsonb := '{}'::jsonb;
begin
  if tg_op = 'INSERT' then
    if v_row ? 'created_by' and (v_row ->> 'created_by') is null and v_uid is not null then
      v_set := v_set || jsonb_build_object('created_by', v_uid);
    end if;
  else
    if v_row ? 'created_by' then
      v_set := v_set || jsonb_build_object('created_by', to_jsonb(old) -> 'created_by');
    end if;
  end if;

  if v_row ? 'updated_by' and v_uid is not null then
    v_set := v_set || jsonb_build_object('updated_by', v_uid);
  end if;

  if v_set <> '{}'::jsonb then
    new := jsonb_populate_record(new, v_set);
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------
-- app.prevent_mutation(): append-only enforcement (§3.3). Blocks UPDATE, DELETE
-- and TRUNCATE for every role, including service_role and postgres.
--
-- Single narrow exception: an UPDATE fired from inside another trigger
-- (pg_trigger_depth() > 1, i.e. an FK `on delete set null` cascade) whose ONLY
-- effect is to null out one of the actor columns listed in TG_ARGV. Without it,
-- `created_by ... on delete set null` would make staff users undeletable.
-- ---------------------------------------------------------------------------
create or replace function app.prevent_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_cols text[] := coalesce(tg_argv::text[], '{}');
  v_col  text;
begin
  if tg_op = 'UPDATE' and pg_trigger_depth() > 1 and cardinality(v_cols) > 0
     and (to_jsonb(new) - v_cols) = (to_jsonb(old) - v_cols) then
    foreach v_col in array v_cols loop
      if (to_jsonb(new) ->> v_col) is not null
         and (to_jsonb(new) -> v_col) is distinct from (to_jsonb(old) -> v_col) then
        raise exception '% is append-only (% not allowed)', tg_table_name, tg_op using errcode = '42501';
      end if;
    end loop;
    return new;
  end if;

  raise exception '% is append-only (% not allowed)', tg_table_name, tg_op using errcode = '42501';
end
$$;

-- ---------------------------------------------------------------------------
-- app.lock_down_table(regclass): every table gets RLS enabled, no anon access,
-- and no TRUNCATE/REFERENCES/TRIGGER for authenticated (TRUNCATE bypasses RLS).
-- Policies are then added `to authenticated` only.
-- ---------------------------------------------------------------------------
create or replace function app.lock_down_table(p_table regclass)
returns void
language plpgsql
set search_path = ''
as $$
begin
  execute format('alter table %s enable row level security', p_table);
  execute format('revoke all on table %s from anon', p_table);
  execute format('revoke truncate, references, trigger on table %s from authenticated', p_table);
end
$$;
revoke execute on function app.lock_down_table(regclass) from authenticated, service_role;

-- Views: no anon access; security_invoker is set on each view.
create or replace function app.lock_down_view(p_view regclass)
returns void
language plpgsql
set search_path = ''
as $$
begin
  execute format('revoke all on table %s from anon', p_view);
  execute format('revoke all on table %s from authenticated', p_view);
  execute format('grant select on table %s to authenticated', p_view);
end
$$;
revoke execute on function app.lock_down_view(regclass) from authenticated, service_role;

-- ---------------------------------------------------------------------------
-- app.audit_row_change(): generic AFTER INSERT/UPDATE/DELETE audit trigger (§3.5).
-- Writes to public.audit_logs (created in 000900; plpgsql binds late).
-- Updates whose only changes are bookkeeping columns are skipped.
-- ---------------------------------------------------------------------------
create or replace function app.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old     jsonb;
  v_new     jsonb;
  v_changed text[];
begin
  if tg_op in ('UPDATE','DELETE') then v_old := to_jsonb(old); end if;
  if tg_op in ('INSERT','UPDATE') then v_new := to_jsonb(new); end if;

  if tg_op = 'UPDATE' then
    select array_agg(e.key order by e.key) into v_changed
      from jsonb_each(v_new) e
     where e.value is distinct from v_old -> e.key;
    if v_changed is null
       or v_changed <@ array['updated_at','updated_by','last_sign_in_at']::text[] then
      return null;
    end if;
  end if;

  insert into public.audit_logs (actor_id, actor_role, action, table_name, record_id,
                                 old_data, new_data, changed_fields)
  values ((select auth.uid()), app.current_app_role(), lower(tg_op), tg_table_name,
          coalesce(v_new ->> 'id', v_old ->> 'id'), v_old, v_new, v_changed);
  return null;
end
$$;
