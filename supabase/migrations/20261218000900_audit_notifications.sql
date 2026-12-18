-- TruckPilot AI — 000900: audit_logs (append-only), notifications, notify_roles,
-- log_audit_event RPC, and attachment of audit triggers.
-- Contract: docs/ARCHITECTURE_PLAN.md §2.2, §2.3, §3.2, §3.3, §3.5

-- ===========================================================================
-- audit_logs (append-only; actor_id has NO FK so the log survives user deletion)
-- ===========================================================================
create table public.audit_logs (
  id             bigint generated always as identity primary key,
  occurred_at    timestamptz not null default now(),
  actor_id       uuid,
  actor_role     public.app_role,
  action         text not null check (char_length(action) between 1 and 100),
  table_name     text,
  record_id      text,
  old_data       jsonb,
  new_data       jsonb,
  changed_fields text[],
  context        jsonb not null default '{}'
);
create index audit_logs_occurred_at_idx on public.audit_logs (occurred_at desc);
create index audit_logs_record_idx on public.audit_logs (table_name, record_id, occurred_at desc);
create index audit_logs_actor_idx on public.audit_logs (actor_id, occurred_at desc);

create trigger no_update_delete before update or delete on public.audit_logs
  for each row execute function app.prevent_mutation();
create trigger no_truncate before truncate on public.audit_logs
  for each statement execute function app.prevent_mutation();

select app.lock_down_table('public.audit_logs');
create policy audit_logs_select on public.audit_logs for select to authenticated
  using ((select app.has_role('{admin,safety}')));
-- Writes: only app.audit_row_change() (trigger) and public.log_audit_event() (RPC), both SECURITY DEFINER.

-- ===========================================================================
-- log_audit_event: semantic audit entries from server code. Actor forced to auth.uid().
-- ===========================================================================
create or replace function public.log_audit_event(
  p_action    text,
  p_table     text default null,
  p_record_id text default null,
  p_context   jsonb default '{}'::jsonb
)
returns bigint
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id  bigint;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_action is null or p_action !~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$' or char_length(p_action) > 100 then
    raise exception 'Invalid audit action' using errcode = '22023';
  end if;
  if p_context is not null and (jsonb_typeof(p_context) <> 'object' or octet_length(p_context::text) > 8192) then
    raise exception 'Audit context must be a JSON object of at most 8 KB' using errcode = '22023';
  end if;

  insert into public.audit_logs (actor_id, actor_role, action, table_name, record_id, context)
  values (v_uid, app.current_app_role(), p_action, left(p_table, 63), left(p_record_id, 100),
          coalesce(p_context, '{}'::jsonb))
  returning id into v_id;
  return v_id;
end
$$;
revoke all on function public.log_audit_event(text, text, text, jsonb) from public, anon;
grant execute on function public.log_audit_event(text, text, text, jsonb) to authenticated, service_role;

-- ===========================================================================
-- notifications
-- ===========================================================================
create table public.notifications (
  id           uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  type         public.notification_type not null,
  severity     public.notification_severity not null default 'info',
  title        text not null check (char_length(title) between 1 and 200),
  body         text check (char_length(body) <= 2000),
  link_path    text check (link_path ~ '^/[^/]'),
  entity_table text,
  entity_id    uuid,
  dedupe_key   text,
  created_at   timestamptz not null default now(),
  read_at      timestamptz
);
create unique index notifications_dedupe_uq on public.notifications (recipient_id, dedupe_key) where dedupe_key is not null;
create index notifications_recipient_idx on public.notifications (recipient_id, read_at, created_at desc);

create or replace function app.guard_notification_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (to_jsonb(new) - 'read_at') is distinct from (to_jsonb(old) - 'read_at') then
    raise exception 'Only read_at can change on a notification' using errcode = '42501';
  end if;
  return new;
end
$$;

create trigger guard_notification_update before update on public.notifications
  for each row execute function app.guard_notification_update();

select app.lock_down_table('public.notifications');
create policy notifications_select on public.notifications for select to authenticated
  using (recipient_id = (select auth.uid()) and (select app.is_staff()));
create policy notifications_update on public.notifications for update to authenticated
  using (recipient_id = (select auth.uid()) and (select app.is_staff()))
  with check (recipient_id = (select auth.uid()) and (select app.is_staff()));
create policy notifications_delete on public.notifications for delete to authenticated
  using (recipient_id = (select auth.uid()) and (select app.is_staff()));
-- INSERT: service role or app.notify_roles() only.

-- ===========================================================================
-- app.notify_roles: fan-out to active profiles with the given roles (internal only)
-- ===========================================================================
create or replace function app.notify_roles(
  p_roles        public.app_role[],
  p_type         public.notification_type,
  p_severity     public.notification_severity,
  p_title        text,
  p_body         text default null,
  p_link         text default null,
  p_entity_table text default null,
  p_entity_id    uuid default null,
  p_dedupe_key   text default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  insert into public.notifications (recipient_id, type, severity, title, body, link_path,
                                    entity_table, entity_id, dedupe_key)
  select p.id, p_type, p_severity, p_title, p_body, p_link, p_entity_table, p_entity_id, p_dedupe_key
    from public.profiles p
   where p.is_active and p.role = any (p_roles)
  on conflict (recipient_id, dedupe_key) where dedupe_key is not null do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end
$$;
revoke all on function app.notify_roles(public.app_role[], public.notification_type, public.notification_severity,
                                        text, text, text, text, uuid, text)
  from public, anon, authenticated, service_role;

-- ===========================================================================
-- Attach audit triggers (§3.5). Not on hos_calculations, notifications,
-- audit_logs, load_status_history.
-- ===========================================================================
do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles','company_settings','drivers','trucks','trailers','driver_assignments',
    'duty_status_events','duty_event_corrections','loads','load_assignments','documents',
    'violations','safety_reviews','safety_review_notes'
  ] loop
    execute format(
      'create trigger audit_row_change after insert or update or delete on public.%I '
      'for each row execute function app.audit_row_change()', t);
  end loop;
end
$$;
