-- TruckPilot AI — Phase 2: latest equipment status reason, visible to dispatchers
-- Contract: docs/ARCHITECTURE_PLAN.md §7 PHASE 2 (fleet status changes)
--
-- The reason for a status change was only kept in audit_logs (context.reason),
-- which dispatchers cannot read. The latest reason and when the status changed
-- now live on the row itself, so every staff role sees them under the existing
-- table RLS (staff read; admin/dispatcher write). Audit events are unchanged.

alter table public.trucks
  add column status_reason text check (char_length(status_reason) <= 500),
  add column status_changed_at timestamptz;
comment on column public.trucks.status_reason is 'Reason given for the latest status change (≤ 500 chars). History stays in audit_logs.';
comment on column public.trucks.status_changed_at is 'When the latest status change with a reason was made.';

alter table public.trailers
  add column status_reason text check (char_length(status_reason) <= 500),
  add column status_changed_at timestamptz;
comment on column public.trailers.status_reason is 'Reason given for the latest status change (≤ 500 chars). History stays in audit_logs.';
comment on column public.trailers.status_changed_at is 'When the latest status change with a reason was made.';
