-- TruckPilot AI — 000700: documents, storage bucket + policies, v_compliance_expirations
-- Contract: docs/ARCHITECTURE_PLAN.md §2.2 (documents), §3.2, §3.6

-- ===========================================================================
-- documents (metadata; file lives in the private `documents` storage bucket)
-- ===========================================================================
create table public.documents (
  id             uuid primary key default gen_random_uuid(),
  document_type  public.document_type not null,
  title          text not null check (char_length(title) between 1 and 200),
  storage_bucket text not null default 'documents' check (storage_bucket = 'documents'),
  storage_path   text not null unique
                   check (storage_path ~ '^(drivers|loads|trucks|trailers|company)/[0-9a-f-]{36}/[0-9a-f-]{36}/[^/]+$'),
  file_name      text not null,
  mime_type      text not null check (mime_type in ('application/pdf','image/jpeg','image/png','image/webp')),
  size_bytes     bigint not null check (size_bytes > 0 and size_bytes <= 20971520),
  sha256         text,
  driver_id      uuid references public.drivers (id) on delete restrict,
  load_id        uuid references public.loads (id) on delete restrict,
  truck_id       uuid references public.trucks (id) on delete restrict,
  trailer_id     uuid references public.trailers (id) on delete restrict,
  issued_on      date,
  expires_on     date,
  review_status  public.document_review_status not null default 'pending',
  reviewed_by    uuid references public.profiles (id) on delete set null,
  reviewed_at    timestamptz,
  review_note    text,
  uploaded_by    uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  uploaded_at    timestamptz not null default now(),
  archived_at    timestamptz,
  notes          text,
  constraint documents_expiry_after_issue check (expires_on is null or issued_on is null or expires_on >= issued_on)
);
create index documents_driver_idx on public.documents (driver_id);
create index documents_load_idx on public.documents (load_id);
create index documents_truck_idx on public.documents (truck_id);
create index documents_trailer_idx on public.documents (trailer_id);
create index documents_type_idx on public.documents (document_type);
create index documents_expires_on_idx on public.documents (expires_on) where archived_at is null;
create index documents_uploaded_at_idx on public.documents (uploaded_at desc);

-- Review bookkeeping + immutable upload facts.
create or replace function app.guard_document_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.uploaded_by    := old.uploaded_by;
  new.uploaded_at    := old.uploaded_at;
  new.storage_bucket := old.storage_bucket;
  new.storage_path   := old.storage_path;

  if new.review_status is distinct from old.review_status then
    if new.review_status = 'pending' then
      new.reviewed_by := null;
      new.reviewed_at := null;
    else
      new.reviewed_by := coalesce(auth.uid(), new.reviewed_by);
      new.reviewed_at := now();
    end if;
  end if;
  return new;
end
$$;

create trigger guard_document_update before update on public.documents
  for each row execute function app.guard_document_update();

-- ===========================================================================
-- RLS (§3.2)
-- ===========================================================================
select app.lock_down_table('public.documents');
create policy documents_select on public.documents for select to authenticated
  using ((select app.is_staff()));
create policy documents_insert on public.documents for insert to authenticated
  with check ((select app.is_staff()) and uploaded_by = (select auth.uid()));
create policy documents_update_admin_safety on public.documents for update to authenticated
  using ((select app.has_role('{admin,safety}')))
  with check ((select app.has_role('{admin,safety}')));
create policy documents_update_dispatcher_own on public.documents for update to authenticated
  using ((select app.has_role('{dispatcher}')) and uploaded_by = (select auth.uid()) and review_status = 'pending')
  with check ((select app.has_role('{dispatcher}')) and uploaded_by = (select auth.uid()) and review_status = 'pending');
create policy documents_delete on public.documents for delete to authenticated
  using ((select app.has_role('{admin}')));

-- ===========================================================================
-- Storage (§3.6): private bucket, staff read/upload, admin delete, no update
-- Path: {drivers|loads|trucks|trailers|company}/{entity_uuid}/{document_uuid}/{file}
-- ===========================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documents', 'documents', false, 20971520,
        array['application/pdf','image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

create policy docs_read on storage.objects for select to authenticated
  using (bucket_id = 'documents' and (select app.is_staff()));
create policy docs_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'documents'
    and (select app.is_staff())
    and (storage.foldername(name))[1] in ('drivers','loads','trucks','trailers','company')
  );
create policy docs_delete on storage.objects for delete to authenticated
  using (bucket_id = 'documents' and (select app.has_role('{admin}')));
-- No UPDATE policy: objects are immutable; replacing = new upload + new documents row.

-- ===========================================================================
-- v_compliance_expirations
--   state: expired (days_remaining < 0), expiring (<= threshold), valid
--   thresholds: CDL → cdl_expiry_alert_days; everything else → doc_expiry_alert_days
--   "today" = current date in company_settings.home_terminal_timezone
--   Only current subjects: drivers not inactive/terminated, equipment not retired,
--   documents not archived. Driver CDL/medical-card documents and truck/trailer
--   registration/inspection documents are not listed separately: those expiries are
--   tracked on drivers/trucks/trailers (avoids double counting).
-- ===========================================================================
create view public.v_compliance_expirations
with (security_invoker = true) as
with cfg as (
  select (now() at time zone coalesce(s.home_terminal_timezone, 'America/Chicago'))::date as today,
         coalesce(s.doc_expiry_alert_days, 30) as doc_days,
         coalesce(s.cdl_expiry_alert_days, 60) as cdl_days,
         s.company_name
    from (select 1) one
    left join public.company_settings s on s.id = 1
),
items as (
  select 'driver'::text as subject_type, d.id as subject_id, d.full_name as subject_label,
         'CDL'::text as item, d.cdl_expires_on as expires_on, null::uuid as document_id, 'cdl'::text as threshold_kind
    from public.drivers d
   where d.employment_status in ('active','on_leave')
  union all
  select 'driver', d.id, d.full_name, 'Medical card', d.medical_card_expires_on, null, 'doc'
    from public.drivers d
   where d.employment_status in ('active','on_leave') and d.medical_card_expires_on is not null
  union all
  select 'truck', t.id, t.unit_number, 'Registration', t.registration_expires_on, null, 'doc'
    from public.trucks t where t.status <> 'retired' and t.registration_expires_on is not null
  union all
  select 'truck', t.id, t.unit_number, 'Annual inspection', t.annual_inspection_due_on, null, 'doc'
    from public.trucks t where t.status <> 'retired' and t.annual_inspection_due_on is not null
  union all
  select 'trailer', t.id, t.unit_number, 'Registration', t.registration_expires_on, null, 'doc'
    from public.trailers t where t.status <> 'retired' and t.registration_expires_on is not null
  union all
  select 'trailer', t.id, t.unit_number, 'Annual inspection', t.annual_inspection_due_on, null, 'doc'
    from public.trailers t where t.status <> 'retired' and t.annual_inspection_due_on is not null
  union all
  select case when doc.driver_id is not null then 'driver'
              when doc.truck_id is not null then 'truck'
              when doc.trailer_id is not null then 'trailer'
              when doc.load_id is not null then 'load'
              else 'company' end,
         coalesce(doc.driver_id, doc.truck_id, doc.trailer_id, doc.load_id),
         coalesce(d.full_name, t.unit_number, tr.unit_number, l.load_number, (select c.company_name from cfg c)),
         doc.title, doc.expires_on, doc.id, 'doc'
    from public.documents doc
    left join public.drivers  d  on d.id  = doc.driver_id
    left join public.trucks   t  on t.id  = doc.truck_id
    left join public.trailers tr on tr.id = doc.trailer_id
    left join public.loads    l  on l.id  = doc.load_id
   where doc.archived_at is null and doc.expires_on is not null
     -- de-duplicate: these expiries are tracked canonically on the entity row above
     and not (doc.document_type in ('cdl','medical_card') and doc.driver_id is not null)
     and not (doc.document_type in ('registration','inspection_report')
              and (doc.truck_id is not null or doc.trailer_id is not null))
)
select i.subject_type,
       i.subject_id,
       i.subject_label,
       i.item,
       i.expires_on,
       (i.expires_on - c.today) as days_remaining,
       case when i.expires_on < c.today then 'expired'
            when (i.expires_on - c.today) <= case when i.threshold_kind = 'cdl' then c.cdl_days else c.doc_days end
              then 'expiring'
            else 'valid' end as state,
       i.document_id
  from items i cross join cfg c;
comment on view public.v_compliance_expirations is 'Expiring/expired compliance items. state: expired | expiring | valid. CDL uses cdl_expiry_alert_days, everything else doc_expiry_alert_days.';

select app.lock_down_view('public.v_compliance_expirations');
