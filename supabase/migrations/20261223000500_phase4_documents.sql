-- TruckPilot AI — Phase 4 documents: signed-upload intents, tightened storage upload
-- policy, v_documents_list, and deduped expiry notifications.
-- Contract: docs/ARCHITECTURE_PLAN.md §2.2 (documents), §3.2, §3.6, §7 PHASE 4.
--
-- Upload flow (§3.6):
--   1. createDocumentUpload (server action) validates the metadata, picks the path
--      {scope}/{entity_uuid}/{document_uuid}/{file} and inserts a document_upload_intents
--      row for the caller, then asks Storage for a signed upload URL (Storage checks the
--      INSERT policy below, which only accepts a path the caller holds a live intent for).
--   2. The browser uploads straight to Storage with that URL (no file bytes through Next).
--   3. finalizeDocumentUpload downloads the object, checks size + magic bytes + sha256,
--      inserts the documents row (id = intent id) and deletes the intent.
--   Failures remove the object and the intent; expired intents are purged opportunistically.

-- ===========================================================================
-- document_upload_intents: server-issued upload slots (one per pending upload)
-- ===========================================================================
create table public.document_upload_intents (
  id             uuid primary key default gen_random_uuid(),   -- becomes documents.id
  storage_path   text not null unique
                   check (storage_path ~ '^(drivers|loads|trucks|trailers|company)/[0-9a-f-]{36}/[0-9a-f-]{36}/[^/]+$'),
  document_type  public.document_type not null,
  title          text not null check (char_length(title) between 1 and 200),
  file_name      text not null check (char_length(file_name) between 1 and 255),
  mime_type      text not null check (mime_type in ('application/pdf','image/jpeg','image/png','image/webp')),
  size_bytes     bigint not null check (size_bytes > 0 and size_bytes <= 20971520),
  driver_id      uuid references public.drivers (id) on delete cascade,
  load_id        uuid references public.loads (id) on delete cascade,
  truck_id       uuid references public.trucks (id) on delete cascade,
  trailer_id     uuid references public.trailers (id) on delete cascade,
  issued_on      date,
  expires_on     date,
  notes          text check (char_length(notes) <= 2000),
  created_by     uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null default (now() + interval '1 hour'),
  constraint document_upload_intents_expiry_after_issue
    check (expires_on is null or issued_on is null or expires_on >= issued_on),
  constraint document_upload_intents_window
    check (expires_at > created_at and expires_at <= created_at + interval '2 hours'),
  -- the id is the document uuid segment of the path
  constraint document_upload_intents_path_id
    check (split_part(storage_path, '/', 3) = id::text)
);
create index document_upload_intents_owner_idx on public.document_upload_intents (created_by, expires_at);
create index document_upload_intents_expires_idx on public.document_upload_intents (expires_at);
comment on table public.document_upload_intents is
  'Pending signed uploads (Phase 4). A row lets its creator upload exactly one object at storage_path until expires_at; finalizeDocumentUpload turns it into a documents row.';

-- The server clock owns the upload window: callers cannot back- or future-date an intent.
create or replace function app.prepare_document_upload_intent()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.created_at := now();
  new.expires_at := least(coalesce(new.expires_at, now() + interval '1 hour'), now() + interval '2 hours');
  if new.expires_at <= new.created_at then
    raise exception 'Upload window must end in the future' using errcode = '22023';
  end if;
  if auth.uid() is not null then
    new.created_by := auth.uid();
  end if;
  return new;
end
$$;
create trigger prepare_document_upload_intent before insert on public.document_upload_intents
  for each row execute function app.prepare_document_upload_intent();

select app.lock_down_table('public.document_upload_intents');
-- Own rows only; staff only. No UPDATE: an intent is immutable.
create policy document_upload_intents_select on public.document_upload_intents for select to authenticated
  using ((select app.is_staff()) and created_by = (select auth.uid()));
create policy document_upload_intents_insert on public.document_upload_intents for insert to authenticated
  with check ((select app.is_staff()) and created_by = (select auth.uid()));
create policy document_upload_intents_delete on public.document_upload_intents for delete to authenticated
  using ((select app.is_staff()) and created_by = (select auth.uid()));
revoke update on public.document_upload_intents from authenticated;

-- ===========================================================================
-- Storage: uploads only to a path the caller holds a live intent for
-- ===========================================================================
create or replace function app.has_pending_document_upload(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_staff()
     and exists (
       select 1 from public.document_upload_intents i
        where i.storage_path = p_name
          and i.created_by = (select auth.uid())
          and i.expires_at > now()
     )
$$;
revoke all on function app.has_pending_document_upload(text) from public, anon;
grant execute on function app.has_pending_document_upload(text) to authenticated;

drop policy if exists docs_insert on storage.objects;
create policy docs_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'documents'
    and (select app.is_staff())
    and (storage.foldername(name))[1] in ('drivers','loads','trucks','trailers','company')
    and name ~ '^(drivers|loads|trucks|trailers|company)/[0-9a-f-]{36}/[0-9a-f-]{36}/[^/]+$'
    and app.has_pending_document_upload(name)
  );
comment on policy docs_insert on storage.objects is
  'Staff may upload only to {scope}/{entity}/{document}/{file} paths issued to them by createDocumentUpload (live document_upload_intents row).';

-- ===========================================================================
-- v_documents_list: documents + display labels + expiry state (security invoker)
--   expiry_state: none | valid | expiring | expired, same rule as
--   src/domain/compliance/expiry.ts and v_compliance_expirations
--   (CDL documents use cdl_expiry_alert_days, everything else doc_expiry_alert_days;
--   "today" in company_settings.home_terminal_timezone).
-- ===========================================================================
create or replace view public.v_documents_list
with (security_invoker = true) as
with cfg as (
  select (now() at time zone app.company_timezone())::date as today,
         coalesce(s.doc_expiry_alert_days, 30) as doc_days,
         coalesce(s.cdl_expiry_alert_days, 60) as cdl_days
    from (select 1) one
    left join public.company_settings s on s.id = 1
)
select doc.id,
       doc.document_type,
       doc.title,
       doc.file_name,
       doc.mime_type,
       doc.size_bytes,
       doc.sha256,
       doc.storage_path,
       doc.driver_id,
       d.full_name     as driver_name,
       d.driver_code   as driver_code,
       doc.load_id,
       l.load_number   as load_number,
       doc.truck_id,
       t.unit_number   as truck_unit,
       doc.trailer_id,
       tr.unit_number  as trailer_unit,
       doc.issued_on,
       doc.expires_on,
       (doc.expires_on - c.today) as expiry_days_remaining,
       case when doc.expires_on is null then 'none'
            when doc.expires_on < c.today then 'expired'
            when (doc.expires_on - c.today)
                 <= case when doc.document_type = 'cdl' then c.cdl_days else c.doc_days end then 'expiring'
            else 'valid' end as expiry_state,
       doc.review_status,
       doc.reviewed_by,
       rp.full_name    as reviewer_name,
       doc.reviewed_at,
       doc.review_note,
       doc.uploaded_by,
       up.full_name    as uploader_name,
       doc.uploaded_at,
       doc.archived_at,
       doc.notes,
       lower(concat_ws(' ', doc.title, doc.file_name, d.full_name, d.driver_code, l.load_number,
                       t.unit_number, tr.unit_number, doc.notes)) as search_text
  from public.documents doc
  cross join cfg c
  left join public.drivers  d  on d.id  = doc.driver_id
  left join public.loads    l  on l.id  = doc.load_id
  left join public.trucks   t  on t.id  = doc.truck_id
  left join public.trailers tr on tr.id = doc.trailer_id
  left join public.profiles up on up.id = doc.uploaded_by
  left join public.profiles rp on rp.id = doc.reviewed_by;
comment on view public.v_documents_list is
  'Documents with linked-entity labels and expiry_state (none | valid | expiring | expired). Security invoker: documents RLS applies.';

select app.lock_down_view('public.v_documents_list');

-- ===========================================================================
-- Expiry notifications (until the Phase 7 cron): document_expiring / cdl_expiring
--   Source: v_compliance_expirations (the same view behind the dashboard's
--   expiring_items), state expiring|expired, at most 500 items per run.
--   Recipients: active admin + safety (app.notify_roles), deduped per recipient by
--   subject + expiry date + state, so an item notifies once when it starts expiring and
--   once more when it expires; renewing (a new date) re-arms it.
--   Throttled through app.job_runs (default every 15 min; staff callers >= 5 min).
-- ===========================================================================
create table if not exists app.job_runs (
  job         text primary key,
  last_run_at timestamptz not null
);
revoke all on table app.job_runs from public, anon, authenticated;

create or replace function public.sync_document_expiry_alerts(p_min_interval_minutes integer default 15)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_interval integer;
  v_claimed  boolean;
  v_items    integer := 0;
  v_created  integer := 0;
  r          record;
  v_type     public.notification_type;
  v_when     text;
  v_link     text;
begin
  if auth.uid() is not null and not app.is_staff() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  -- Signed-in callers cannot force a run more often than every 5 minutes.
  v_interval := least(greatest(coalesce(p_min_interval_minutes, 15),
                               case when auth.uid() is null then 0 else 5 end), 1440);

  insert into app.job_runs as j (job, last_run_at)
  values ('document_expiry_alerts', now())
  on conflict (job) do update set last_run_at = excluded.last_run_at
    where j.last_run_at <= now() - make_interval(mins => v_interval)
  returning true into v_claimed;
  if not coalesce(v_claimed, false) then
    return jsonb_build_object('ran', false, 'items', 0, 'created', 0);
  end if;

  for r in
    select x.subject_type, x.subject_id, x.subject_label, x.item, x.expires_on, x.days_remaining,
           x.state, x.document_id
      from public.v_compliance_expirations x
     where x.state in ('expiring', 'expired')
     order by x.expires_on, x.subject_label, x.item
     limit 500
  loop
    v_items := v_items + 1;
    v_type := case when r.subject_type = 'driver' and r.item = 'CDL' and r.document_id is null
                   then 'cdl_expiring' else 'document_expiring' end;
    v_when := case when r.days_remaining < -1 then 'expired ' || (-r.days_remaining) || ' days ago'
                   when r.days_remaining = -1 then 'expired yesterday'
                   when r.days_remaining = 0 then 'expires today'
                   when r.days_remaining = 1 then 'expires tomorrow'
                   else 'expires in ' || r.days_remaining || ' days' end;
    v_link := case
                when r.document_id is not null then '/documents?doc=' || r.document_id
                when r.subject_type = 'driver' then '/drivers/' || r.subject_id
                when r.subject_type = 'truck' then '/trucks/' || r.subject_id
                when r.subject_type = 'trailer' then '/trucks/trailers/' || r.subject_id
                else '/documents' end;
    v_created := v_created + app.notify_roles(
      array['admin','safety']::public.app_role[],
      v_type,
      case when r.state = 'expired' then 'critical' else 'warning' end::public.notification_severity,
      left(r.item || ' ' || v_when || ' — ' || coalesce(r.subject_label, 'Company'), 200),
      left(r.item || ' for ' || coalesce(r.subject_label, 'the company') || ' ' ||
           case when r.state = 'expired' then 'expired on ' else 'expires on ' end ||
           to_char(r.expires_on, 'Mon FMDD, YYYY') || '. Upload the renewed document and update the record.', 2000),
      v_link,
      case when r.document_id is not null then 'documents'
           when r.subject_type = 'driver' then 'drivers'
           when r.subject_type = 'truck' then 'trucks'
           when r.subject_type = 'trailer' then 'trailers'
           else null end,
      coalesce(r.document_id, r.subject_id),
      'doc_expiry:' || r.subject_type || ':' ||
        coalesce(r.document_id::text, coalesce(r.subject_id::text, 'company') || ':' || lower(r.item)) || ':' ||
        r.expires_on || ':' || r.state
    );
  end loop;

  return jsonb_build_object('ran', true, 'items', v_items, 'created', v_created);
end
$$;
comment on function public.sync_document_expiry_alerts(integer) is
  'Creates deduped document_expiring / cdl_expiring notifications for admin + safety from v_compliance_expirations (expiring | expired). Throttled; returns {ran, items, created}. Called on dashboard load until the Phase 7 cron.';
revoke all on function public.sync_document_expiry_alerts(integer) from public, anon;
grant execute on function public.sync_document_expiry_alerts(integer) to authenticated, service_role;
