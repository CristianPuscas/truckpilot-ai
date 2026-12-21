-- TruckPilot AI — Phase 2: one canonical form for CDL numbers
-- Contract: docs/ARCHITECTURE_PLAN.md §2.2 (drivers.cdl_number, unique per cdl_state)
--
-- CDL numbers are alphanumeric; spaces and hyphens are only how people type them.
-- The app (cdlNumberSchema) already removes spaces and hyphens and upper-cases.
-- The DB now does exactly the same in a BEFORE trigger, so `drivers_cdl_unique
-- (cdl_state, cdl_number)` also catches "QAVA-10001" vs "QAVA10001" for writes that
-- bypass the app (SQL, service role, imports), and a format check keeps it canonical.

create or replace function app.normalize_cdl_number()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.cdl_number is not null then
    new.cdl_number := upper(regexp_replace(new.cdl_number, '[[:space:]-]+', '', 'g'));
  end if;
  return new;
end $$;
comment on function app.normalize_cdl_number() is
  'BEFORE trigger: canonical CDL number (spaces and hyphens removed, upper-case). Mirrors cdlNumberSchema.';

-- Existing rows: refuse to merge silently if normalising would create duplicates.
do $$
declare v_dupes text;
begin
  select string_agg(cdl_state || ' ' || n, ', ') into v_dupes
  from (
    select cdl_state, upper(regexp_replace(cdl_number, '[[:space:]-]+', '', 'g')) as n
    from public.drivers
    group by 1, 2
    having count(*) > 1
  ) d;
  if v_dupes is not null then
    raise exception 'CDL normalisation would duplicate: %. Resolve these drivers first.', v_dupes;
  end if;
end $$;

update public.drivers
   set cdl_number = upper(regexp_replace(cdl_number, '[[:space:]-]+', '', 'g'))
 where cdl_number is distinct from upper(regexp_replace(cdl_number, '[[:space:]-]+', '', 'g'));

create trigger normalize_cdl_number before insert or update of cdl_number on public.drivers
  for each row execute function app.normalize_cdl_number();

alter table public.drivers
  add constraint drivers_cdl_number_format check (cdl_number ~ '^[A-Z0-9]{4,25}$');
