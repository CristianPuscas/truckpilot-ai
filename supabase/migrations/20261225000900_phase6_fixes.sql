-- TruckPilot AI — Phase 6 verification fixes
--
-- 1. public.document_analyses is written ONLY by the server (src/server/services/ai/
--    document-analysis.ts, service-role client) right after the model call. Signed-in
--    users could previously INSERT through the REST API and forge a "completed" analysis
--    that showed up as an AI suggestion, could be applied (audited as AI) and was fed back
--    to the model. Now: no INSERT grant/policy for authenticated; the requester is still
--    recorded (requested_by = the authorized caller) and must be an active admin /
--    dispatcher / safety user; rows stay append-only (update trigger unchanged).
-- 2. public.ai_messages is likewise written only by the server (src/server/services/ai/
--    assistant.ts, service-role writer after the caller's conversation ownership was
--    checked with their own session), so replayed history can't contain user-forged
--    assistant / tool_result content. Users keep SELECT and DELETE of their own rows.

-- --- 1. document_analyses ------------------------------------------------------------
drop policy if exists document_analyses_insert on public.document_analyses;
revoke insert on public.document_analyses from authenticated;
grant select, insert on public.document_analyses to service_role;

create or replace function app.prepare_document_analysis()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type public.document_type;
begin
  select d.document_type into v_type from public.documents d where d.id = new.document_id;
  if v_type is null then
    raise exception 'Document not found' using errcode = 'P0002';
  end if;
  new.document_type := v_type;
  new.created_at := now();
  if auth.uid() is not null then
    new.requested_by := auth.uid();
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.id = new.requested_by
      and p.is_active
      and p.role = any ('{admin,dispatcher,safety}'::public.app_role[])
  ) then
    raise exception 'The requester may not run AI document analysis' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function app.prepare_document_analysis() from public, anon, authenticated;

comment on table public.document_analyses is
  'Phase 6: append-only AI extraction history per document, written only by the server (service role) after a model call. Suggestions only; applying a value is a separate, audited human action on public.documents.';

-- --- 2. ai_messages ------------------------------------------------------------------
drop policy if exists ai_messages_insert on public.ai_messages;
revoke insert on public.ai_messages from authenticated;
grant select, insert on public.ai_messages to service_role;

comment on table public.ai_messages is
  'AI assistant messages (content blocks as sent/returned). Written only by the server (service role) for the caller''s own conversation; readable/deletable by the owner.';
