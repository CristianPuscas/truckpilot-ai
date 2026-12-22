-- ===========================================================================
-- Phase 6 — AI assistant: conversations, messages, per-user rate counter.
-- (ARCHITECTURE_PLAN §2.2 ai_conversations / ai_messages, §3.2 RLS matrix,
--  §7 PHASE 6 "Persistence" and "Limits".)
--
-- Privacy choice: a chat belongs to the user who started it. Every role —
-- admin included — reads and writes ONLY its own conversations and messages.
-- Admin oversight is the `ai.query` audit event (tool names only, never
-- content), written by the app through log_audit_event().
--
-- No generic audit trigger on these tables (plan §3.5: not on ai_messages;
-- titles of private chats stay out of audit_logs as well).
-- company_settings.ai_enabled already exists (Phase 1) and is admin-editable
-- through the existing company_settings policies and Settings → Company.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- ai_conversations
-- ---------------------------------------------------------------------------
create table public.ai_conversations (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  title      text not null default 'New conversation' check (char_length(title) between 1 and 200),
  driver_id  uuid references public.drivers (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.ai_conversations is
  'AI assistant conversations. Own rows only (user_id = auth.uid()) for every role, admin included.';
create index ai_conversations_user_idx on public.ai_conversations (user_id, updated_at desc);
create index ai_conversations_driver_idx on public.ai_conversations (driver_id) where driver_id is not null;

create trigger ai_conversations_set_updated_at
  before update on public.ai_conversations
  for each row execute function app.set_updated_at();

-- user_id and created_at are immutable; only title / driver_id / updated_at change.
create or replace function app.guard_ai_conversation_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.user_id is distinct from old.user_id or new.created_at is distinct from old.created_at then
    raise exception 'ai_conversations.user_id and created_at are immutable' using errcode = '42501';
  end if;
  return new;
end
$$;
create trigger ai_conversations_guard_update
  before update on public.ai_conversations
  for each row execute function app.guard_ai_conversation_update();

alter table public.ai_conversations enable row level security;
revoke all on public.ai_conversations from anon, authenticated;
grant select, insert, update, delete on public.ai_conversations to authenticated;

create policy ai_conversations_select on public.ai_conversations for select to authenticated
  using (user_id = (select auth.uid()) and (select app.is_staff()));
create policy ai_conversations_insert on public.ai_conversations for insert to authenticated
  with check (user_id = (select auth.uid()) and (select app.is_staff()));
create policy ai_conversations_update on public.ai_conversations for update to authenticated
  using (user_id = (select auth.uid()) and (select app.is_staff()))
  with check (user_id = (select auth.uid()) and (select app.is_staff()));
create policy ai_conversations_delete on public.ai_conversations for delete to authenticated
  using (user_id = (select auth.uid()) and (select app.is_staff()));

-- ---------------------------------------------------------------------------
-- ai_messages (Anthropic content blocks exactly as sent / returned, so the
-- history replays byte-for-byte; append-only for users)
-- ---------------------------------------------------------------------------
create table public.ai_messages (
  id              bigint generated always as identity primary key,
  conversation_id uuid not null references public.ai_conversations (id) on delete cascade,
  role            text not null check (role in ('user', 'assistant')),
  content         jsonb not null check (jsonb_typeof(content) = 'array'),
  tool_calls      jsonb check (tool_calls is null or jsonb_typeof(tool_calls) = 'array'),
  model           text,
  input_tokens    int check (input_tokens is null or input_tokens >= 0),
  output_tokens   int check (output_tokens is null or output_tokens >= 0),
  stop_reason     text check (stop_reason is null or char_length(stop_reason) <= 60),
  created_at      timestamptz not null default now()
);
comment on table public.ai_messages is
  'AI assistant messages (content blocks as sent/returned). Readable/insertable only through the caller''s own conversation.';
comment on column public.ai_messages.stop_reason is
  'API stop_reason for assistant rows; error:<CODE> marks a failed turn that is never replayed to the model.';
create index ai_messages_conversation_idx on public.ai_messages (conversation_id, id);

alter table public.ai_messages enable row level security;
revoke all on public.ai_messages from anon, authenticated;
grant select, insert, delete on public.ai_messages to authenticated;
-- No UPDATE grant or policy: messages are append-only for users.

create or replace function app.owns_ai_conversation(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.ai_conversations c
    where c.id = p_conversation_id and c.user_id = (select auth.uid())
  ) and app.is_staff()
$$;
revoke all on function app.owns_ai_conversation(uuid) from public, anon;
grant execute on function app.owns_ai_conversation(uuid) to authenticated, service_role;

create policy ai_messages_select on public.ai_messages for select to authenticated
  using ((select app.owns_ai_conversation(conversation_id)));
create policy ai_messages_insert on public.ai_messages for insert to authenticated
  with check ((select app.owns_ai_conversation(conversation_id)));
create policy ai_messages_delete on public.ai_messages for delete to authenticated
  using ((select app.owns_ai_conversation(conversation_id)));

-- A new message bumps the conversation's updated_at (conversation list order).
create or replace function app.touch_ai_conversation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.ai_conversations set updated_at = now() where id = new.conversation_id;
  return null;
end
$$;
create trigger ai_messages_touch_conversation
  after insert on public.ai_messages
  for each row execute function app.touch_ai_conversation();

-- ---------------------------------------------------------------------------
-- Rate limit: sliding one-hour window per user (plan: 30 requests/user/hour).
-- Written only by public.ai_consume_request() (SECURITY DEFINER); no direct
-- access for any API role.
-- ---------------------------------------------------------------------------
create table public.ai_request_log (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);
comment on table public.ai_request_log is
  'AI assistant request counter (sliding 1-hour window). Written only by ai_consume_request(); users read only their own rows.';
create index ai_request_log_user_idx on public.ai_request_log (user_id, created_at desc);

alter table public.ai_request_log enable row level security;
revoke all on public.ai_request_log from public, anon, authenticated;
-- Users may read their own counter rows (nothing else); only the function writes.
grant select on public.ai_request_log to authenticated;
create policy ai_request_log_select on public.ai_request_log for select to authenticated
  using (user_id = (select auth.uid()) and (select app.is_staff()));

-- Consumes one request for auth.uid() if fewer than p_limit were made in the
-- last hour. Returns {allowed, limit, used, remaining, reset_at}.
create or replace function public.ai_consume_request(p_limit int default 30)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_limit  int := least(greatest(coalesce(p_limit, 30), 1), 1000);
  v_since  timestamptz := now() - interval '1 hour';
  v_used   int;
  v_oldest timestamptz;
begin
  if v_uid is null or not app.is_staff() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  -- Serialize concurrent requests of the same user (transaction-scoped).
  perform pg_advisory_xact_lock(hashtextextended('ai_consume_request:' || v_uid::text, 0));
  delete from public.ai_request_log where user_id = v_uid and created_at < now() - interval '1 day';
  select count(*), min(created_at) into v_used, v_oldest
    from public.ai_request_log where user_id = v_uid and created_at > v_since;
  if v_used >= v_limit then
    return jsonb_build_object('allowed', false, 'limit', v_limit, 'used', v_used, 'remaining', 0,
                              'reset_at', v_oldest + interval '1 hour');
  end if;
  insert into public.ai_request_log (user_id) values (v_uid);
  return jsonb_build_object('allowed', true, 'limit', v_limit, 'used', v_used + 1,
                            'remaining', v_limit - v_used - 1,
                            'reset_at', coalesce(v_oldest, now()) + interval '1 hour');
end
$$;
revoke all on function public.ai_consume_request(int) from public, anon;
grant execute on function public.ai_consume_request(int) to authenticated;
