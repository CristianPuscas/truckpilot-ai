-- TruckPilot AI — Phase 4 verification fixes (dispatch integrity, documents insert path,
-- review-note rule, dashboard "completed loads" window).
-- Contract: docs/ARCHITECTURE_PLAN.md §2.2, §3.2, §3.6, §4.2, §7 PHASE 4.
--
-- Loads / assignments — the database, not only the RPCs, guarantees:
--   * a load is `available` or `cancelled` ⇔ it has NO open load_assignment, and
--     `assigned`..`delivered` ⇔ exactly one open assignment. Any transition to
--     available/cancelled (RPC or direct REST UPDATE) closes the open assignment
--     (unassigned_by/at = the actor), so an admin reopen never resurrects a stale one;
--     a deferred constraint trigger re-checks the pairing at commit for every
--     load_assignments write.
--   * a load_assignments row inserted by any path passes the same eligibility rules as
--     assign_load (load not delivered/cancelled; active driver; active co-driver that
--     differs; truck/trailer not out of service or retired); assigned_by / unassigned_by
--     are the signed-in actor and timestamps are server time.
--   * new loads start as `available` (other statuses are reached through transitions).
--   * loads are never deleted: the old admin DELETE policy could never take effect
--     (load_status_history is append-only and cascades from loads), so it is dropped and
--     DELETE is revoked. Loads are cancelled instead; history stays intact.
--
-- Documents:
--   * rows are created only by public.finalize_document_upload (SECURITY DEFINER): it
--     requires a live upload intent of the caller, the stored object with the declared
--     size, the type-vs-link rules and the path-vs-link scope. Direct INSERT is revoked.
--   * document type, links and file facts are immutable for signed-in users after insert;
--     only admin/safety may set review notes; a rejection needs a non-blank note.
--
-- Dashboard: completed_loads_30d counts loads delivered since the start of the local day
--   29 days ago (30 calendar days incl. today, company timezone) and returns that date as
--   completed_since, so the drill-down link (/loads?status=delivered&delivered_from=…)
--   lists exactly the counted loads.

-- ===========================================================================
-- 1. Loads: a transition to available / cancelled closes the open assignment
-- ===========================================================================
create or replace function app.close_load_assignment_on_release()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status in ('available','cancelled') and new.status is distinct from old.status then
    update public.load_assignments
       set unassigned_at = greatest(clock_timestamp(), assigned_at + interval '1 millisecond'),
           unassigned_by = coalesce(auth.uid(), unassigned_by)
     where load_id = new.id and unassigned_at is null;
  end if;
  return null;
end
$$;
revoke all on function app.close_load_assignment_on_release() from public, anon, authenticated;

create trigger close_load_assignment_on_release
  after update of status on public.loads
  for each row execute function app.close_load_assignment_on_release();

-- New loads always start as available (REST, server actions, RPCs alike).
create or replace function app.enforce_new_load_status()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status is distinct from 'available' then
    raise exception 'A new load starts as available (got %)', new.status using errcode = '23514';
  end if;
  if new.cancelled_reason is not null then
    raise exception 'A new load cannot carry a cancellation reason' using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger enforce_new_load_status before insert on public.loads
  for each row execute function app.enforce_new_load_status();

-- Loads are never deleted (see header). The policy could never succeed anyway.
drop policy if exists loads_delete on public.loads;
revoke delete on public.loads from authenticated;
comment on table public.loads is
  'Loads (§2.2). Never deleted: cancel instead (load_status_history is append-only and cascades from loads). Status changes go through change_load_status / assign_load / unassign_load; the transition and assignment triggers are the final word.';

-- ===========================================================================
-- 2. load_assignments: same eligibility rules as assign_load for every insert
-- ===========================================================================
create or replace function app.guard_load_assignment_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_status public.load_status;
  v_name   text;
  v_emp    public.employment_status;
  v_unit   text;
  v_eq     public.equipment_status;
begin
  select l.status into v_status from public.loads l where l.id = new.load_id;
  if not found then
    raise exception 'Load not found' using errcode = 'P0001';
  end if;
  if v_status = 'delivered' then
    raise exception 'A delivered load can''t be reassigned' using errcode = 'P0001';
  end if;
  if v_status = 'cancelled' then
    raise exception 'A cancelled load must be reopened before it can be assigned' using errcode = 'P0001';
  end if;
  if new.unassigned_at is not null then
    raise exception 'A new load assignment must be open' using errcode = '23514';
  end if;

  select d.full_name, d.employment_status into v_name, v_emp from public.drivers d where d.id = new.driver_id;
  if not found then
    raise exception 'Driver not found' using errcode = 'P0001';
  end if;
  if v_emp <> 'active' then
    raise exception '% is % and can''t be assigned to a load', v_name, replace(v_emp::text, '_', ' ')
      using errcode = 'P0001';
  end if;

  if new.co_driver_id is not null then
    if new.co_driver_id = new.driver_id then
      raise exception 'The co-driver must be a different driver' using errcode = 'P0001';
    end if;
    select d.full_name, d.employment_status into v_name, v_emp from public.drivers d where d.id = new.co_driver_id;
    if not found then
      raise exception 'Co-driver not found' using errcode = 'P0001';
    end if;
    if v_emp <> 'active' then
      raise exception 'Co-driver % is % and can''t be assigned', v_name, replace(v_emp::text, '_', ' ')
        using errcode = 'P0001';
    end if;
  end if;

  if new.truck_id is not null then
    select t.unit_number, t.status into v_unit, v_eq from public.trucks t where t.id = new.truck_id;
    if not found then
      raise exception 'Truck not found' using errcode = 'P0001';
    end if;
    if v_eq in ('out_of_service','retired') then
      raise exception 'Truck % is % and can''t be dispatched', v_unit, replace(v_eq::text, '_', ' ')
        using errcode = 'P0001';
    end if;
  end if;
  if new.trailer_id is not null then
    select t.unit_number, t.status into v_unit, v_eq from public.trailers t where t.id = new.trailer_id;
    if not found then
      raise exception 'Trailer not found' using errcode = 'P0001';
    end if;
    if v_eq in ('out_of_service','retired') then
      raise exception 'Trailer % is % and can''t be dispatched', v_unit, replace(v_eq::text, '_', ' ')
        using errcode = 'P0001';
    end if;
  end if;

  -- Signed-in callers cannot spoof the actor or back/forward-date the assignment.
  if auth.uid() is not null then
    new.assigned_by := auth.uid();
    if new.assigned_at is null
       or new.assigned_at < clock_timestamp() - interval '1 minute'
       or new.assigned_at > clock_timestamp() + interval '1 minute' then
      new.assigned_at := clock_timestamp();
    end if;
  end if;
  return new;
end
$$;
create trigger guard_load_assignment_insert before insert on public.load_assignments
  for each row execute function app.guard_load_assignment_insert();

-- Closing an assignment: the actor is the signed-in user, the time is server time.
create or replace function app.guard_load_assignment()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (to_jsonb(new) - array['unassigned_at','unassigned_by','note'])
     is distinct from (to_jsonb(old) - array['unassigned_at','unassigned_by','note']) then
    raise exception 'Only unassigned_at, unassigned_by and note can change on a load assignment'
      using errcode = '23514';
  end if;
  if old.unassigned_at is not null
     and (new.unassigned_at is distinct from old.unassigned_at or new.unassigned_by is distinct from old.unassigned_by) then
    raise exception 'A closed load assignment cannot be reopened or changed' using errcode = '23514';
  end if;
  if new.unassigned_at is not null and old.unassigned_at is null then
    if auth.uid() is not null then
      new.unassigned_by := auth.uid();
      new.unassigned_at := greatest(clock_timestamp(), old.assigned_at + interval '1 millisecond');
    elsif new.unassigned_by is null then
      new.unassigned_by := auth.uid();
    end if;
  end if;
  if new.unassigned_at is null and new.unassigned_by is not null then
    raise exception 'unassigned_by is set only when the assignment is closed' using errcode = '23514';
  end if;
  return new;
end
$$;

-- Status ⇔ open assignment, checked at commit (the RPCs insert/close the assignment and
-- change the status in one transaction, in either order).
create or replace function app.check_load_assignment_pairing()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status public.load_status;
  v_number text;
  v_open   integer;
begin
  select l.status, l.load_number into v_status, v_number from public.loads l where l.id = new.load_id;
  if not found then
    return null;
  end if;
  select count(*) into v_open from public.load_assignments a where a.load_id = new.load_id and a.unassigned_at is null;
  if v_status in ('available','cancelled') and v_open > 0 then
    raise exception 'Load % is % and can''t keep a driver assignment; use assign / unassign', v_number,
      app.load_status_text(v_status) using errcode = '23514';
  end if;
  if v_status not in ('available','cancelled') and v_open = 0 then
    raise exception 'Load % is % and needs its driver assignment; use assign / unassign', v_number,
      app.load_status_text(v_status) using errcode = '23514';
  end if;
  return null;
end
$$;
revoke all on function app.check_load_assignment_pairing() from public, anon, authenticated;

create constraint trigger check_load_assignment_pairing
  after insert or update on public.load_assignments
  deferrable initially deferred
  for each row execute function app.check_load_assignment_pairing();

-- Existing data: close stray open assignments on available/cancelled loads.
update public.load_assignments a
   set unassigned_at = greatest(clock_timestamp(), a.assigned_at + interval '1 millisecond')
  from public.loads l
 where l.id = a.load_id and a.unassigned_at is null and l.status in ('available','cancelled');

-- ===========================================================================
-- 3. Documents: insert only through finalize_document_upload
-- ===========================================================================
-- Which link a document type requires (mirror of requiredLinkMessage in
-- src/lib/validation/documents.ts). NULL = fine.
create or replace function app.document_link_issue(
  p_type public.document_type, p_driver uuid, p_load uuid, p_truck uuid, p_trailer uuid)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_type in ('cdl','medical_card') and p_driver is null then 'Link the document to a driver'
    when p_type in ('bol','pod','rate_confirmation') and p_load is null then 'Link the document to a load'
    when p_type in ('registration','inspection_report') and p_truck is null and p_trailer is null
      then 'Link the document to a truck or trailer'
  end
$$;

-- '{scope}/{entity}' folder a document's storage path must start with (mirror of
-- storageScopeFor in src/lib/validation/documents.ts).
create or replace function app.document_storage_prefix(
  p_type public.document_type, p_driver uuid, p_load uuid, p_truck uuid, p_trailer uuid)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_type in ('bol','pod','rate_confirmation') then
      coalesce('loads/' || p_load, 'drivers/' || p_driver, 'trucks/' || p_truck, 'trailers/' || p_trailer)
    when p_type in ('registration','inspection_report') then
      coalesce('trucks/' || p_truck, 'trailers/' || p_trailer, 'drivers/' || p_driver, 'loads/' || p_load)
    else
      coalesce('drivers/' || p_driver, 'loads/' || p_load, 'trucks/' || p_truck, 'trailers/' || p_trailer)
  end
$$;

create or replace function public.finalize_document_upload(p_intent_id uuid, p_sha256 text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_intent public.document_upload_intents;
  v_size   bigint;
  v_issue  text;
  v_prefix text;
begin
  if v_uid is null or not app.has_role('{admin,dispatcher,safety}') then
    raise exception 'Not authorized to upload documents' using errcode = '42501';
  end if;
  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid file checksum' using errcode = '22023';
  end if;

  select * into v_intent from public.document_upload_intents i
   where i.id = p_intent_id and i.created_by = v_uid
   for update;
  if not found then
    -- Finalized already by this user (double submit): idempotent.
    if exists (select 1 from public.documents d where d.id = p_intent_id and d.uploaded_by = v_uid) then
      return p_intent_id;
    end if;
    raise exception 'This upload has expired or was already finished' using errcode = 'P0002';
  end if;
  if v_intent.expires_at <= now() then
    raise exception 'The upload took too long and expired' using errcode = 'P0001';
  end if;

  select coalesce((o.metadata ->> 'size')::bigint, (o.metadata ->> 'contentLength')::bigint)
    into v_size
    from storage.objects o
   where o.bucket_id = 'documents' and o.name = v_intent.storage_path;
  if not found then
    raise exception 'The file didn''t reach storage' using errcode = 'P0002';
  end if;
  if v_size is distinct from v_intent.size_bytes then
    raise exception 'The stored file size doesn''t match the selected file' using errcode = '22023';
  end if;

  v_issue := app.document_link_issue(v_intent.document_type, v_intent.driver_id, v_intent.load_id,
                                     v_intent.truck_id, v_intent.trailer_id);
  if v_issue is not null then
    raise exception '%', v_issue using errcode = '22023';
  end if;
  v_prefix := coalesce(app.document_storage_prefix(v_intent.document_type, v_intent.driver_id, v_intent.load_id,
                                                   v_intent.truck_id, v_intent.trailer_id),
                       'company/00000000-0000-0000-0000-000000000000');
  if split_part(v_intent.storage_path, '/', 1) || '/' || split_part(v_intent.storage_path, '/', 2) <> v_prefix then
    raise exception 'The storage path doesn''t match the document''s links' using errcode = '22023';
  end if;

  insert into public.documents (id, document_type, title, storage_bucket, storage_path, file_name, mime_type,
                                size_bytes, sha256, driver_id, load_id, truck_id, trailer_id, issued_on,
                                expires_on, notes, uploaded_by, uploaded_at)
  values (v_intent.id, v_intent.document_type, v_intent.title, 'documents', v_intent.storage_path,
          v_intent.file_name, v_intent.mime_type, v_intent.size_bytes, p_sha256, v_intent.driver_id,
          v_intent.load_id, v_intent.truck_id, v_intent.trailer_id, v_intent.issued_on, v_intent.expires_on,
          v_intent.notes, v_uid, now());
  delete from public.document_upload_intents where id = v_intent.id;
  return v_intent.id;
end
$$;
comment on function public.finalize_document_upload(uuid, text) is
  'The only way a signed-in user creates a documents row (§3.6): live upload intent of the caller + stored object of the declared size + type/link and path/link rules; deletes the intent. The server action checks the bytes (magic, sha256) before calling it.';
revoke all on function public.finalize_document_upload(uuid, text) from public, anon;
grant execute on function public.finalize_document_upload(uuid, text) to authenticated, service_role;

drop policy if exists documents_insert on public.documents;
revoke insert on public.documents from authenticated;

-- Upload facts, type and links are fixed once the document exists; review notes are the
-- reviewers' (admin, safety). Service-side maintenance (no JWT) is not restricted.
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

  if auth.uid() is not null then
    if new.document_type is distinct from old.document_type
       or new.driver_id is distinct from old.driver_id
       or new.load_id is distinct from old.load_id
       or new.truck_id is distinct from old.truck_id
       or new.trailer_id is distinct from old.trailer_id
       or new.file_name is distinct from old.file_name
       or new.mime_type is distinct from old.mime_type
       or new.size_bytes is distinct from old.size_bytes
       or new.sha256 is distinct from old.sha256 then
      raise exception 'A document''s type, links and file can''t be changed; upload it again instead'
        using errcode = '42501';
    end if;
    if (new.review_note is distinct from old.review_note or new.review_status is distinct from old.review_status)
       and not app.has_role('{admin,safety}') then
      raise exception 'Only admins and safety can review documents' using errcode = '42501';
    end if;
  end if;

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

-- A rejection always says why.
update public.documents set review_note = 'Rejected (no reason recorded)'
 where review_status = 'rejected' and (review_note is null or btrim(review_note) = '');
alter table public.documents
  add constraint documents_rejected_needs_note
  check (review_status <> 'rejected' or char_length(btrim(coalesce(review_note, ''))) > 0);

-- ===========================================================================
-- 4. Dashboard: completed loads by company-timezone days (+ the window start)
-- ===========================================================================
create or replace function public.get_dashboard_stats(p_scope text default 'all')
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_mine   boolean;
  v_engine boolean;
  v_result jsonb;
  v_tz     text := app.company_timezone();
  v_since  date;
  v_since_at timestamptz;
begin
  if p_scope is null or p_scope not in ('all','mine') then
    raise exception 'p_scope must be ''all'' or ''mine''' using errcode = '22023';
  end if;
  if not app.is_staff() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  v_mine := (p_scope = 'mine');
  -- "Last 30 days" = 30 local calendar days including today (company timezone).
  v_since := (now() at time zone v_tz)::date - 29;
  v_since_at := v_since::timestamp at time zone v_tz;

  -- The HOS engine is "active" once any snapshot exists (Phase 3+). Until then HOS
  -- warnings are UNKNOWN (null), never approximated in SQL.
  v_engine := exists (select 1 from public.hos_calculations);

  with drv as (
    select s.*
      from public.v_driver_current_status s
     where not v_mine or s.dispatcher_id = v_uid
  ),
  my_drivers as (
    select d.id from public.drivers d where not v_mine or d.dispatcher_id = v_uid
  ),
  lds as (
    select l.*
      from public.loads l
     where not v_mine
        or exists (select 1
                     from public.load_assignments a
                     join public.drivers d on d.id = a.driver_id
                    where a.load_id = l.id and a.unassigned_at is null and d.dispatcher_id = v_uid)
  ),
  driver_stats as (
    select count(*) filter (where employment_status <> 'terminated')                                     as total_drivers,
           count(*) filter (where employment_status = 'active')                                          as active_drivers,
           count(*) filter (where employment_status = 'active' and availability = 'available')           as available_drivers,
           count(*) filter (where employment_status = 'active' and activity_state in ('driving','on_duty')) as drivers_on_duty,
           count(*) filter (where employment_status = 'active' and activity_state = 'driving')            as drivers_driving,
           count(*) filter (where employment_status = 'active' and activity_state = 'on_duty')            as drivers_on_duty_not_driving,
           count(*) filter (where employment_status = 'active' and activity_state = 'sleeper')            as drivers_sleeper,
           count(*) filter (where employment_status = 'active' and activity_state = 'on_break')           as drivers_on_break,
           count(*) filter (where employment_status = 'active' and activity_state = 'off_duty')           as drivers_off_duty,
           count(*) filter (where employment_status = 'active' and activity_state = 'no_data')            as drivers_no_data,
           count(*) filter (where employment_status = 'active' and availability = 'on_load')             as drivers_on_load
      from drv
  ),
  hos as (
    select count(*) as hos_warnings
      from public.v_driver_hos_latest h
      join drv on drv.driver_id = h.driver_id and drv.employment_status = 'active'
     where h.alert_level in ('warning','out_of_hours','violation')
       and h.computed_at > now() - interval '30 minutes'
  ),
  load_stats as (
    select count(*) filter (where status in ('assigned','dispatched','picked_up','in_transit'))          as active_loads,
           count(*) filter (where status in ('picked_up','in_transit'))                                  as pending_deliveries,
           count(*) filter (where status in ('picked_up','in_transit') and delivery_at < now())          as overdue_deliveries,
           count(*) filter (where status = 'delivered' and actual_delivery_at >= v_since_at)             as completed_loads_30d,
           count(*) filter (where status = 'available')                                                  as unassigned_loads
      from lds
  )
  select jsonb_build_object(
           'scope',                       p_scope,
           'total_drivers',               ds.total_drivers,
           'active_drivers',              ds.active_drivers,
           'available_drivers',           ds.available_drivers,
           'drivers_on_duty',             ds.drivers_on_duty,
           'drivers_driving',             ds.drivers_driving,
           'drivers_on_duty_not_driving', ds.drivers_on_duty_not_driving,
           'drivers_sleeper',             ds.drivers_sleeper,
           'drivers_on_break',            ds.drivers_on_break,
           'drivers_off_duty',            ds.drivers_off_duty,
           'drivers_no_data',             ds.drivers_no_data,
           'drivers_on_load',             ds.drivers_on_load,
           'hos_engine_active',           v_engine,
           'hos_warnings',                case when v_engine then (select hos_warnings from hos) end,
           'active_loads',                ls.active_loads,
           'pending_deliveries',          ls.pending_deliveries,
           'overdue_deliveries',          ls.overdue_deliveries,
           'completed_loads_30d',         ls.completed_loads_30d,
           'completed_since',             v_since,
           'unassigned_loads',            ls.unassigned_loads,
           'open_violations',             (select count(*) from public.violations v
                                             where v.status in ('open','under_review')
                                               and v.driver_id in (select id from my_drivers)),
           'pending_corrections',         (select count(*) from public.duty_event_corrections c
                                             where c.status = 'pending'
                                               and c.driver_id in (select id from my_drivers)),
           'expiring_items',              (select count(*) from public.v_compliance_expirations x
                                             where x.state in ('expiring','expired')
                                               and (not v_mine or (x.subject_type = 'driver'
                                                    and x.subject_id in (select id from my_drivers)))),
           'expired_items',               (select count(*) from public.v_compliance_expirations x
                                             where x.state = 'expired'
                                               and (not v_mine or (x.subject_type = 'driver'
                                                    and x.subject_id in (select id from my_drivers)))),
           'duty_data_available',         exists (select 1 from public.duty_status_events),
           'generated_at',                now()
         )
    into v_result
    from driver_stats ds cross join load_stats ls;

  return v_result;
end
$$;
comment on function public.get_dashboard_stats(text) is 'Dashboard KPIs (ARCHITECTURE_PLAN §4.2). p_scope: all | mine (drivers.dispatcher_id = auth.uid(); loads via current assignment''s primary driver). hos_warnings is NULL while hos_engine_active = false. completed_loads_30d = delivered since completed_since (local day, company timezone; 30 days incl. today).';
revoke all on function public.get_dashboard_stats(text) from public, anon;
grant execute on function public.get_dashboard_stats(text) to authenticated, service_role;
