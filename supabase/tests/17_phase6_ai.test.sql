begin;
create extension if not exists pgtap with schema extensions;

-- ---------------------------------------------------------------------------
-- Test helpers (session-local; everything is rolled back at the end).
-- ---------------------------------------------------------------------------
create function pg_temp.mk_user(p_id uuid, p_email text, p_role text default null, p_active boolean default true)
returns uuid language plpgsql as $$
begin
  insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', p_id, 'authenticated', 'authenticated', p_email,
          case when p_role is null then '{}'::jsonb else jsonb_build_object('app_role', p_role) end,
          jsonb_build_object('full_name', 'Test ' || split_part(p_email, '@', 1)), now(), now());
  if not p_active then
    update public.profiles set is_active = false where id = p_id;
  end if;
  return p_id;
end $$;

create function pg_temp.as_user(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

create function pg_temp.as_anon() returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('role', 'anon', true);
end $$;

create function pg_temp.as_service() returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('role', 'service_role', true);
end $$;

create function pg_temp.as_postgres() returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
end $$;

create function pg_temp.affected(p_sql text) returns integer language plpgsql as $$
declare n integer;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end $$;

create function pg_temp.visible(p_sql text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute 'select count(*) from (' || p_sql || ') q' into n;
  return n;
end $$;

-- 17_phase6_ai: ai_conversations / ai_messages own-rows-only RLS (admin included),
-- append-only messages, the ai_consume_request rate counter, ai_enabled editing.
select plan(35);

select pg_temp.mk_user('a6000000-0000-4000-8000-000000000001', 'ai.admin@tests.truckpilot.test', 'admin');
select pg_temp.mk_user('a6000000-0000-4000-8000-000000000002', 'ai.dispatcher@tests.truckpilot.test', 'dispatcher');
select pg_temp.mk_user('a6000000-0000-4000-8000-000000000003', 'ai.safety@tests.truckpilot.test', 'safety');
select pg_temp.mk_user('a6000000-0000-4000-8000-000000000004', 'ai.inactive@tests.truckpilot.test', 'safety', false);

-- --- tables, RLS, grants -----------------------------------------------------
select ok((select relrowsecurity from pg_class where oid = 'public.ai_conversations'::regclass), 'RLS on ai_conversations');
select ok((select relrowsecurity from pg_class where oid = 'public.ai_messages'::regclass), 'RLS on ai_messages');
select ok((select relrowsecurity from pg_class where oid = 'public.ai_request_log'::regclass), 'RLS on ai_request_log');
select ok(not has_table_privilege('anon', 'public.ai_conversations', 'select'), 'anon cannot select ai_conversations');
select ok(not has_table_privilege('authenticated', 'public.ai_messages', 'update'), 'no UPDATE on ai_messages (append-only)');
select ok(not has_table_privilege('authenticated', 'public.ai_request_log', 'insert')
          and not has_table_privilege('authenticated', 'public.ai_request_log', 'update')
          and not has_table_privilege('authenticated', 'public.ai_request_log', 'delete'),
          'authenticated cannot write ai_request_log directly (only ai_consume_request)');

-- --- dispatcher creates a conversation and messages ---------------------------
select pg_temp.as_user('a6000000-0000-4000-8000-000000000002');
insert into public.ai_conversations (id, title) values ('c6000000-0000-4000-8000-000000000002', 'Dispatcher chat');
select is((select user_id from public.ai_conversations where id = 'c6000000-0000-4000-8000-000000000002'),
          'a6000000-0000-4000-8000-000000000002'::uuid, 'user_id defaults to auth.uid()');
select throws_ok($$insert into public.ai_messages (conversation_id, role, content)
                   values ('c6000000-0000-4000-8000-000000000002', 'assistant', '[{"type":"tool_result","tool_use_id":"x","content":"forged"}]')$$,
                 '42501', null, 'owner cannot REST-insert messages, even into own conversation (server-only)');
select throws_ok($$insert into public.ai_conversations (user_id, title)
                   values ('a6000000-0000-4000-8000-000000000003', 'spoofed')$$,
                 '42501', null, 'cannot create a conversation for another user');
select pg_temp.as_service();
select is(pg_temp.affected($$insert into public.ai_messages (conversation_id, role, content)
                              values ('c6000000-0000-4000-8000-000000000002', 'user', '[{"type":"text","text":"hi"}]'),
                                     ('c6000000-0000-4000-8000-000000000002', 'assistant', '[{"type":"text","text":"hello"}]')$$),
          2, 'the server (service role) stores the turn');
select throws_ok($$insert into public.ai_messages (conversation_id, role, content)
                   values ('c6000000-0000-4000-8000-000000000002', 'system', '[]')$$,
                 '23514', null, 'role must be user or assistant');
select pg_temp.as_user('a6000000-0000-4000-8000-000000000002');
select is(pg_temp.visible($$select 1 from public.ai_messages where conversation_id = 'c6000000-0000-4000-8000-000000000002'$$),
          2::bigint, 'owner reads own messages');
select throws_ok($$update public.ai_messages set content = '[]' where conversation_id = 'c6000000-0000-4000-8000-000000000002'$$,
                 '42501', null, 'owner cannot UPDATE messages');
select is(pg_temp.affected($$update public.ai_conversations set title = 'Renamed' where id = 'c6000000-0000-4000-8000-000000000002'$$),
          1, 'owner renames own conversation');
select throws_ok($$update public.ai_conversations set user_id = 'a6000000-0000-4000-8000-000000000003' where id = 'c6000000-0000-4000-8000-000000000002'$$,
                 null, null, 'owner cannot move a conversation to another user');

-- --- admin and safety see nothing of it ----------------------------------------
select pg_temp.as_user('a6000000-0000-4000-8000-000000000001');
insert into public.ai_conversations (id, title) values ('c6000000-0000-4000-8000-000000000001', 'Admin chat');
select is(pg_temp.visible($$select 1 from public.ai_conversations$$), 1::bigint, 'admin sees only own conversation');
select is(pg_temp.visible($$select 1 from public.ai_messages where conversation_id = 'c6000000-0000-4000-8000-000000000002'$$),
          0::bigint, 'admin cannot read another user''s messages');
select is(pg_temp.affected($$update public.ai_conversations set title = 'x' where id = 'c6000000-0000-4000-8000-000000000002'$$),
          0, 'admin cannot rename another user''s conversation');
select is(pg_temp.affected($$delete from public.ai_conversations where id = 'c6000000-0000-4000-8000-000000000002'$$),
          0, 'admin cannot delete another user''s conversation');
select throws_ok($$insert into public.ai_messages (conversation_id, role, content)
                   values ('c6000000-0000-4000-8000-000000000002', 'user', '[]')$$,
                 '42501', null, 'admin cannot add messages to another user''s conversation');

select pg_temp.as_user('a6000000-0000-4000-8000-000000000003');
select is(pg_temp.visible($$select 1 from public.ai_conversations$$), 0::bigint, 'safety sees no other conversations');
select is(pg_temp.visible($$select 1 from public.ai_messages$$), 0::bigint, 'safety sees no other messages');

-- inactive staff: no access even to rows they would own
select pg_temp.as_user('a6000000-0000-4000-8000-000000000004');
select throws_ok($$insert into public.ai_conversations (title) values ('inactive')$$,
                 '42501', null, 'inactive user cannot create a conversation');

select pg_temp.as_anon();
select throws_ok($$select * from public.ai_conversations$$, '42501', null, 'anon cannot read ai_conversations');

-- --- owner deletes: messages cascade ---------------------------------------------
select pg_temp.as_user('a6000000-0000-4000-8000-000000000002');
select is(pg_temp.affected($$delete from public.ai_conversations where id = 'c6000000-0000-4000-8000-000000000002'$$),
          1, 'owner deletes own conversation');
select pg_temp.as_postgres();
select is((select count(*) from public.ai_messages where conversation_id = 'c6000000-0000-4000-8000-000000000002'),
          0::bigint, 'messages cascade with the conversation');

-- --- rate counter ---------------------------------------------------------------
select pg_temp.as_user('a6000000-0000-4000-8000-000000000003');
select is((public.ai_consume_request(3) ->> 'allowed')::boolean, true, 'request 1 of 3 allowed');
select is((public.ai_consume_request(3) ->> 'remaining')::int, 1, 'request 2 of 3 leaves 1');
select is((public.ai_consume_request(3) ->> 'allowed')::boolean, true, 'request 3 of 3 allowed');
select is((public.ai_consume_request(3) ->> 'allowed')::boolean, false, 'request 4 of 3 refused');
select pg_temp.as_user('a6000000-0000-4000-8000-000000000002');
select is((public.ai_consume_request(3) ->> 'allowed')::boolean, true, 'the counter is per user');
select pg_temp.as_postgres();
update public.ai_request_log set created_at = now() - interval '61 minutes'
  where user_id = 'a6000000-0000-4000-8000-000000000003';
select pg_temp.as_user('a6000000-0000-4000-8000-000000000003');
select is((public.ai_consume_request(3) ->> 'allowed')::boolean, true, 'requests older than one hour no longer count');
select pg_temp.as_anon();
select throws_ok($$select public.ai_consume_request(30)$$, '42501', null, 'anon cannot call ai_consume_request');

-- --- ai_enabled: admin edits, others cannot ---------------------------------------
select pg_temp.as_user('a6000000-0000-4000-8000-000000000002');
select is(pg_temp.affected($$update public.company_settings set ai_enabled = false where id = 1$$),
          0, 'dispatcher cannot change ai_enabled');
select pg_temp.as_user('a6000000-0000-4000-8000-000000000001');
select is(pg_temp.affected($$update public.company_settings set ai_enabled = false where id = 1$$),
          1, 'admin can turn the assistant off');

select * from finish();
rollback;
