-- TruckPilot AI — 20261226000500: operations jobs (Phase 7, Vercel Cron)
--
-- Helpers for the scheduled jobs behind /api/cron/daily and /api/cron/hourly
-- (src/server/services/jobs/**). Every function here is SECURITY DEFINER with an
-- empty search_path and is executable by service_role ONLY (the cron route uses the
-- service-role client after checking CRON_SECRET). anon / authenticated get nothing.
--
--   ops_job_begin / ops_job_finish     run claim (overlap guard) + app.job_run_log history
--   ops_hos_recheck_candidates         drivers whose latest snapshot still shows engine
--                                      violations (held ones are only re-checked on a recompute)
--   ops_prune_hos_snapshots            bounded snapshot pruning (never violations / audit)
--   ops_orphan_storage_objects         documents-bucket objects with no documents row and
--                                      no live upload intent, older than >= 24 h (the job
--                                      deletes them through the Storage API, never in SQL)
--   ops_prune_ai_request_log           drops AI rate-limit rows older than the window
--
-- Also: index on violations.hos_calculation_id (FK "on delete set null" lookups and the
-- prune's "referenced by a violation" check would otherwise scan violations per row).

-- ===========================================================================
-- Run history (app schema: not exposed through PostgREST; read via SQL editor)
-- ===========================================================================
create table if not exists app.job_run_log (
  id          bigint generated always as identity primary key,
  job         text not null check (job ~ '^[a-z0-9_:.-]{1,64}$'),
  status      text not null default 'running'
                check (status in ('running', 'ok', 'partial', 'failed', 'skipped')),
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  duration_ms integer check (duration_ms >= 0),
  details     jsonb not null default '{}'::jsonb
);
comment on table app.job_run_log is
  'Scheduled job runs (Phase 7 cron): one row per run with per-job results in details. Kept 90 days. No secrets or personal data.';
create index if not exists job_run_log_job_started_idx on app.job_run_log (job, started_at desc);
revoke all on table app.job_run_log from public, anon, authenticated, service_role;

-- ===========================================================================
-- ops_job_begin(job, min_interval_seconds) → {claimed, run_id}
--   Claims app.job_runs[job] when its last claim is at least p_min_interval_seconds old
--   (floor 60 s), so overlapping or retried deliveries of the same schedule do nothing.
--   Runs left 'running' for more than 1 hour (timed-out function) are closed as failed.
-- ===========================================================================
create or replace function public.ops_job_begin(p_job text, p_min_interval_seconds integer default 300)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_interval integer := least(greatest(coalesce(p_min_interval_seconds, 300), 60), 86400);
  v_claimed  boolean;
  v_run_id   bigint;
begin
  if p_job is null or p_job !~ '^[a-z0-9_:.-]{1,64}$' then
    raise exception 'Invalid job name' using errcode = '22023';
  end if;

  update app.job_run_log
     set status = 'failed', finished_at = now(),
         details = details || jsonb_build_object('error', 'run did not finish (timed out or crashed)')
   where job = p_job and status = 'running' and started_at < now() - interval '1 hour';

  insert into app.job_runs as j (job, last_run_at)
  values (p_job, now())
  on conflict (job) do update set last_run_at = excluded.last_run_at
    where j.last_run_at <= now() - make_interval(secs => v_interval)
  returning true into v_claimed;

  if not coalesce(v_claimed, false) then
    insert into app.job_run_log (job, status, finished_at, duration_ms, details)
    values (p_job, 'skipped', now(), 0, jsonb_build_object('reason', 'claimed by a recent run'))
    returning id into v_run_id;
    return jsonb_build_object('claimed', false, 'run_id', v_run_id);
  end if;

  insert into app.job_run_log (job) values (p_job) returning id into v_run_id;
  return jsonb_build_object('claimed', true, 'run_id', v_run_id);
end
$$;
comment on function public.ops_job_begin(text, integer) is
  'Cron run claim (service_role only). Returns {claimed, run_id}; an unclaimed call records a skipped run.';
revoke all on function public.ops_job_begin(text, integer) from public, anon, authenticated;
grant execute on function public.ops_job_begin(text, integer) to service_role;

create or replace function public.ops_job_finish(p_run_id bigint, p_status text, p_details jsonb default '{}'::jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_status is null or p_status not in ('ok', 'partial', 'failed') then
    raise exception 'Invalid run status' using errcode = '22023';
  end if;
  update app.job_run_log
     set status = p_status,
         finished_at = now(),
         duration_ms = greatest(0, (extract(epoch from (now() - started_at)) * 1000)::integer),
         details = coalesce(p_details, '{}'::jsonb)
   where id = p_run_id and status = 'running';

  -- Retention: 90 days of history (bounded).
  delete from app.job_run_log
   where id in (select id from app.job_run_log
                 where started_at < now() - interval '90 days'
                 order by id limit 1000);
end
$$;
comment on function public.ops_job_finish(bigint, text, jsonb) is
  'Closes a cron run (service_role only) and keeps 90 days of history.';
revoke all on function public.ops_job_finish(bigint, text, jsonb) from public, anon, authenticated;
grant execute on function public.ops_job_finish(bigint, text, jsonb) to service_role;

-- ===========================================================================
-- HOS: drivers to re-check. Held violations (provisional, log recently changed,
-- log possibly incomplete — docs/HOS_ENGINE.md §7) are not stored; they are only
-- re-evaluated when the driver is recomputed. Candidates: active drivers whose LATEST
-- snapshot (computed in the last 9 days) still counts engine violations.
-- ===========================================================================
create or replace function public.ops_hos_recheck_candidates(p_limit integer default 200)
returns table (driver_id uuid, last_computed_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select d.id, h.computed_at
    from public.drivers d
    cross join lateral (
      select hc.computed_at, hc.violation_count
        from public.hos_calculations hc
       where hc.driver_id = d.id
       order by hc.computed_at desc
       limit 1
    ) h
   where d.employment_status = 'active'
     and h.violation_count > 0
     and h.computed_at > now() - interval '9 days'
   order by h.computed_at, d.id
   limit least(greatest(coalesce(p_limit, 200), 0), 1000)
$$;
comment on function public.ops_hos_recheck_candidates(integer) is
  'Active drivers whose latest HOS snapshot (last 9 days) has engine violations, oldest first (service_role only).';
revoke all on function public.ops_hos_recheck_candidates(integer) from public, anon, authenticated;
grant execute on function public.ops_hos_recheck_candidates(integer) to service_role;

-- ===========================================================================
-- Snapshot pruning. Deletes hos_calculations rows that are ALL of:
--   * older than p_keep_days (floor 7, default 30);
--   * alert_level 'ok', or older than p_keep_alert_days (default 400; never below
--     p_keep_days) — warning / out_of_hours / violation snapshots are the "near limits"
--     evidence behind report_hos_usage, so they are kept much longer;
--   * not the driver's latest snapshot;
--   * not referenced by any violations row (hos_calculation_id).
-- Never touches violations, audit_logs, duty events or notifications. Bounded by p_limit
-- (max 50 000) per call; the job calls it in a loop with a time budget.
-- ===========================================================================
create index if not exists violations_hos_calculation_idx
  on public.violations (hos_calculation_id) where hos_calculation_id is not null;

create or replace function public.ops_prune_hos_snapshots(
  p_keep_days       integer default 30,
  p_keep_alert_days integer default 400,
  p_limit           integer default 5000
)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_keep  integer := greatest(coalesce(p_keep_days, 30), 7);
  v_alert integer := greatest(coalesce(p_keep_alert_days, 400), greatest(coalesce(p_keep_days, 30), 7));
  v_limit integer := least(greatest(coalesce(p_limit, 5000), 1), 50000);
  v_n     integer;
begin
  with doomed as (
    select h.id
      from public.hos_calculations h
     where h.computed_at < now() - make_interval(days => v_keep)
       and (h.alert_level = 'ok' or h.computed_at < now() - make_interval(days => v_alert))
       and not exists (select 1 from public.violations v where v.hos_calculation_id = h.id)
       and exists (select 1 from public.hos_calculations n
                    where n.driver_id = h.driver_id and n.computed_at > h.computed_at)
     order by h.computed_at
     limit v_limit
       for update of h skip locked
  )
  delete from public.hos_calculations h
   using doomed
   where h.id = doomed.id;
  get diagnostics v_n = row_count;
  return v_n;
end
$$;
comment on function public.ops_prune_hos_snapshots(integer, integer, integer) is
  'Deletes old HOS snapshots (keeps each driver''s latest, the last p_keep_days, alert-level ones for p_keep_alert_days and any referenced by a violation). Service_role only; returns rows deleted.';
revoke all on function public.ops_prune_hos_snapshots(integer, integer, integer) from public, anon, authenticated;
grant execute on function public.ops_prune_hos_snapshots(integer, integer, integer) to service_role;

-- ===========================================================================
-- Orphan documents-bucket objects: no documents row with that storage_path, no live
-- (unexpired) upload intent for it, and created more than p_min_age_hours ago (floor
-- 24 h). Returns names only; the job removes them through the Storage API.
-- ===========================================================================
create or replace function public.ops_orphan_storage_objects(
  p_min_age_hours integer default 24,
  p_limit         integer default 200
)
returns table (name text, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select o.name, o.created_at
    from storage.objects o
   where o.bucket_id = 'documents'
     and o.created_at < now() - make_interval(hours => greatest(coalesce(p_min_age_hours, 24), 24))
     and not exists (select 1 from public.documents d where d.storage_path = o.name)
     and not exists (select 1 from public.document_upload_intents i
                      where i.storage_path = o.name and i.expires_at > now())
   order by o.created_at, o.name
   limit least(greatest(coalesce(p_limit, 200), 1), 1000)
$$;
comment on function public.ops_orphan_storage_objects(integer, integer) is
  'Documents-bucket objects older than >= 24 h with no documents row and no live upload intent (service_role only).';
revoke all on function public.ops_orphan_storage_objects(integer, integer) from public, anon, authenticated;
grant execute on function public.ops_orphan_storage_objects(integer, integer) to service_role;

-- ===========================================================================
-- AI rate-limit log pruning: ai_consume_request() only looks at the last hour and
-- prunes the caller's own rows; this removes everyone's rows past p_keep_hours
-- (floor 2, default 24). Bounded.
-- ===========================================================================
create or replace function public.ops_prune_ai_request_log(p_keep_hours integer default 24, p_limit integer default 10000)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  delete from public.ai_request_log
   where id in (select l.id from public.ai_request_log l
                 where l.created_at < now() - make_interval(hours => greatest(coalesce(p_keep_hours, 24), 2))
                 order by l.id
                 limit least(greatest(coalesce(p_limit, 10000), 1), 100000));
  get diagnostics v_n = row_count;
  return v_n;
end
$$;
comment on function public.ops_prune_ai_request_log(integer, integer) is
  'Deletes AI rate-limit rows older than p_keep_hours (>= 2). Service_role only; returns rows deleted.';
revoke all on function public.ops_prune_ai_request_log(integer, integer) from public, anon, authenticated;
grant execute on function public.ops_prune_ai_request_log(integer, integer) to service_role;
