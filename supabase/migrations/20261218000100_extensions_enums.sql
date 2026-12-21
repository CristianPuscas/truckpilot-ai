-- TruckPilot AI — 000100: extensions and enums
-- Schema contract: docs/ARCHITECTURE_PLAN.md §2.0, §2.1

create extension if not exists citext with schema extensions;
create extension if not exists pg_trgm with schema extensions;
create extension if not exists btree_gist with schema extensions;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.app_role                 as enum ('admin','dispatcher','safety');
create type public.duty_status              as enum ('off_duty','sleeper_berth','driving','on_duty_not_driving');
create type public.duty_event_kind          as enum ('status_change','void');
create type public.duty_event_origin        as enum ('manual','eld_import','correction');
create type public.special_driving_category as enum ('none','personal_conveyance','yard_move');
create type public.correction_kind          as enum ('edit','insert','void');
create type public.approval_status          as enum ('pending','approved','rejected','cancelled');
create type public.employment_status        as enum ('active','on_leave','inactive','terminated');
create type public.cdl_class                as enum ('A','B','C');
create type public.equipment_status         as enum ('active','in_shop','out_of_service','retired');
create type public.trailer_type             as enum ('dry_van','reefer','flatbed','step_deck','tanker','container','other');
create type public.load_status              as enum ('available','assigned','dispatched','picked_up','in_transit','delivered','cancelled');
create type public.document_type            as enum ('bol','pod','rate_confirmation','cdl','medical_card','insurance','inspection_report','registration','other');
create type public.document_review_status   as enum ('pending','approved','rejected');
create type public.violation_rule           as enum ('hos_11_hour_driving','hos_14_hour_window','hos_30_min_break','hos_60_7_cycle','hos_70_8_cycle','missing_log','form_and_manner','cdl_expired','medical_card_expired','other');
create type public.violation_severity       as enum ('low','medium','high','critical');
create type public.violation_status         as enum ('open','under_review','confirmed','dismissed','resolved');
create type public.violation_source         as enum ('hos_engine','manual','roadside_inspection','audit');
create type public.safety_review_type       as enum ('log_review','violation_investigation','document_review','driver_compliance');
create type public.safety_review_status     as enum ('open','in_progress','closed');
create type public.safety_review_outcome    as enum ('no_action','coaching','written_warning','corrective_action','escalated');
create type public.hos_cycle_rule           as enum ('us_60_7','us_70_8');
create type public.hos_alert_level          as enum ('ok','warning','out_of_hours','violation');
create type public.notification_type        as enum ('hos_warning','hos_violation','document_expiring','cdl_expiring','correction_requested','correction_reviewed','load_status','safety_review_assigned','system');
create type public.notification_severity    as enum ('info','warning','critical');
