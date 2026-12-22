-- TruckPilot AI — Phase 6 AI document analysis (docs/ARCHITECTURE_PLAN.md §7 PHASE 6)
--
-- public.document_analyses: append-only history of AI extractions for a document.
--   * The server (src/server/services/ai/document-analysis.ts) downloads the stored object
--     with the caller's session, asks Claude for structured output and inserts ONE row per
--     attempt (completed / refused / truncated / failed). Rows are never updated or deleted
--     by signed-in users; they disappear only with their document (admin delete, cascade).
--   * Read access mirrors public.documents (every staff user).
--   * Insert: staff with the `ai.use` roles (admin, dispatcher, safety), as themselves only.
--   * Suggested values are NOT facts: a human clicks "Apply" per field, which runs the normal
--     documents UPDATE (RLS: admin/safety, or a dispatcher's own pending upload) and is
--     audited as `document.ai_value_applied`. AI never writes to public.documents.

create type public.document_analysis_status as enum ('completed', 'refused', 'truncated', 'failed');

create table public.document_analyses (
  id             uuid primary key default gen_random_uuid(),
  document_id    uuid not null references public.documents (id) on delete cascade,
  document_type  public.document_type not null,
  status         public.document_analysis_status not null,
  model          text not null check (char_length(model) between 1 and 100),
  stop_reason    text check (stop_reason is null or char_length(stop_reason) <= 60),
  -- Normalized extraction (per-type schema, see src/lib/validation/document-analysis.ts).
  extracted      jsonb check (extracted is null or jsonb_typeof(extracted) = 'object'),
  error_code     text check (error_code is null or char_length(error_code) <= 60),
  error_message  text check (error_message is null or char_length(error_message) <= 500),
  -- sha256 of the analysed file (documents.sha256 at analysis time).
  file_sha256    text check (file_sha256 is null or file_sha256 ~ '^[0-9a-f]{64}$'),
  input_tokens   integer check (input_tokens is null or input_tokens >= 0),
  output_tokens  integer check (output_tokens is null or output_tokens >= 0),
  requested_by   uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  created_at     timestamptz not null default now(),
  constraint document_analyses_completed_has_data check (status <> 'completed' or extracted is not null)
);
create index document_analyses_document_idx on public.document_analyses (document_id, created_at desc);
create index document_analyses_requester_idx on public.document_analyses (requested_by, created_at desc);

comment on table public.document_analyses is
  'Phase 6: append-only AI extraction history per document. Suggestions only; applying a value is a separate, audited human action on public.documents.';

-- The type is copied from the document; requester and time are server-set.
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
  return new;
end
$$;
revoke all on function app.prepare_document_analysis() from public, anon, authenticated;

create trigger prepare_document_analysis before insert on public.document_analyses
  for each row execute function app.prepare_document_analysis();

-- Append-only, also for roles that bypass RLS (cascade from documents still works: it is a DELETE).
create or replace function app.forbid_document_analysis_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Document analyses are append-only' using errcode = '42501';
end
$$;
revoke all on function app.forbid_document_analysis_update() from public, anon, authenticated;

create trigger forbid_document_analysis_update before update on public.document_analyses
  for each row execute function app.forbid_document_analysis_update();

-- ===========================================================================
-- RLS: read like documents (staff); insert as yourself (admin, dispatcher, safety)
-- ===========================================================================
select app.lock_down_table('public.document_analyses');
revoke update, delete on public.document_analyses from authenticated;

create policy document_analyses_select on public.document_analyses for select to authenticated
  using ((select app.is_staff()));
create policy document_analyses_insert on public.document_analyses for insert to authenticated
  with check (
    (select app.has_role('{admin,dispatcher,safety}'))
    and requested_by = (select auth.uid())
    and exists (select 1 from public.documents d where d.id = document_id)
  );
