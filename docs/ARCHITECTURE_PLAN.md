# TruckPilot AI: Architecture and Implementation Plan

> Status: v1.0, 2026-12-18. Target file: `docs/ARCHITECTURE_PLAN.md`
> Scope: this plan includes the product owner's scope change. TruckPilot AI is an **internal, single-company system**. Admins, dispatchers and Safety use it. Drivers are records only and never log in. There is no multi-tenancy and no public signup. Where this conflicts with `/home/user/TRUCKPILOT_SPEC.md`, this plan wins.
> Installed stack, checked in `/home/user/truckpilot-ai/package.json`: Next **16.5.3** (with `cacheComponents: true` and `partialPrefetching: true` already set in `next.config.ts`), React 19.3, Tailwind **v4.3**, Zod **v4**, `@supabase/ssr` 0.12, `@supabase/supabase-js` 2.120, `@anthropic-ai/sdk`, `date-fns` v4 + `@date-fns/tz`, Recharts 3, react-hook-form, Vitest 5, Supabase CLI 3.7.

---

## 0. Changes to the folder contract (please read first)

| # | Contract item | Change | Reason |
|---|---|---|---|
| C1 | `src/app/(auth)/signup` | **Removed** | There is no public signup. Admins create users. |
| C2 | `src/middleware.ts` | **Implement as `src/proxy.ts`** (exported function `proxy`) | Next 16 deprecated and renamed the `middleware` convention to `proxy` (`node_modules/next/dist/docs/app/api-reference/file-conventions/proxy.md`). The helper file keeps its contract name, `src/lib/supabase/middleware.ts` (`updateSession`). If the coordinator insists on `src/middleware.ts`, it still works but logs a deprecation warning. |
| C3 | `src/lib/supabase/` | **Add** `admin.ts` (service-role client, `import 'server-only'`) and `database.types.ts` (generated) | The service-role client is needed for user management and for HOS snapshot writes. |
| C4 | `src/server/` | **Add** `src/server/services/` | Server-only orchestration that is neither a plain read nor a form mutation: HOS recompute, notification fan-out, the AI tool loop, CSV builders. |
| C5 | `src/app/(auth)/` | **Add** `forgot-password/`, `set-password/`, `auth/confirm/route.ts` | Invite acceptance and password reset flows. |
| C6 | `src/app/api/assistant/route.ts` (Phase 6) | **Add** | Streaming chat endpoint, a route handler. |
| C7 | `src/components/shared/` | **Add** | Cross-feature components: StatCard, StatusBadge, DataTable, EmptyState and similar. |
| C8 | `scripts/` | **Add** `bootstrap-admin.ts`, `seed-demo-users.ts` | Bootstraps the first admin, because there is no signup. |

Everything else in the contract is unchanged.

---

## 1. Architecture overview

### 1.1 Layers (dependency direction runs downward only)

```
UI            src/app/**  (pages, layouts, loading/error)   src/components/**  (presentational + client interactivity)
                 │ calls                                       │ receives props only, NEVER imports src/server or supabase server clients
Server API    src/server/queries/*   (read, 'server-only')     src/server/actions/*  ('use server' mutations)
              src/server/services/*  (orchestration, 'server-only')
                 │ uses
Auth/DAL      src/lib/auth/*  (getCurrentStaff, requireRole, can)     src/lib/validation/* (zod, isomorphic)
                 │ uses
Data          src/lib/supabase/{server,client,admin,middleware}.ts  →  Supabase Postgres (RLS)  /  Storage
Pure domain   src/domain/hos/*, src/domain/loads/*, src/domain/compliance/*, src/domain/format/*   (NO I/O, NO Date.now(), NO env, NO supabase)
```

**Rules (enforce them in code review, and add an ESLint `no-restricted-imports` rule):**
1. `src/domain/**` must not import from `next`, `react`, `@supabase/*`, `src/server`, `src/lib/supabase`. It is pure TS, deterministic, and receives `now` as an argument.
2. `src/components/**` must not import `src/server/**`, `src/lib/supabase/server|admin`, or `@anthropic-ai/sdk`.
3. Every function in `src/server/queries` and `src/server/actions` starts with `await requireStaff()` or `await requireRole([...])`. RLS is the second, independent line of defense.
4. Only these files may import `src/lib/supabase/admin.ts`: `src/server/services/**`, `src/server/actions/users.ts`, and `scripts/**`. `admin.ts` starts with `import 'server-only'`.
5. Business rules live in `src/domain` and are mirrored in the DB only when integrity requires it (load status transitions, append-only, correction rules). When both exist, add a test that keeps them in sync.
6. Do not use `'use cache'` on any per-user or RLS data. All app data is request-time. Do not export `runtime` or `dynamic` route segment configs; Cache Components forbids `runtime`.

### 1.2 Request flow: authentication, session, role

```
Browser ──► src/proxy.ts
              └─ updateSession(request)  [src/lib/supabase/middleware.ts]
                   • createServerClient(@supabase/ssr) with request/response cookie adapters
                   • await supabase.auth.getClaims()  (verifies JWT; refreshes tokens → writes Set-Cookie)
                   • no claims & path not public → redirect /login?next=<path>
                   • claims & path is /login → redirect /dashboard
                   • claims.app_metadata.app_role may not open the path (rolesForPath in nav-config.ts)
                     → rewrite to /access-denied with HTTP 403, URL unchanged (document requests only;
                     HTTP-status layer: with Cache Components a page-level forbidden() streams after a 200 shell)
                   • NO database reads here (optimistic check only, per Next docs)
              matcher: all paths except _next/static, _next/image, favicon, images, /auth/confirm is public

Server Component / Server Action / Route Handler
   └─ getCurrentStaff()  [src/lib/auth/session.ts]   (React cache() → once per request)
         • supabase = await createClient()  [src/lib/supabase/server.ts, cookies() async]
         • const { data } = await supabase.auth.getClaims()  → userId (fallback getUser() if getClaims unavailable; NEVER trust getSession() server-side)
         • select id, email, full_name, role, is_active from profiles where id = userId   (RLS: own row readable)
         • returns StaffSession { userId, email, fullName, role } | null
   └─ requireStaff(): null → redirect('/login'); is_active=false → signOut + redirect('/login?error=inactive');
                      JWT app_metadata.must_change_password → redirect('/set-password?reason=temporary')
   └─ requireRole(roles): role ∉ roles → forbidden() if authInterrupts enabled, else redirect('/dashboard?error=forbidden')
   └─ queries/actions use the SAME request-scoped supabase client → PostgREST with user JWT → RLS evaluates app.is_staff()/app.has_role()
```

- **There is no tenant resolution.** The system has one company. Company-wide configuration is the singleton `company_settings` row, fetched with `getCompanySettings()` (React `cache()`).
- **Cache Components constraint:** `cookies()` and session reads must sit inside a `<Suspense>` boundary. `(app)/layout.tsx` must **not** top-level-await the session. It renders the static shell frame. The user-dependent parts (`<RoleAwareSidebarNav/>`, `<UserMenu/>`, `<NotificationsBell/>`) are async server components inside `<Suspense>` with skeleton fallbacks. Every module has a `loading.tsx` (route-level Suspense) and an `error.tsx`. Pages call `requireRole` themselves; never rely on the layout for authorization, because layouts don't re-render on navigation.
- **Client components** get the user through a `StaffProvider` (context over a promise unwrapped with `use()`, following the Next "auth with cache components" guide). They use `role` only for UI hiding, never for security.
- **Mutations:** `'use server'` action → `requireRole` → zod `safeParse` → supabase call (RLS) → map errors → `revalidatePath(...)` or `refresh()` → return `ActionResult<T>`.

```ts
// src/lib/utils/action-result.ts
export type ActionResult<T = void> =
  | { ok: true; data: T }
  | { ok: false; error: { code: 'VALIDATION' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT' | 'RULE' | 'UNKNOWN'; message: string; fieldErrors?: Record<string, string[]> } };
// Postgres error mapping (src/lib/utils/db-errors.ts): 23505→CONFLICT, 23503→CONFLICT ("in use"), 23514/22P02→VALIDATION,
// 42501→FORBIDDEN, P0001 (raise exception from triggers/RPCs)→RULE with the DB message, PGRST116→NOT_FOUND.
```

### 1.3 Environment variables

| Var | Where | Notes |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | client + server | |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (or legacy `NEXT_PUBLIC_SUPABASE_ANON_KEY`) | client + server | Respects RLS |
| `SUPABASE_SECRET_KEY` (or legacy `SUPABASE_SERVICE_ROLE_KEY`) | **server only** | Bypasses RLS. Used only in `src/lib/supabase/admin.ts`. Never prefix with `NEXT_PUBLIC_`. |
| `ANTHROPIC_API_KEY` | **server only** | Phase 6 |
| `APP_URL` | server | Used for invite and reset redirect URLs |
| `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD`, `BOOTSTRAP_ADMIN_NAME` | script only | `scripts/bootstrap-admin.ts` |

Validate with zod in `src/lib/utils/env.ts` (public vars) and `src/server/env.ts` (`server-only`, secrets). Commit `.env.example`. Never commit `.env.local`.

---

## 2. Database schema specification (the contract)

### 2.0 Conventions
- Schema `public` holds tables. Schema `app` holds helper functions and triggers; it is **not** exposed through PostgREST. Run `grant usage on schema app to authenticated`.
- PKs are `uuid default gen_random_uuid()`, except append-only logs, which use `bigint generated always as identity`.
- All timestamps are `timestamptz` (stored UTC). Calendar dates such as CDL expiry are `date`. Timezones are IANA strings, validated by trigger with `app.is_valid_timezone(text)` (lookup in `pg_timezone_names`).
- Money is `bigint` cents. Distances are `numeric(8,1)` miles.
- Every mutable table has `created_at timestamptz not null default now()`, `updated_at timestamptz not null default now()` (maintained by the `app.set_updated_at()` BEFORE UPDATE trigger), and `created_by uuid null references profiles(id) on delete set null`. Add `updated_by` where noted, filled by the `app.set_actor()` trigger from `auth.uid()`.
- Extensions: `citext`, `pg_trgm` (search), `btree_gist` (optional), and `pgtap` (tests only).
- State/province is `char(2)` with check `~ '^[A-Z]{2}$'`.
- The DB never uses `now()` inside CHECK constraints. Time-relative validation goes in triggers.

### 2.1 Enums

```sql
create type public.app_role               as enum ('admin','dispatcher','safety');
create type public.duty_status            as enum ('off_duty','sleeper_berth','driving','on_duty_not_driving');
create type public.duty_event_kind        as enum ('status_change','void');
create type public.duty_event_origin      as enum ('manual','eld_import','correction');
create type public.special_driving_category as enum ('none','personal_conveyance','yard_move');
create type public.correction_kind        as enum ('edit','insert','void');
create type public.approval_status        as enum ('pending','approved','rejected','cancelled');
create type public.employment_status      as enum ('active','on_leave','inactive','terminated');
create type public.cdl_class              as enum ('A','B','C');
create type public.equipment_status       as enum ('active','in_shop','out_of_service','retired');
create type public.trailer_type           as enum ('dry_van','reefer','flatbed','step_deck','tanker','container','other');
create type public.load_status            as enum ('available','assigned','dispatched','picked_up','in_transit','delivered','cancelled');
create type public.document_type          as enum ('bol','pod','rate_confirmation','cdl','medical_card','insurance','inspection_report','registration','other');
create type public.document_review_status as enum ('pending','approved','rejected');
create type public.violation_rule         as enum ('hos_11_hour_driving','hos_14_hour_window','hos_30_min_break','hos_60_7_cycle','hos_70_8_cycle','missing_log','form_and_manner','cdl_expired','medical_card_expired','other');
create type public.violation_severity     as enum ('low','medium','high','critical');
create type public.violation_status       as enum ('open','under_review','confirmed','dismissed','resolved');
create type public.violation_source       as enum ('hos_engine','manual','roadside_inspection','audit');
create type public.safety_review_type     as enum ('log_review','violation_investigation','document_review','driver_compliance');
create type public.safety_review_status   as enum ('open','in_progress','closed');
create type public.safety_review_outcome  as enum ('no_action','coaching','written_warning','corrective_action','escalated');
create type public.hos_cycle_rule         as enum ('us_60_7','us_70_8');
create type public.hos_alert_level        as enum ('ok','warning','out_of_hours','violation');
create type public.notification_type      as enum ('hos_warning','hos_violation','document_expiring','cdl_expiring','correction_requested','correction_reviewed','load_status','safety_review_assigned','system');
create type public.notification_severity  as enum ('info','warning','critical');
```

### 2.2 Tables

Notation: **NN** = not null. FK behaviors are explicit.

#### `profiles` (the spec's "users"; 1:1 with `auth.users`, staff only)
| column | type | null | default / constraint |
|---|---|---|---|
| id | uuid | NN | PK, FK `auth.users(id) on delete cascade` |
| email | citext | NN | unique |
| full_name | text | NN | check `char_length between 1 and 120` |
| phone | text | null | check `~ '^\+?[0-9 ()\-.]{7,20}$'` |
| role | app_role | NN | |
| is_active | boolean | NN | default `true` |
| deactivated_at | timestamptz | null | |
| last_sign_in_at | timestamptz | null | |
| created_at / updated_at / created_by | | | standard |

- Indexes: `(role) where is_active`.
- Triggers: `app.guard_profile_update` (see §3.4), audit, updated_at.
- Rows are created **only** by `app.handle_new_auth_user()` (AFTER INSERT on `auth.users`). An AFTER UPDATE OF email trigger on `auth.users` keeps `email` in sync.

#### `company_settings` (singleton)
| column | type | null | default / constraint |
|---|---|---|---|
| id | smallint | NN | PK, default 1, check `id = 1` |
| company_name | text | NN | check length 1..160 |
| usdot_number | text | null | check `~ '^[0-9]{1,8}$'` |
| mc_number | text | null | |
| home_terminal_timezone | text | NN | default `'America/Chicago'`, validated by trigger |
| home_terminal_address | text | null | |
| hos_cycle_rule | hos_cycle_rule | NN | default `'us_70_8'` |
| hos_day_start_time | time | NN | default `'00:00'` (carrier's 24-hour period start) |
| hos_split_sleeper_enabled | boolean | NN | default true |
| hos_restart_34_enabled | boolean | NN | default true |
| hos_adverse_driving_enabled | boolean | NN | default false |
| hos_short_haul_enabled | boolean | NN | default false (reserved; the engine reports it as not applied) |
| hos_big_day_16h_enabled | boolean | NN | default false (reserved; same) |
| hos_warn_drive_min | int | NN | default 60, check 0..660 |
| hos_warn_shift_min | int | NN | default 60, check 0..840 |
| hos_warn_break_min | int | NN | default 30, check 0..480 |
| hos_warn_cycle_min | int | NN | default 120, check 0..4200 |
| doc_expiry_alert_days | int | NN | default 30, check 1..365 |
| cdl_expiry_alert_days | int | NN | default 60, check 1..365 |
| require_independent_correction_review | boolean | NN | default true |
| planning_avg_speed_mph | numeric(4,1) | NN | default 50.0, check 20..70 (used only for load-feasibility **estimates**) |
| ai_enabled | boolean | NN | default true |
| updated_at, updated_by | | | |

The migration inserts the row: `insert ... values (1, 'Unconfigured Company', ...) on conflict do nothing`.

#### `drivers`
| column | type | null | default / constraint |
|---|---|---|---|
| id | uuid | NN | PK |
| driver_code | text | NN | unique; check `~ '^[A-Z0-9-]{2,20}$'` (spec "Driver ID") |
| full_name | text | NN | length 1..120 |
| phone | text | null | phone check as in profiles |
| email | citext | null | |
| cdl_number | text | NN | canonical: spaces/hyphens removed, upper-case (trigger `normalize_cdl_number`); `^[A-Z0-9]{4,25}$` |
| cdl_state | char(2) | NN | state check (spec "State" = CDL issuing state) |
| cdl_class | cdl_class | null | |
| cdl_expires_on | date | NN | |
| medical_card_expires_on | date | null | |
| employment_status | employment_status | NN | default `'active'` |
| hire_date | date | null | |
| termination_date | date | null | check `termination_date is null or hire_date is null or termination_date >= hire_date` |
| timezone | text | NN | default from settings (set by app), validated by trigger. Used as the driver's **home-terminal timezone** for HOS. |
| dispatcher_id | uuid | null | FK `profiles(id) on delete set null`. Drives the "My drivers" filter. |
| notes | text | null | length ≤ 2000 |
| created_at, updated_at, created_by, updated_by | | | |

- Unique `(cdl_state, cdl_number)`.
- Indexes: `(employment_status)`, `(dispatcher_id)`, `(cdl_expires_on)`, `(medical_card_expires_on)`, GIN trgm on `full_name`, btree on `driver_code`.
- Assigned truck, trailer and co-driver come from `driver_assignments`. "Company" is shown from `company_settings.company_name`.
- Deletion is soft: `employment_status in ('inactive','terminated')`. Hard delete is admin-only and is blocked by `ON DELETE RESTRICT` FKs once any history exists.

#### `trucks`
| column | type | null | default / constraint |
|---|---|---|---|
| id | uuid | NN | PK |
| unit_number | text | NN | unique, length 1..20 |
| vin | text | null | unique; check `~ '^[A-HJ-NPR-Z0-9]{17}$'` |
| make, model | text | null | |
| model_year | smallint | null | check 1980..2100 |
| license_plate | text | null | |
| plate_state | char(2) | null | |
| status | equipment_status | NN | default `'active'` |
| odometer_miles | int | null | check ≥ 0 |
| eld_device_serial | text | null | |
| annual_inspection_due_on | date | null | |
| registration_expires_on | date | null | |
| notes | text | null | |
| std timestamps / actors | | | |

Indexes: `(status)`, trgm on `unit_number`.

#### `trailers`
Same shape as `trucks`, plus `trailer_type trailer_type NN default 'dry_van'` and `length_ft smallint null check 10..60`. It has no `eld_device_serial` and no `odometer_miles`.

#### `driver_assignments` (driver ↔ truck ↔ trailer ↔ co-driver, effective-dated)
| column | type | null | default / constraint |
|---|---|---|---|
| id | uuid | NN | PK |
| driver_id | uuid | NN | FK `drivers on delete restrict` |
| co_driver_id | uuid | null | FK `drivers on delete restrict`; check `co_driver_id <> driver_id` |
| truck_id | uuid | null | FK `trucks on delete restrict` |
| trailer_id | uuid | null | FK `trailers on delete restrict` |
| effective_from | timestamptz | NN | default now() |
| effective_to | timestamptz | null | check `effective_to is null or effective_to > effective_from` |
| notes | text | null | |
| created_by, created_at, updated_at | | | |

- Check `truck_id is not null or trailer_id is not null or co_driver_id is not null`.
- Partial unique indexes `where effective_to is null` on `(driver_id)`, `(co_driver_id)`, `(truck_id)`, `(trailer_id)`.
- Trigger `app.guard_assignment`:
  - A driver may not be active as primary in one row and as co-driver in another.
  - On UPDATE, only `effective_to` and `notes` may change. Reassignment = close the row and insert a new one.
- View `v_driver_current_assignment` (security_invoker): driver_id, truck unit, trailer unit, co-driver name. It is unioned so that the co-driver also sees the truck.

#### `duty_status_events` (raw, **append-only**)
| column | type | null | default / constraint |
|---|---|---|---|
| id | uuid | NN | PK |
| driver_id | uuid | NN | FK `drivers on delete restrict` |
| kind | duty_event_kind | NN | default `'status_change'` |
| status | duty_status | null | check `(kind = 'void') = (status is null)` |
| started_at | timestamptz | NN | |
| origin | duty_event_origin | NN | |
| supersedes_event_id | uuid | null | FK `duty_status_events(id) on delete restrict`; check `supersedes_event_id is null or origin = 'correction'` |
| correction_id | uuid | null | FK `duty_event_corrections(id) on delete restrict`; check `(origin = 'correction') = (correction_id is not null)` |
| special_category | special_driving_category | NN | default `'none'`; check `special_category='none' or (special_category='personal_conveyance' and status='off_duty') or (special_category='yard_move' and status='on_duty_not_driving')` |
| adverse_driving | boolean | NN | default false; check `not adverse_driving or status = 'driving'` |
| location_text | text | null | length ≤ 200 |
| latitude | numeric(9,6) | null | check -90..90 |
| longitude | numeric(9,6) | null | check -180..180 |
| odometer_miles | int | null | ≥ 0 |
| engine_hours | numeric(8,1) | null | ≥ 0 |
| source_ref | text | null | ELD record id for import de-duplication |
| notes | text | null | length ≤ 500 |
| created_by | uuid | null | FK profiles set null, default `auth.uid()` |
| created_at | timestamptz | NN | default now() |

- Unique `(supersedes_event_id) where supersedes_event_id is not null`: an event is superseded at most once.
- Unique `(driver_id, source_ref) where source_ref is not null`.
- Index `(driver_id, started_at desc)`.
- Triggers:
  - BEFORE INSERT `app.validate_duty_event`: `started_at <= now() + interval '5 minutes'`. Origin `correction` is allowed only when `current_setting('app.applying_correction', true) = 'on'`, which is set only inside the review RPC.
  - BEFORE UPDATE/DELETE and BEFORE TRUNCATE: `app.prevent_mutation()`.
  - AFTER INSERT: audit.
- **Correction model.** Originals are never touched. The **new** row carries `supersedes_event_id`, so `superseded_by` is a derived value (see the history view).
- Views (all `with (security_invoker = true)`):
  - `v_duty_events_effective`: events with `kind='status_change'` and `not exists (select 1 from duty_status_events s where s.supersedes_event_id = e.id)`. **The HOS engine and every report read only this view.**
  - `v_duty_events_history`: all rows plus `superseded_by` (the left-joined superseding row id) and `is_effective`.

#### `duty_event_corrections`
| column | type | null | default / constraint |
|---|---|---|---|
| id | uuid | NN | PK |
| driver_id | uuid | NN | FK drivers restrict |
| kind | correction_kind | NN | |
| target_event_id | uuid | null | FK duty_status_events restrict; check `(kind = 'insert') = (target_event_id is null)` |
| original_snapshot | jsonb | null | filled by trigger from the target row ("original value") |
| proposed_status | duty_status | null | |
| proposed_started_at | timestamptz | null | |
| proposed_special_category | special_driving_category | null | |
| proposed_location_text | text | null | |
| proposed_notes | text | null | |
| reason | text | NN | check length 10..1000 |
| requested_by | uuid | NN | FK profiles restrict, default `auth.uid()` |
| requested_at | timestamptz | NN | default now() |
| status | approval_status | NN | default `'pending'` |
| reviewed_by | uuid | null | FK profiles restrict |
| reviewed_at | timestamptz | null | |
| review_note | text | null | length ≤ 1000 |
| applied_event_id | uuid | null | FK duty_status_events restrict |

- Checks:
  - `kind='void' or (proposed_status is not null and proposed_started_at is not null)`
  - `(status in ('approved','rejected')) = (reviewed_by is not null and reviewed_at is not null)`
  - `(status = 'approved') = (applied_event_id is not null)`
- Unique `(target_event_id) where status = 'pending'`.
- Indexes: `(status, requested_at desc)`, `(driver_id, requested_at desc)`.
- Triggers: BEFORE INSERT fills `original_snapshot` and checks that the target belongs to `driver_id` and is currently effective. Update is possible only through RPCs (no UPDATE policy).

#### `hos_calculations` (cached engine output; written only by the server with the service role)
| column | type | null | notes |
|---|---|---|---|
| id | uuid | NN | PK |
| driver_id | uuid | NN | FK drivers **on delete cascade** (derived data) |
| computed_at | timestamptz | NN | default now() |
| as_of | timestamptz | NN | the `now` passed to the engine |
| ruleset_version | text | NN | e.g. `us-property-2020.1` |
| input_hash | text | NN | sha256 of (effective events + config + ruleset version) |
| current_status | duty_status | null | |
| current_status_since | timestamptz | null | |
| can_drive | boolean | NN | |
| limiting_factor | text | null | check in (`drive`,`shift`,`break`,`cycle`) |
| alert_level | hos_alert_level | NN | |
| drive_remaining_min | int | NN | ≥ 0 |
| shift_remaining_min | int | NN | ≥ 0 |
| break_remaining_min | int | NN | ≥ 0 |
| cycle_remaining_min | int | NN | ≥ 0 |
| cycle_used_min | int | NN | ≥ 0 |
| shift_started_at | timestamptz | null | |
| shift_ends_at | timestamptz | null | |
| next_reset_at | timestamptz | null | completion of a 10-hour rest if the driver is resting or goes off now |
| restart_34_at | timestamptz | null | |
| violation_count | int | NN | default 0 |
| result | jsonb | NN | full `HosResult` |

- Unique `(driver_id, input_hash, as_of)`. Index `(driver_id, computed_at desc)`.
- View `v_driver_hos_latest` (security_invoker): `distinct on (driver_id) ... order by driver_id, computed_at desc`.
- Retention: keep 90 days. Prune with a scheduled job in Phase 7.

#### `loads`
| column | type | null | default / constraint |
|---|---|---|---|
| id | uuid | NN | PK |
| load_number | text | NN | unique; default `'TP-' || lpad(nextval('public.load_number_seq')::text, 6, '0')` |
| status | load_status | NN | default `'available'` |
| broker_name | text | NN | length 1..160 |
| broker_mc | text | null | |
| broker_reference | text | null | broker's load or confirmation number |
| pickup_facility | text | null | |
| pickup_address | text | NN | |
| pickup_city | text | NN | |
| pickup_state | char(2) | NN | |
| pickup_postal_code | text | null | |
| pickup_at | timestamptz | NN | scheduled |
| delivery_facility | text | null | |
| delivery_address | text | NN | |
| delivery_city | text | NN | |
| delivery_state | char(2) | NN | |
| delivery_postal_code | text | null | |
| delivery_at | timestamptz | NN | check `delivery_at > pickup_at` |
| actual_pickup_at | timestamptz | null | set by trigger on `picked_up` |
| actual_delivery_at | timestamptz | null | set by trigger on `delivered` |
| rate_cents | bigint | NN | check ≥ 0 |
| miles | numeric(8,1) | null | check > 0 (loaded miles) |
| deadhead_miles | numeric(8,1) | null | check ≥ 0 |
| commodity | text | null | |
| weight_lbs | int | null | check 0..200000 |
| equipment_type | trailer_type | null | |
| special_instructions | text | null | length ≤ 2000 |
| cancelled_reason | text | null | check `status <> 'cancelled' or cancelled_reason is not null` |
| created_at, updated_at, created_by, updated_by | | | |

- Indexes: `(status)`, `(pickup_at)`, `(delivery_at)`, `(status, delivery_at)`, `(actual_delivery_at)`, trgm on `load_number` and `broker_name`.
- Triggers:
  - `app.enforce_load_status_transition` (BEFORE UPDATE OF status). It mirrors `src/domain/loads/status.ts`.
  - `app.log_load_status` (AFTER INSERT OR UPDATE OF status, SECURITY DEFINER) inserts into `load_status_history`.
  - Audit.

**Allowed transitions** (the single source of truth is `src/domain/loads/status.ts`; the SQL mirrors it):

| from | to |
|---|---|
| available | assigned, cancelled |
| assigned | dispatched, available (unassign), cancelled |
| dispatched | picked_up, assigned, cancelled |
| picked_up | in_transit, delivered |
| in_transit | delivered |
| delivered | none (terminal) |
| cancelled | available (admin only) |

Statuses `assigned`, `dispatched`, `picked_up`, `in_transit` and `delivered` require an active `load_assignments` row; the trigger checks this.

#### `load_assignments`
| column | type | null | default / constraint |
|---|---|---|---|
| id | uuid | NN | PK |
| load_id | uuid | NN | FK loads **restrict** |
| driver_id | uuid | NN | FK drivers restrict |
| co_driver_id | uuid | null | FK drivers restrict; check `<> driver_id` |
| truck_id | uuid | null | FK trucks restrict |
| trailer_id | uuid | null | FK trailers restrict |
| assigned_at | timestamptz | NN | default now() |
| assigned_by | uuid | null | FK profiles set null, default auth.uid() |
| unassigned_at | timestamptz | null | check `> assigned_at` |
| unassigned_by | uuid | null | |
| note | text | null | |

- Unique `(load_id) where unassigned_at is null`.
- Indexes: `(driver_id) where unassigned_at is null`, `(truck_id) where unassigned_at is null`.
- Guard trigger: only `unassigned_at`, `unassigned_by` and `note` are updatable.
- View `v_loads_current` (security_invoker): loads plus the current assignment, driver name, truck and trailer unit, `rate_per_mile = rate_cents/100.0/nullif(miles,0)`.

#### `load_status_history` (append-only)
`id bigint identity PK`, `load_id uuid NN FK loads on delete cascade`, `from_status load_status null`, `to_status load_status NN`, `changed_at timestamptz NN default now()`, `changed_by uuid null FK profiles set null`, `note text null`.
Index `(load_id, changed_at)` and `(changed_at desc)`. Rows are written only by the trigger. Mutation is blocked by `app.prevent_mutation`.

#### `documents`
| column | type | null | default / constraint |
|---|---|---|---|
| id | uuid | NN | PK |
| document_type | document_type | NN | |
| title | text | NN | length 1..200 |
| storage_bucket | text | NN | default `'documents'`, check `= 'documents'` |
| storage_path | text | NN | unique; check `~ '^(drivers|loads|trucks|trailers|company)/[0-9a-f-]{36}/[0-9a-f-]{36}/[^/]+$'` |
| file_name | text | NN | |
| mime_type | text | NN | check in (`application/pdf`,`image/jpeg`,`image/png`,`image/webp`) |
| size_bytes | bigint | NN | check `> 0 and <= 20971520` |
| sha256 | text | null | |
| driver_id | uuid | null | FK drivers restrict |
| load_id | uuid | null | FK loads restrict |
| truck_id | uuid | null | FK trucks restrict |
| trailer_id | uuid | null | FK trailers restrict |
| issued_on | date | null | |
| expires_on | date | null | check `expires_on is null or issued_on is null or expires_on >= issued_on` |
| review_status | document_review_status | NN | default `'pending'` |
| reviewed_by | uuid | null | FK profiles set null |
| reviewed_at | timestamptz | null | |
| review_note | text | null | |
| uploaded_by | uuid | NN | FK profiles restrict, default auth.uid() |
| uploaded_at | timestamptz | NN | default now() |
| archived_at | timestamptz | null | soft delete |
| notes | text | null | |

- Indexes: `(driver_id)`, `(load_id)`, `(truck_id)`, `(trailer_id)`, `(document_type)`, `(expires_on) where archived_at is null`, `(uploaded_at desc)`.
- View `v_compliance_expirations` (security_invoker): a union of document expirations, driver CDL, driver medical card, truck registration and annual inspection. Columns: `subject_type, subject_id, subject_label, item, expires_on, days_remaining, state ('expired'|'expiring'|'valid')`, using the settings thresholds.

#### `document_analyses` (Phase 6; AI suggestions, never auto-applied)
`id uuid PK`, `document_id uuid NN FK documents on delete cascade`, `model text NN`, `status text NN check in ('succeeded','failed')`, `extracted jsonb NN default '{}'` (zod-validated shape), `summary text`, `confidence text check in ('low','medium','high')`, `error text`, `created_by uuid FK profiles`, `created_at`, `applied_at timestamptz null`, `applied_by uuid null`.

#### `violations`
| column | type | null | default / constraint |
|---|---|---|---|
| id | uuid | NN | PK |
| driver_id | uuid | NN | FK drivers restrict |
| rule | violation_rule | NN | |
| severity | violation_severity | NN | |
| status | violation_status | NN | default `'open'` |
| source | violation_source | NN | |
| occurred_at | timestamptz | NN | |
| ended_at | timestamptz | null | |
| over_by_min | int | null | ≥ 0 |
| hos_ruleset_version | text | null | required when source = hos_engine (check) |
| hos_calculation_id | uuid | null | FK hos_calculations on delete set null |
| related_event_ids | uuid[] | null | |
| description | text | NN | |
| details | jsonb | NN | default `'{}'` |
| assigned_to | uuid | null | FK profiles set null |
| resolution_note | text | null | check `status not in ('dismissed','resolved') or resolution_note is not null` |
| resolved_by | uuid | null | |
| resolved_at | timestamptz | null | |
| detected_at | timestamptz | NN | default now() |
| created_by, created_at, updated_at | | | |

- Unique `(driver_id, rule, occurred_at) where source = 'hos_engine'` (idempotent engine upserts).
- Indexes: `(status, occurred_at desc)`, `(driver_id, occurred_at desc)`.
- If a later correction removes the cause of an engine violation, the engine **does not delete** it. It sets `details.superseded_by_recalc = true` and notifies Safety. Safety then dismisses it with a note.

#### `safety_reviews`
`id uuid PK`, `review_type safety_review_type NN`, `status safety_review_status NN default 'open'`, `title text NN`, `summary text`, `driver_id uuid null FK drivers restrict`, `violation_id uuid null FK violations restrict`, `document_id uuid null FK documents restrict`, `correction_id uuid null FK duty_event_corrections restrict`, `period_start date null`, `period_end date null` (check `period_end >= period_start`), `assigned_to uuid null FK profiles set null`, `opened_by uuid NN default auth.uid()`, `opened_at timestamptz NN default now()`, `outcome safety_review_outcome null`, `closed_by uuid null`, `closed_at timestamptz null`, plus std timestamps.
Check `(status = 'closed') = (closed_at is not null and outcome is not null)`. Indexes `(status, opened_at desc)`, `(driver_id)`, `(assigned_to) where status <> 'closed'`.

#### `safety_review_notes` (investigation notes, append-only)
`id bigint identity PK`, `review_id uuid NN FK safety_reviews on delete restrict`, `author_id uuid NN FK profiles restrict default auth.uid()`, `body text NN check length 1..5000`, `created_at timestamptz NN default now()`. Index `(review_id, created_at)`. Mutation is blocked by trigger.

#### `audit_logs` (append-only)
`id bigint identity PK`, `occurred_at timestamptz NN default now()`, `actor_id uuid null` (**no FK**, so the log survives user deletion), `actor_role app_role null`, `action text NN` (`insert|update|delete` or semantic, e.g. `duty_correction.approved`, `user.invited`, `user.role_changed`, `ai.document_analyzed`, `auth.sign_in`), `table_name text null`, `record_id text null`, `old_data jsonb null`, `new_data jsonb null`, `changed_fields text[] null`, `context jsonb NN default '{}'` (request id, user agent, IP from server actions).
Indexes: `(occurred_at desc)`, `(table_name, record_id, occurred_at desc)`, `(actor_id, occurred_at desc)`.

#### `notifications`
`id uuid PK`, `recipient_id uuid NN FK profiles on delete cascade`, `type notification_type NN`, `severity notification_severity NN default 'info'`, `title text NN check length 1..200`, `body text null`, `link_path text null check (link_path ~ '^/[^/]')`, `entity_table text null`, `entity_id uuid null`, `dedupe_key text null`, `created_at timestamptz NN default now()`, `read_at timestamptz null`.
Unique `(recipient_id, dedupe_key) where dedupe_key is not null`. Index `(recipient_id, read_at, created_at desc)`.
Guard trigger: a recipient may change only `read_at`.

#### Phase 6 tables
- `ai_conversations`: `id uuid PK`, `user_id uuid NN FK profiles cascade`, `title text`, `driver_id uuid null FK drivers set null` (context), `created_at`, `updated_at`.
- `ai_messages`: `id bigint identity PK`, `conversation_id uuid NN FK ai_conversations cascade`, `role text NN check in ('user','assistant')`, `content jsonb NN` (Anthropic content blocks as returned), `tool_calls jsonb null` (tool name, input, result summary, duration), `model text null`, `input_tokens int`, `output_tokens int`, `stop_reason text`, `created_at`.

### 2.3 Views and RPCs (security invoker unless stated otherwise)

| Object | Kind | Purpose |
|---|---|---|
| `v_duty_events_effective`, `v_duty_events_history` | view | See above |
| `v_driver_current_status` | view | One row per driver: `driver_id, driver_code, full_name, employment_status, dispatcher_id, current_status, status_since, previous_status, activity_state ('driving','on_duty','sleeper','on_break','off_duty','no_data'), has_active_load, active_load_id, availability ('available','on_load','unavailable','inactive')` |
| `v_driver_current_assignment` | view | Current truck, trailer and co-driver per driver |
| `v_driver_hos_latest` | view | Latest snapshot per driver |
| `v_loads_current` | view | Loads plus current assignment |
| `v_compliance_expirations` | view | Expiring and expired items |
| `v_recent_activity` | view | UNION ALL of load_status_history, duty events (effective inserts), document uploads, violations created, corrections requested and reviewed. Columns: `occurred_at, kind, title, actor_id, entity_table, entity_id, link_path` |
| `get_dashboard_stats(p_scope text default 'all')` | RPC, `stable`, invoker | Returns jsonb (see §4). `p_scope='mine'` filters `drivers.dispatcher_id = auth.uid()` |
| `get_fleet_activity(p_days int default 14)` | RPC, invoker | Daily series (see §4) |
| `review_duty_correction(p_id uuid, p_decision approval_status, p_note text)` | RPC, **SECURITY DEFINER** | Phase 3 |
| `cancel_duty_correction(p_id uuid)` | RPC, SECURITY DEFINER | Requester only |
| `log_audit_event(p_action text, p_table text, p_record_id text, p_context jsonb)` | RPC, SECURITY DEFINER | Semantic audit entries. The actor is forced to `auth.uid()`. |
| `app.notify_roles(p_roles app_role[], p_type, p_severity, p_title, p_body, p_link, p_entity_table, p_entity_id, p_dedupe_key)` | internal, SECURITY DEFINER, **not granted to authenticated** | Fan-out to active profiles with those roles. Used by triggers and RPCs. |
| Report RPCs (Phase 5) | invoker | `report_driver_activity(from,to)`, `report_load_performance(from,to)`, `report_compliance_events(from,to)` and others |

### 2.4 Migration files (all core tables ship in Phase 1 so UI agents can generate types immediately)

```
supabase/migrations/
  20261218000100_extensions_enums.sql
  20261218000200_app_helpers.sql              -- app schema, is_valid_timezone, set_updated_at, set_actor, prevent_mutation, audit_row_change
  20261218000300_profiles_settings_auth.sql   -- profiles, company_settings, auth.users triggers, role helpers, guard_profile_update, RLS
  20261218000400_fleet.sql                    -- drivers, trucks, trailers, driver_assignments (+RLS, triggers, views)
  20261218000500_hos.sql                      -- duty_status_events, duty_event_corrections, hos_calculations (+RLS, append-only, views)
  20261218000600_dispatch.sql                 -- loads, load_number_seq, load_assignments, load_status_history (+transitions, RLS, views)
  20261218000700_documents_storage.sql        -- documents, storage bucket + storage policies, v_compliance_expirations
  20261218000800_safety.sql                   -- violations, safety_reviews, safety_review_notes
  20261218000900_audit_notifications.sql      -- audit_logs, notifications, notify_roles, log_audit_event, attach audit triggers
  20261218001000_dashboard.sql                -- v_driver_current_status, v_recent_activity, get_dashboard_stats, get_fleet_activity
  (Phase 3) 2026xxxx_corrections_rpc.sql      -- review/cancel correction RPCs
  (Phase 5) 2026xxxx_reports.sql
  (Phase 6) 2026xxxx_ai.sql                   -- document_analyses, ai_conversations, ai_messages
```
Each table's RLS policies live in the same file as the table. After every migration, run `supabase gen types typescript --local > src/lib/supabase/database.types.ts`.

---

## 3. RLS and security design

### 3.1 Helper functions

```sql
create schema if not exists app;
grant usage on schema app to authenticated;

create or replace function app.current_app_role()
returns public.app_role
language sql stable security definer set search_path = ''
as $$
  select p.role from public.profiles p
  where p.id = (select auth.uid()) and p.is_active
$$;

create or replace function app.is_staff()
returns boolean language sql stable security definer set search_path = ''
as $$ select app.current_app_role() is not null $$;

create or replace function app.has_role(roles public.app_role[])
returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce(app.current_app_role() = any(roles), false) $$;

revoke all on function app.current_app_role(), app.is_staff(), app.has_role(public.app_role[]) from public, anon;
grant execute on function app.current_app_role(), app.is_staff(), app.has_role(public.app_role[]) to authenticated;
```

- Always wrap helper calls in policies as `(select app.is_staff())`. Postgres then evaluates them once per statement (initPlan) instead of once per row.
- Every table gets `alter table ... enable row level security` **and** `revoke all on table ... from anon`. Policies are `to authenticated` only.
- Deactivating a user (`is_active=false`) cuts **all** data access immediately, even while the JWT is still valid. The server action also calls `auth.admin.signOut(userId)` / `updateUserById(..., { ban_duration })` to revoke sessions.

### 3.2 Policy matrix

Legend: **A** = admin, **D** = dispatcher, **S** = safety. "staff" = A, D, S. "—" = no policy (denied). "svc" = service role only (bypasses RLS). "RPC" = only through a SECURITY DEFINER function. "trg" = written only by a trigger.

| table | SELECT | INSERT | UPDATE | DELETE |
|---|---|---|---|---|
| profiles | staff (all rows; names are needed for display) | — (auth trigger) | own row (name, phone) OR A; guard trigger restricts columns | — (svc via auth.admin.deleteUser) |
| company_settings | staff | — | A | — |
| drivers | staff | A, S | A, S | A (FK-restricted) |
| trucks / trailers | staff | A, D | A, D | A |
| driver_assignments | staff | A, D | A, D (close only, via guard) | A |
| duty_status_events | staff | A, S with `origin in ('manual','eld_import')`, `created_by = auth.uid()` | — + trigger | — + trigger |
| duty_event_corrections | staff | staff with `requested_by = auth.uid() and status='pending' and reviewed_by is null` | RPC | — |
| hos_calculations | staff | svc | svc | svc |
| loads | staff | A, D | A, D (transition trigger; `cancelled→available` checks A in trigger) | A, only when `status in ('available','cancelled')` and no history (FK) |
| load_assignments | staff | A, D | A, D (guard: unassign only) | — |
| load_status_history | staff | trg | — + trigger | — + trigger |
| documents | staff | staff with `uploaded_by = auth.uid()` | A, S (review, metadata); D only own uploads while `review_status='pending'` | A |
| document_analyses | staff | svc | A, S (`applied_*` only) | — |
| violations | staff | A, S (`source <> 'hos_engine'`) + svc | A, S | — |
| safety_reviews | A, S | A, S | A, S | — |
| safety_review_notes | A, S | A, S with `author_id = auth.uid()` | — + trigger | — + trigger |
| audit_logs | A, S | trg / RPC | — + trigger | — + trigger |
| notifications | `recipient_id = auth.uid()` | svc / internal fn | own (`read_at` only, guard) | own |
| ai_conversations / ai_messages | own (`user_id = auth.uid()`; messages through join) | own | own (title) | own |

**What a dispatcher sees ("assigned drivers").** Dispatchers can **read all drivers**. That is the simple rule for one company: dispatchers cover for each other, and availability must be visible across the fleet. `drivers.dispatcher_id` is the "my drivers" relation:
- The Drivers list, the Dashboard and the HOS board default to **"My drivers"** for dispatchers (`dispatcher_id = auth.uid()`), with an "All drivers" toggle.
- This is a UI and query filter, not a security boundary.
- Admin and Safety set `dispatcher_id` on the driver form.

Example policy set:
```sql
alter table public.drivers enable row level security;
revoke all on public.drivers from anon;
create policy drivers_select on public.drivers for select to authenticated using ((select app.is_staff()));
create policy drivers_insert on public.drivers for insert to authenticated with check ((select app.has_role('{admin,safety}')));
create policy drivers_update on public.drivers for update to authenticated
  using ((select app.has_role('{admin,safety}'))) with check ((select app.has_role('{admin,safety}')));
create policy drivers_delete on public.drivers for delete to authenticated using ((select app.has_role('{admin}')));
```

### 3.3 Append-only enforcement
```sql
create or replace function app.prevent_mutation() returns trigger language plpgsql as $$
begin
  raise exception '% is append-only (% not allowed)', tg_table_name, tg_op using errcode = '42501';
end $$;
-- for each of: duty_status_events, load_status_history, safety_review_notes, audit_logs
create trigger no_update_delete before update or delete on public.<t> for each row execute function app.prevent_mutation();
create trigger no_truncate before truncate on public.<t> for each statement execute function app.prevent_mutation();
```
Defense in depth: there are no UPDATE or DELETE policies, and the triggers block even the service role. `supabase db reset` recreates the database, so local resets still work.

### 3.4 Profile and auth triggers
```sql
-- New auth user → profile. Role ONLY from raw_app_meta_data (settable only with the service key); user_metadata is user-editable and NEVER trusted for roles.
create or replace function app.handle_new_auth_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_role public.app_role := nullif(new.raw_app_meta_data->>'app_role','')::public.app_role;
begin
  insert into public.profiles (id, email, full_name, role, is_active)
  values (new.id, new.email,
          coalesce(nullif(new.raw_user_meta_data->>'full_name',''), split_part(new.email,'@',1)),
          coalesce(v_role, 'dispatcher'), v_role is not null);   -- no role ⇒ inactive, zero access
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function app.handle_new_auth_user();
```
`app.guard_profile_update` (BEFORE UPDATE on profiles, SECURITY DEFINER):
- When `auth.uid() is not null` (that is, not the service role or a migration):
  - Changing `role`, `is_active` or `email` requires `app.has_role('{admin}')`.
  - Non-admins may change only `full_name` and `phone`, and only on their own row.
  - Admins may not demote or deactivate themselves.
  - The change is rejected if it would leave zero active admins.
- It sets `deactivated_at` when `is_active` flips.

### 3.5 Audit trigger
```sql
create or replace function app.audit_row_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_old jsonb; v_new jsonb;
begin
  if tg_op in ('UPDATE','DELETE') then v_old := to_jsonb(old); end if;
  if tg_op in ('INSERT','UPDATE') then v_new := to_jsonb(new); end if;
  if tg_op = 'UPDATE' and v_old = v_new then return null; end if;
  insert into public.audit_logs (actor_id, actor_role, action, table_name, record_id, old_data, new_data, changed_fields)
  values ((select auth.uid()), app.current_app_role(), lower(tg_op), tg_table_name,
          coalesce(v_new->>'id', v_old->>'id'), v_old, v_new,
          case when tg_op = 'UPDATE' then
            (select array_agg(e.key) from jsonb_each(v_new) e where e.value is distinct from v_old->e.key) end);
  return null;
end $$;
```
- Attach it AFTER INSERT/UPDATE/DELETE FOR EACH ROW to: profiles, company_settings, drivers, trucks, trailers, driver_assignments, duty_status_events, duty_event_corrections, loads, load_assignments, documents, violations, safety_reviews, safety_review_notes.
- Do **not** attach it to hos_calculations, notifications, audit_logs, load_status_history or ai_messages.
- Semantic events (sign-in, invite, role change, AI analysis, CSV export) go through `log_audit_event` RPC from server code.

### 3.6 Storage
```sql
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documents','documents', false, 20971520, array['application/pdf','image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

create policy docs_read   on storage.objects for select to authenticated
  using (bucket_id = 'documents' and (select app.is_staff()));
create policy docs_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and (select app.is_staff())
              and (storage.foldername(name))[1] in ('drivers','loads','trucks','trailers','company'));
create policy docs_delete on storage.objects for delete to authenticated
  using (bucket_id = 'documents' and (select app.has_role('{admin}')));
-- no UPDATE policy: objects are immutable; replacing = new upload + new documents row
```
- **Path:** `{scope}/{entity_uuid}/{document_uuid}/{sanitized_file_name}`. Scope is one of `drivers|loads|trucks|trailers|company`. Company-level files use `company/00000000-0000-0000-0000-000000000000/...`.
- **Upload flow:**
  1. Server action `createDocumentUpload` runs `requireStaff` and validates type, size and MIME with zod. It generates `documentId` and the path, then calls `storage.from('documents').createSignedUploadUrl(path)`.
  2. The client uploads with `uploadToSignedUrl`.
  3. Server action `finalizeDocument` verifies the object exists and its size, then inserts the `documents` row.
  4. A cleanup job removes orphaned objects older than 24 hours (Phase 7).
- **Preview and download:** the server calls `createSignedUrl(path, 300)` after `requireStaff`. Never use public URLs.

### 3.7 Other security rules
- The service-role key is used only in `src/lib/supabase/admin.ts` (`import 'server-only'`). It is used for user invite/create/role change (after `requireRole(['admin'])`), HOS snapshot and violation writes, notification fan-out, and scripts.
- Auth configuration (`supabase/config.toml` and production dashboard):
  - `enable_signup = false`. Admin API invites still work.
  - Minimum password length 12.
  - Email confirmations on in production.
  - `site_url` and `additional_redirect_urls` include `/auth/confirm`.
  - Optional MFA (TOTP) in Phase 7.
- Validate all input with zod on the server, even when the client validated it too.
- Throttle the login action (5 attempts per 15 min per IP+email, Phase 7). Rate-limit AI routes per user.
- Never pass raw DB errors to the client. Map them in `db-errors.ts`.

---

## 4. Dashboard data contract

"Active load statuses" = `('assigned','dispatched','picked_up','in_transit')`. Day boundaries use `company_settings.home_terminal_timezone`.

### 4.1 `v_driver_current_status` definitions
- `latest` = the most recent row in `v_duty_events_effective` per driver with `started_at <= now()` (ties are broken by `created_at desc`).
- `previous_status` = the status of the effective event immediately before `latest`.
- `activity_state`:
  - `no_data`: no events.
  - `driving`: `status='driving'`.
  - `on_duty`: `status='on_duty_not_driving'`.
  - `sleeper`: `status='sleeper_berth'`.
  - `on_break`: `status='off_duty'` **and** `now() - started_at < interval '10 hours'` **and** `previous_status in ('driving','on_duty_not_driving')`. This is a mid-shift off-duty period that has not yet become a full 10-hour rest.
  - `off_duty`: all other `off_duty` cases.
- `has_active_load` = an assignment exists with `unassigned_at is null` and `loads.status in active statuses`.
- `availability`:
  - `inactive` if `employment_status <> 'active'`
  - else `on_load` if `has_active_load`
  - else `unavailable` if `activity_state = 'driving'`
  - else `available`.
  - In Phase 3 add: `unavailable` if the latest HOS snapshot has `can_drive = false`.

### 4.2 `get_dashboard_stats(p_scope)` → jsonb

| key | definition |
|---|---|
| total_drivers | `count(*)` drivers where `employment_status <> 'terminated'` |
| active_drivers | `employment_status = 'active'` |
| available_drivers | active drivers with `availability = 'available'` |
| drivers_on_duty | active drivers with `activity_state in ('driving','on_duty')` (also returned split as `drivers_driving` and `drivers_on_duty_not_driving`) |
| drivers_sleeper | active drivers with `activity_state = 'sleeper'` |
| drivers_on_break | active drivers with `activity_state = 'on_break'` |
| hos_warnings | active drivers whose `v_driver_hos_latest.alert_level in ('warning','out_of_hours','violation')` and `computed_at > now() - interval '30 minutes'`. **`null` (not 0) while `hos_engine_active = false`.** Also returns `hos_engine_active` = whether any snapshot exists. |
| active_loads | loads with status in active statuses |
| pending_deliveries | loads with status in `('picked_up','in_transit')` (loaded, not yet delivered). Also `overdue_deliveries` = same set with `delivery_at < now()`. |
| completed_loads_30d | `status='delivered'` and `actual_delivery_at >= now() - interval '30 days'` |
| open_violations | `violations.status in ('open','under_review')` |
| pending_corrections | `duty_event_corrections.status = 'pending'` |
| expiring_items | `v_compliance_expirations` where state in (`expiring`,`expired`) |
| generated_at | `now()` |

- With `p_scope = 'mine'`, every driver-based count filters `dispatcher_id = auth.uid()`, and every load count filters on the current assignment's driver.
- **Phase 1, before the engine exists:** `hos_warnings = null` (JSON `null`, not `0`: zero would claim "no warnings" without any HOS data) and `hos_engine_active = false`. The UI shows "—" with the tooltip "HOS engine activates in Phase 3". HOS numbers are never approximated in SQL.
- **Phase 3 onward:** the dashboard query first calls `services/hos.ensureFreshSnapshots({ maxAgeMinutes: 5 })`. It computes active drivers whose snapshot is stale through the engine, writes the snapshots with the service role, then runs the RPC.

### 4.3 `get_fleet_activity(p_days default 14)` → table
Columns: `day date, driving_hours numeric(6,1), on_duty_hours numeric(6,1), loads_picked_up int, loads_delivered int, loads_created int`.
- Days = `generate_series` over the last `p_days` local dates, including today.
- Driving and on-duty hours come from the effective events. Each segment is `[started_at, lead(started_at) over (partition by driver_id order by started_at))`, with `now()` for the open segment. Segments are clipped to the local-day bounds `(day::timestamp at time zone tz, (day+1)::timestamp at time zone tz)` and summed per day across drivers.
- Picked-up and delivered counts come from `load_status_history.to_status`, bucketed by `changed_at` local day.
- Chart: Recharts `ComposedChart`. Bars = loads delivered and loads picked up. Line = fleet driving hours (right axis). Tooltip shows all series. A toggle switches 7 or 14 days.

### 4.4 Other dashboard widgets
- **Driver status overview:** donut or stacked bar of `activity_state` counts for active drivers, plus a top-10 table (name, state badge, since, current load, HOS drive remaining once Phase 3 exists).
- **Recent activity:** `v_recent_activity order by occurred_at desc limit 15`.
- **Important notifications:** the user's own unread notifications with severity in (`warning`,`critical`), latest 5, with a "mark as read" action.
- **HOS alerts:** `v_driver_hos_latest` where `alert_level <> 'ok'`, ordered by severity then remaining time. Phase 1 shows an empty state: "HOS engine not active yet".

---

## 5. HOS engine design (built in Phase 3, designed now)

### 5.1 Location and public API
`src/domain/hos/`: `types.ts`, `constants.ts`, `time.ts` (tz day boundaries via `@date-fns/tz`), `normalize.ts`, `rest-periods.ts`, `shift.ts`, `cycle.ts`, `violations.ts`, `projection.ts`, `explain.ts`, `compute.ts`, `index.ts`, `__tests__/`.

```ts
export const HOS_RULESET_VERSION = 'us-property-2020.1';

export type DutyStatus = 'off_duty' | 'sleeper_berth' | 'driving' | 'on_duty_not_driving';
export interface DutyEventInput {
  id: string;
  status: DutyStatus;
  startedAt: number;                 // epoch ms UTC (callers convert from ISO)
  specialCategory?: 'none' | 'personal_conveyance' | 'yard_move';
  adverseDriving?: boolean;
}
export interface HosRulesetConfig {
  cycle: 'us_60_7' | 'us_70_8';
  dayStartLocalTime: string;          // 'HH:mm' carrier 24-hour period start
  splitSleeperEnabled: boolean;
  restart34Enabled: boolean;
  adverseDrivingEnabled: boolean;
  shortHaulEnabled: boolean;          // reserved → reported in notApplied
  bigDay16hEnabled: boolean;          // reserved → reported in notApplied
  warnThresholdsMin: { drive: number; shift: number; break: number; cycle: number };
}
export interface HosInput {
  events: DutyEventInput[];           // effective events, any order; must cover >= 8 days (or 192h) before `now` when available
  now: number;                        // epoch ms — NEVER read the clock inside the engine
  timezone: string;                   // IANA home-terminal timezone
  config: HosRulesetConfig;
}
export function computeHos(input: HosInput): HosResult;   // pure, total (never throws on data; returns dataQuality issues)
```

```ts
export interface HosResult {
  rulesetVersion: string; asOf: string /* ISO */; timezone: string;
  currentStatus: DutyStatus | null; currentStatusSince: string | null;
  canDrive: boolean; limitingFactor: 'drive' | 'shift' | 'break' | 'cycle' | null;
  alertLevel: 'ok' | 'warning' | 'out_of_hours' | 'violation';
  clocks: {
    driveRemainingMin: number;        // 11h limit (+120 if adverse applied)
    shiftRemainingMin: number;        // 14h window (+120 if adverse applied)
    breakRemainingMin: number;        // driving minutes until a 30-min break is required
    cycleRemainingMin: number;        // 60/70 limit minus used in window
    availableDrivingNowMin: number;   // min(drive, shift, cycle) — 0 if any is 0
    availableBeforeBreakMin: number;  // min(availableDrivingNowMin, breakRemainingMin)
  };
  timestamps: {
    shiftStartedAt: string | null; shiftEndsAt: string | null;        // time until shift expiration
    breakRequiredAt: string | null;                                    // if driving continuously from now
    cycleExhaustedAt: string | null;                                   // if on duty continuously from now (conservative: ignores hours regained at day rollover, flagged)
    tenHourResetAt: string | null;                                     // completion of 10h consecutive rest (current rest if resting, else now+10h)
    restart34At: string | null;                                        // same, 34h
    earliestDriveAt: string | null;                                    // "when can this driver drive again" (null if canDrive)
  };
  shift: { anchorAt: string | null; drivenMin: number; elapsedMin: number; excludedMin: number;
           splitSleeper: null | { firstPeriod: Period; secondPeriod: Period | null; state: 'none'|'first_qualified'|'paired' } };
  cycle: { rule: 'us_60_7' | 'us_70_8'; limitMin: number; windowDays: number; usedMin: number;
           windowStart: string; lastRestartEndedAt: string | null;
           recap: DailyRecapRow[]; projection: CycleProjectionRow[] };
  violations: HosViolation[];         // over the lookback (8 days)
  warnings: HosWarning[];
  dataQuality: DataQualityIssue[];    // 'insufficient_history','future_event','duplicate_timestamp','unknown_initial_status'
  assumptions: string[];              // human-readable, versioned list (shown in UI + given to AI)
  notApplied: string[];               // enabled-but-unimplemented exceptions, e.g. 'short_haul_150_air_mile'
}
export interface DailyRecapRow { date: string /* YYYY-MM-DD local */; driveMin: number; onDutyNotDrivingMin: number; offDutyMin: number; sleeperMin: number; onDutyTotalMin: number; isToday: boolean; isBeforeRestart: boolean }
export interface CycleProjectionRow { date: string; hoursRegainedAtDayStartMin: number; availableAtDayStartMin: number; kind: 'projected' }
export interface HosViolation { rule: 'DRIVE_11'|'WINDOW_14'|'BREAK_30'|'CYCLE_60_7'|'CYCLE_70_8'; cfr: string; startedAt: string; endedAt: string; overByMin: number; eventIds: string[] }
```

Units and rounding: compute internally in ms. Expose minutes. **Remaining** values use floor and **used** values use ceil. This is conservative.

### 5.2 Rules implemented (49 CFR 395, property-carrying CMV)

| # | Rule | Implementation |
|---|---|---|
| R1 | **10 consecutive hours off duty** reset, §395.3(a)(1). Off duty and sleeper berth combine. | Merge consecutive OFF/SB segments into rest blocks. A block ≥ 600 min is a full reset: drive=0, window cleared, break counter cleared. |
| R2 | **14-hour window**, §395.3(a)(2): no driving after the 14th hour after coming on duty following a reset. Off-duty time does **not** extend it, except the split-sleeper exclusion. | Window anchor = start of the first ON/D segment after the last reset (or the split anchor). `shiftRemaining = 840 − (elapsed since anchor − excluded split time)`. It keeps decreasing while off duty. |
| R3 | **11-hour driving**, §395.3(a)(3)(i) | `driveRemaining = 660 − driving since anchor` |
| R4 | **30-minute break**, §395.3(a)(3)(ii) (2020 rule): no driving after 8 cumulative hours of driving without an interruption of ≥ 30 consecutive minutes of non-driving status (OFF, SB, ON or a combination). | Counter = driving minutes since the end of the last non-driving block ≥ 30 min. `breakRemaining = 480 − counter`. |
| R5 | **60 h / 7 days or 70 h / 8 days**, §395.3(b) | Days = carrier 24-hour periods starting `dayStartLocalTime` in the home-terminal tz. Used = on-duty (D + ON) minutes from the start of local day (today − N + 1) to now, excluding time before the last restart. |
| R6 | **34-hour restart**, §395.3(c) | A rest block (OFF/SB) ≥ 2040 min sets cycle used to 0 at the block's end. The 2013 suspended provisions (two 1–5 a.m. periods, once per 168 h) are **not** applied. |
| R7 | **Sleeper-berth split**, §395.1(g)(1) (2020 rule): a ≥ 7 h consecutive **SB-only** period plus a separate ≥ 2 h period of OFF, SB or a combination, totalling ≥ 10 h, in either order (7/3, 8/2, 7.5/2.5). Neither qualifying period counts against the 14-hour window. | See §5.3. Enabled by `splitSleeperEnabled`. |
| R8 | **Adverse driving conditions**, §395.1(b)(1) (2020 rule): up to +2 h on both the 11-hour and 14-hour limits | Toggle `adverseDrivingEnabled`. Applied to the current shift only when a driving event in that shift has `adverseDriving=true`. Safety must review it; it is flagged in warnings. |
| R9 | **Personal conveyance** counts as off duty; **yard move** counts as on-duty not driving (FMCSA guidance) | Mapped from `specialCategory` during normalization. |

### 5.3 Algorithm outline (deterministic)
1. **Normalize.**
   - Sort by `startedAt`, then by id.
   - Drop events after `now` and record a `future_event` issue.
   - Collapse consecutive identical statuses.
   - Map PC to off duty and YM to on-duty not driving.
   - Build segments `[start, end)` where `end` = next start, or `now` for the last segment.
   - The status before the first event is unknown. Treat it as off duty for clocks, flag `unknown_initial_status`, and flag `insufficient_history` if the first event is less than 8 days (or less than a confirmed 34 h restart) before `now`. Mark cycle numbers as unverified in the UI.
2. **Rest blocks.** Maximal runs of OFF/SB segments, recording `durationMin`, `maxConsecutiveSbMin` and whether the block is SB-only for ≥ 7 h. Blocks ≥ 600 are resets. Blocks ≥ 2040 are restarts (if enabled).
3. **Shift anchor.**
   - `lastReset` = the latest reset block that ended at or before `now`. If `now` falls inside an ongoing rest block ≥ 600, report fresh clocks: 660, 840, 480.
   - Candidates after `lastReset` = rest blocks ≥ 120 min (qualifying periods). Qualifying ≥ 7 h requires consecutive SB only.
   - Walk the candidates chronologically. For adjacent qualifying periods `(P_i, P_j)` where one is SB ≥ 420, the other is ≥ 120, and the sum is ≥ 600, the pair is valid.
   - For the **latest** valid pair, set `anchor = end(P_i)`, `drivenMin = driving after end(P_i)`, `excludedMin = duration(P_j)` if `P_j` ended before now, and `shiftElapsed = now − end(P_i) − excludedMin`.
   - Pairs chain: `P_j` can become the first period of the next pair.
   - Before a pair completes, use the normal calculation from the shift start. This is conservative. Expose `splitSleeper.state='first_qualified'` so the UI and AI can explain the pending pairing.
4. **Break counter:** driving since the end of the last non-driving run ≥ 30 min. Any qualifying rest block also satisfies it.
5. **Cycle:** recap rows for the last N local days (DST-aware; a day can be 23 or 25 h), then used minutes, remaining minutes, and the projection for the next 7 day-starts, which adds back the minutes from the day that drops out of the window. Projection rows are always labelled `projected`.
6. **Violations replay.** Walk all driving segments in the lookback, carrying state, and emit an interval whenever driving occurs while drive > 660, past the window, with break counter > 480, or with cycle used > limit. Each interval records `overByMin`, `cfr` and `eventIds`. Only **driving** past a limit is a violation; on-duty work past the 14-hour window is not.
7. **Alert level:**
   - `violation` if any violation interval falls in the current shift or in the cycle window
   - else `out_of_hours` if `availableDrivingNowMin = 0` or `breakRemaining = 0`
   - else `warning` if any clock ≤ its threshold
   - else `ok`.
8. **earliestDriveAt:** the max of the active blockers. Drive or shift exhausted → `tenHourResetAt`. Break due → current non-driving start + 30 min (or now + 30 min). Cycle exhausted → min(`restart34At`, first projected day-start with available > 0).
9. **explain.ts** produces structured reasons such as `{code:'SHIFT_EXPIRED', at, details}`, which the UI and the AI turn into text. The AI never computes anything itself.

### 5.4 Assumptions, exceptions and items needing verification
Shown in the UI ("HOS assumptions" drawer) and versioned with `HOS_RULESET_VERSION`. **The UI must state: "Calculations are an operational aid and have not been independently validated for regulatory compliance. TruckPilot AI is not a registered ELD (49 CFR 395 Subpart B)."**

| Item | Status |
|---|---|
| Property-carrying drivers only. Passenger-carrying rules (§395.5) are not covered. | Out of scope |
| Carrier 24-hour period start, configurable, default midnight home-terminal time | Configurable; **verify per carrier** |
| Carrier operates every day: 70/8 default; 60/7 selectable | Configurable; **verify** |
| Sleeper berth time counts toward the 10 h reset and the 34 h restart (combination off duty) | Implemented; **verify** |
| Split sleeper pairing as in §5.3, including chaining and the conservative pre-pair window | Implemented; **verify against FMCSA split-sleeper guidance examples** |
| Adverse driving, §395.1(b) | Toggle; requires a manual flag on the event |
| Short-haul 150 air-mile exception, §395.1(e)(1) (14-hour return, exempt from RODS and the 30-min break) | Toggle reserved, **not implemented**, reported in `notApplied` |
| 16-hour "big day" short-haul exception, §395.1(o) | Toggle reserved, **not implemented** |
| Agricultural (§395.1(k)), oilfield 24-hour restart (§395.1(d)), construction or ground-water drilling 24-hour restart, Alaska/Hawaii (§395.1(h)/(i)), emergency relief (§390.23), state intrastate variations | **Out of scope**; documented |
| Personal conveyance and yard moves are trusted as entered; their legitimacy is a Safety review item | Assumption |
| Team driving: the 2 h passenger-seat-as-off-duty provision (§395.2 on-duty definition) | **Not implemented** (passenger-seat time is treated as entered) |
| Unknown status before the first event is treated as off duty and flagged | Assumption + data-quality flag |
| `cycleExhaustedAt` ignores hours regained at day rollover | Conservative; the projection table shows rollover gains |
| Paragraph-level CFR citations in UI strings | **Verify** citations before release |

### 5.5 Unit-test catalogue (`src/domain/hos/__tests__/`)
Use a fixture DSL: `log('2026-03-02T00:00', 'America/Chicago', ['OFF 34h','ON 1h','D 5h','OFF 0.5h','D 4h',...])`. Use `fast-check` for property tests against a **brute-force minute-grid oracle** that exists only in tests.

1. Fresh driver after a 34 h restart: clocks 660/840/480, cycle full.
2. Drive 11 h straight: drive=0, break violation at 8 h, `limitingFactor='drive'`.
3. ON 3 h, D 8 h, OFF 0.5 h, D 3 h: legal; window remaining = 840 − 14.5 h.
4. Driving at hour 14:01 after shift start → WINDOW_14 violation of 1 min.
5. An off-duty break in the middle of the shift does not extend the 14-hour window.
6. 8 h driving then a 30 min ON-not-driving break satisfies the break rule (2020 rule).
7. 8 h driving then a 29 min break, then driving → BREAK_30 violation.
8. Breaks split into 15 + 15 min do **not** satisfy the break rule.
9. 9 h 59 m off then driving → no reset (exact boundary).
10. Exactly 10 h 00 m off → reset (inclusive boundary).
11. 10 h made of OFF 4 h + SB 6 h consecutive → reset.
12. Split 7/3 (SB 7 then OFF 3): recalculation from the end of the first period; both periods excluded from the window.
13. Split 8/2 with the 2 h period first, then SB 8.
14. Split 7.5/2.5.
15. Invalid split 7/2 (sum 9 h) → no pairing.
16. Invalid split: 7 h of OFF (not SB) + 3 h → no pairing.
17. Chained split periods across three periods.
18. First qualifying period only (pending pair) → conservative clocks, `state='first_qualified'`.
19. 70/8: day-by-day recap with 8 days of exactly 8.75 h → used 70 h, cannot drive.
20. 60/7 vs 70/8 config on the same log produce different remaining values.
21. Hours regained at the next day start (projection row).
22. A 34 h restart resets the cycle. A 33 h 59 m rest does not.
23. Restart disabled in config → no reset.
24. Cycle violation: driving after 70 h → CYCLE_70_8 interval.
25. On-duty (not driving) past 14 h → **no** violation, but `canDrive=false`.
26. DST spring-forward day (23 h) recap totals and boundaries.
27. DST fall-back day (25 h).
28. A non-midnight `dayStartLocalTime` (e.g. 06:00) moves recap boundaries.
29. Different timezones (America/New_York vs America/Los_Angeles) with the same UTC events give different recap days.
30. A segment crossing local midnight is split correctly across recap rows.
31. Personal conveyance counts as off duty (it neither breaks the reset nor consumes driving).
32. Yard move counts as on duty, not driving.
33. Adverse driving toggle on with a flagged event → 13 h drive and 16 h window. Toggle off → ignored and warned.
34. Short-haul enabled → listed in `notApplied`, with no behavior change.
35. Unsorted input gives the same output as sorted input (determinism).
36. Duplicate consecutive statuses are collapsed.
37. Future events are ignored and flagged.
38. Empty events → `insufficient_history`, clocks assume rest, `alertLevel='ok'`, flagged.
39. Less than 8 days of history → `insufficient_history`.
40. `now` in the middle of an ongoing 10 h rest → `tenHourResetAt` = rest start + 10 h.
41. `earliestDriveAt` for each blocker (drive, shift, break, cycle).
42. Warning thresholds produce `warning` at exactly the threshold.
43. Same input gives the same `input_hash` and a byte-identical result (snapshot test).
44. Property: `availableDrivingNowMin ≤ each clock`; remaining values never negative.
45. Property: the oracle and the engine agree on violations and clocks for random logs (without split sleeper; with split sleeper on curated fixtures).
46. Corrections: the effective-event view output fed to the engine equals the expected corrected log. This is an integration test in `src/server/services/__tests__`.

---

## 6. Design system

### 6.1 Tokens (Tailwind v4 + shadcn; `src/app/globals.css`)
Tailwind v4 / shadcn put the **full color** in the variable. HSL values are given for convenience, hex for reference.

| token | value | hex | usage |
|---|---|---|---|
| `--background` | `hsl(216 33% 97%)` | #F5F7FA | workspace |
| `--foreground` | `hsl(222 47% 11%)` | #0F172A | text |
| `--card` / `--popover` | `hsl(0 0% 100%)` | #FFFFFF | |
| `--card-foreground` | `hsl(222 47% 11%)` | | |
| `--primary` | `hsl(221 83% 53%)` | #2563EB | blue accent |
| `--primary-foreground` | `hsl(0 0% 100%)` | | |
| `--secondary` | `hsl(214 32% 91%)` | #E2E8F0 | |
| `--secondary-foreground` | `hsl(222 47% 11%)` | | |
| `--muted` | `hsl(210 40% 96%)` | #F1F5F9 | |
| `--muted-foreground` | `hsl(215 16% 47%)` | #64748B | |
| `--accent` | `hsl(214 95% 93%)` | #DBEAFE | hover/selection |
| `--accent-foreground` | `hsl(224 76% 33%)` | #1E40AF | |
| `--destructive` | `hsl(0 72% 51%)` | #DC2626 | |
| `--success` (custom) | `hsl(142 76% 36%)` | #16A34A | |
| `--warning` (custom) | `hsl(32 95% 44%)` | #D97706 | |
| `--info` (custom) | `hsl(200 98% 39%)` | #0284C7 | |
| `--border` / `--input` | `hsl(214 32% 91%)` | #E2E8F0 | |
| `--ring` | `hsl(217 91% 60%)` | #3B82F6 | |
| `--radius` | `0.5rem` | | |
| `--sidebar` | `hsl(216 65% 12%)` | #0B1B33 | dark navy |
| `--sidebar-foreground` | `hsl(213 27% 84%)` | #CBD5E1 | |
| `--sidebar-accent` | `hsl(217 59% 18%)` | #13284A | hover |
| `--sidebar-accent-foreground` | `hsl(0 0% 100%)` | | |
| `--sidebar-primary` | `hsl(221 83% 53%)` | #2563EB | active item indicator and icon |
| `--sidebar-primary-foreground` | `hsl(0 0% 100%)` | | |
| `--sidebar-border` | `hsl(217 47% 22%)` | #1E3354 | |
| `--sidebar-ring` | `hsl(217 91% 60%)` | | |
| `--chart-1..5` | #2563EB, #0EA5E9, #10B981, #F59E0B, #8B5CF6 | | Recharts series |

Register the custom tokens in `@theme inline` (`--color-success: var(--success)` and so on). Light theme only for v1; no dark mode.

### 6.2 Typography and layout
- Inter (`next/font/google`, variable `--font-sans`) for UI. JetBrains Mono (`--font-mono`) for IDs, load numbers, VINs and timestamps in tables.
- Use `tabular-nums` on all numeric cells and stat values.
- Scale: page title `text-2xl font-semibold tracking-tight`; section title `text-base font-semibold`; body `text-sm`; table `text-sm`; captions `text-xs text-muted-foreground`.
- Layout:
  - Sidebar 256 px, collapsible to a 64 px icon rail. Uses the shadcn `sidebar` component with `collapsible="icon"`. Collapses automatically below 1024 px; a sheet at tablet portrait.
  - Topbar 56 px, white, bottom border: breadcrumbs, global search (Phase 2+), "My drivers / All" scope toggle (dispatcher), notifications bell, user menu.
  - Content: `max-w-[1600px] px-6 py-6`.
  - Cards: `rounded-lg border bg-card shadow-sm`.
- Every page uses `PageHeader` (title, description, primary action slot).

### 6.3 Status badges (`src/components/shared/status-badge.tsx`; mapping in `src/lib/utils/status-styles.ts`)
Badge style: `inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset`, with a colored dot.

| Domain | Value → color (bg-50 / text-700 / ring-600/20) | Label |
|---|---|---|
| duty | off_duty → slate | OFF |
| | sleeper_berth → indigo | SB |
| | driving → green | D |
| | on_duty_not_driving → amber | ON |
| activity | on_break → sky; no_data → zinc (outline) | |
| load | available → slate; assigned → sky; dispatched → blue; picked_up → indigo; in_transit → violet; delivered → green; cancelled → rose | |
| employment | active → green; on_leave → amber; inactive → slate; terminated → rose | |
| equipment | active → green; in_shop → amber; out_of_service → rose; retired → slate | |
| HOS alert | ok → green; warning → amber; out_of_hours → orange; violation → red | |
| violation severity | low → slate; medium → amber; high → orange; critical → red | |
| violation status | open → red; under_review → amber; confirmed → rose; dismissed → slate; resolved → green | |
| approval | pending → amber; approved → green; rejected → rose; cancelled → slate | |
| expiry | valid → green; expiring → amber; expired → red | |

**HOS timeline colors** (ELD-style grid; must match the duty badges): OFF #64748B, SB #4F46E5, D #16A34A, ON #D97706.

### 6.4 Patterns
- **DataTable** (`src/components/shared/data-table/*`, `@tanstack/react-table`):
  - Server-driven via URL `searchParams` (`q`, `status`, `page`, `pageSize`, `sort`), parsed with zod in the page.
  - Toolbar has a debounced search (300 ms, `router.replace` in a transition), faceted filter dropdowns and a "clear filters" button.
  - Sticky header, row hover, row-click navigates to detail, row actions in a `DropdownMenu`.
  - Pagination: 25 per page, using `range()` with `count: 'exact'`.
- **Loading:** each route has `loading.tsx` with layout-matched skeletons (`StatCardSkeleton`, `TableSkeleton rows={8}`, `ChartSkeleton`). Each dashboard section has its own `<Suspense>`.
- **Empty state:** `EmptyState({icon, title, description, action?})`. Two variants: "no data yet" (with the primary action if the role allows) and "no results for filters" (with a clear-filters button).
- **Error:** `error.tsx` per module shows `ErrorState` with a retry (`reset()`) and a support code. Server actions show `toast.error(message)` (sonner) and field errors inline.
- **Modals:** `Dialog` for create/edit forms (react-hook-form + zodResolver with the same schema as the server); `AlertDialog` for destructive or irreversible actions (deactivate, cancel load, approve correction); `Sheet` for quick-view side panels.
- **Notifications:** sonner toasts for action results; bell popover with unread count (polled every 60 s via `router.refresh` or a lightweight route; Supabase Realtime is optional in Phase 5).
- **Numbers and time:**
  - Formatters live in `src/domain/format/*` (pure): `formatDuration(min) → "10h 30m"`, `formatMoney(cents)`, `formatMiles`.
  - Timestamps use `formatInTz(ts, tz)`. HOS views always state the timezone used (e.g. "Times in America/Chicago (home terminal)").

### 6.5 Sidebar navigation per role (`src/components/layout/nav-config.ts`, filtered by `can()`)

| Item | Route | Icon (lucide) | admin | dispatcher | safety |
|---|---|---|---|---|---|
| Dashboard | /dashboard | LayoutDashboard | ✓ | ✓ | ✓ |
| Drivers | /drivers | Users | ✓ | ✓ (read) | ✓ |
| Fleet (trucks & trailers) | /trucks | Truck | ✓ | ✓ | ✓ (read) |
| Hours of Service | /hos | Clock | ✓ | ✓ (read) | ✓ |
| Cycle Calculator | /cycle | CalendarRange | ✓ | ✓ | ✓ |
| Dispatch / Loads | /loads | Route | ✓ | ✓ | ✓ (read) |
| Documents | /documents | FileText | ✓ | ✓ | ✓ |
| Safety & Compliance | /safety | ShieldCheck | ✓ | — | ✓ |
| Reports | /reports | BarChart3 | ✓ | ✓ (ops/financial) | ✓ (HOS/compliance) |
| AI Assistant | /assistant | Sparkles | ✓ | ✓ | ✓ |
| Settings | /settings | Settings | ✓ (company, users, profile) | profile only | profile only |

Group headings: "Operations" (Dashboard, Drivers, Fleet, Loads), "Compliance" (HOS, Cycle, Documents, Safety), "Insights" (Reports, Assistant), "Admin" (Settings). The footer shows the company name and a "Demo data" pill when demo seed data is present (`company_settings.company_name` starts with `DEMO`).

### 6.6 Permissions (`src/lib/auth/permissions.ts`; the single map used by nav, pages and actions)
```ts
export const PERMISSIONS = {
  'users.manage': ['admin'], 'settings.manage': ['admin'],
  'drivers.write': ['admin','safety'], 'drivers.delete': ['admin'],
  'fleet.write': ['admin','dispatcher'], 'fleet.delete': ['admin'], 'assignments.write': ['admin','dispatcher'],
  'loads.write': ['admin','dispatcher'], 'loads.reopen': ['admin'],
  'duty_events.write': ['admin','safety'], 'corrections.request': ['admin','dispatcher','safety'],
  'corrections.review': ['admin','safety'],
  'documents.upload': ['admin','dispatcher','safety'], 'documents.review': ['admin','safety'], 'documents.delete': ['admin'],
  'violations.manage': ['admin','safety'], 'safety.access': ['admin','safety'], 'audit.read': ['admin','safety'],
  'reports.financial': ['admin','dispatcher'], 'reports.compliance': ['admin','safety'], 'reports.operations': ['admin','dispatcher','safety'],
  'ai.use': ['admin','dispatcher','safety'],
} as const satisfies Record<string, readonly AppRole[]>;
export function can(role: AppRole, p: keyof typeof PERMISSIONS): boolean;
```
pgTAP tests assert that this map and the RLS matrix agree.

---

## 7. Phase plan

### PHASE 1: Setup, design system, auth, app shell, dashboard (start now)

**1.1 Tooling** (files: `package.json`, `components.json`, `vitest.config.mts`, `eslint.config.mjs`, `.env.example`)
- `npx shadcn@latest init` (Tailwind v4, new-york style, CSS variables, `src/components/ui`).
- Add shadcn components: button, input, textarea, label, card, badge, table, dialog, alert-dialog, sheet, dropdown-menu, select, tabs, tooltip, skeleton, separator, avatar, sonner, popover, command, calendar, scroll-area, sidebar, breadcrumb, alert, form/field, checkbox, switch.
- Add dependencies: `@tanstack/react-table`, `clsx`, `tailwind-merge`, `class-variance-authority` (if not already added by shadcn), `tsx` (dev), `fast-check` (dev).
- Scripts: `typecheck` (`tsc --noEmit`), `test` (`vitest run`), `test:watch`, `test:db` (`supabase test db`), `db:reset` (`supabase db reset`), `db:types`, `bootstrap:admin` (`tsx scripts/bootstrap-admin.ts`), `seed:demo-users`.
- ESLint `no-restricted-imports` per the §1.1 rules.
- Before writing Next code, read `node_modules/next/dist/docs` for proxy, cookies, forbidden, server-actions and caching (AGENTS.md requires this).

**1.2 Supabase local** (`supabase/config.toml`)
- `supabase init`.
- `[auth] enable_signup = false`, `minimum_password_length = 12`, `site_url = "http://localhost:3000"`, `additional_redirect_urls = ["http://localhost:3000/auth/confirm"]`.
- Local email confirmations off. Storage enabled.
- **Risk:** local Supabase needs Docker. If the agent environment has no Docker, still write the migrations and pgTAP tests, validate SQL syntax, and mark `test:db` as "must run in CI or locally".

**1.3 Migrations:** all core files listed in §2.4 (`000100` to `001000`), plus `supabase/seed.sql` (§8). Generate `database.types.ts`.

**1.4 Supabase clients**
- `src/lib/supabase/client.ts`: `createBrowserClient<Database>`.
- `src/lib/supabase/server.ts`: async `createClient()` using `await cookies()`, with getAll/setAll and try/catch in setAll for RSC.
- `src/lib/supabase/middleware.ts`: `updateSession(request)`.
- `src/lib/supabase/admin.ts`: `server-only`, `createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } })`.

**1.5 Proxy** (`src/proxy.ts`): calls `updateSession`.
- Public paths: `/login`, `/forgot-password`, `/set-password`, `/auth/confirm`.
- `/` redirects to `/dashboard` or `/login`.
- Matcher excludes static assets.

**1.6 Auth DAL** (`src/lib/auth/`)
- `roles.ts`: `AppRole` type and role labels.
- `permissions.ts`: §6.6.
- `session.ts`: `getCurrentStaff` (cached), `requireStaff`, `requireRole`, `requirePermission`.
- `staff-context.tsx`: client provider plus `useStaff()`.

**1.7 Validation** (`src/lib/validation/`)
- `auth.ts` (login, set password ≥ 12 chars, forgot password).
- `users.ts` (invite: email, full_name, role; update role/active).
- `settings.ts` (company settings with IANA tz validation via `Intl.supportedValuesOf('timeZone')`).
- `common.ts` (pagination and search params, uuid, US state code).

**1.8 Auth pages and actions**
- `src/app/(auth)/layout.tsx`: split screen, navy brand panel with the TruckPilot AI logo mark, form card.
- `login/page.tsx` + `src/server/actions/auth.ts`:
  - `signIn` uses `signInWithPassword`. On success, check that the profile is active; if not, sign out and return an error.
  - Write `log_audit_event('auth.sign_in')`.
  - Redirect to a sanitized `next` value: same-origin path only.
- `signOut` action.
- `forgot-password/page.tsx` → `resetPasswordForEmail(email, { redirectTo: APP_URL + '/auth/confirm?next=/set-password' })`. Always show a generic success message (no account enumeration).
- `auth/confirm/route.ts` → `verifyOtp({ type, token_hash })` for `invite` and `recovery`, then redirect to `next`.
- `set-password/page.tsx` → `updateUser({ password })` → `/dashboard`.

**1.9 User bootstrap**
- `scripts/bootstrap-admin.ts`: reads `BOOTSTRAP_ADMIN_*`, then `auth.admin.createUser({ email, password, email_confirm: true, app_metadata: { app_role: 'admin' }, user_metadata: { full_name } })`. Idempotent: if the user exists, ensure the profile is admin and active.
- `scripts/seed-demo-users.ts` (local/dev only; refuses when `NODE_ENV=production` or the URL is not localhost unless `--force-demo`) creates:
  - `demo.admin@truckpilot-demo.test`
  - `demo.dispatcher@truckpilot-demo.test`
  - `demo.dispatcher2@truckpilot-demo.test`
  - `demo.safety@truckpilot-demo.test`
  - Password from the `DEMO_USER_PASSWORD` env var.
  - It then sets `drivers.dispatcher_id` for demo drivers.

**1.10 Settings (admin user management, required in Phase 1 because there is no signup)**
- `src/app/(app)/settings/page.tsx` redirects to `/settings/profile`.
- `settings/profile`: all roles; name, phone, change password.
- `settings/users`: admin only.
  - Table of profiles: name, email, role badge, active, last sign-in.
  - "Invite user" dialog → `src/server/actions/users.ts#inviteUser`: `requireRole(['admin'])` → zod → `admin.auth.admin.inviteUserByEmail(email, { data: { full_name }, redirectTo: APP_URL + '/auth/confirm?next=/set-password' })` → `admin.auth.admin.updateUserById(id, { app_metadata: { app_role } })` → update the profile role and `is_active = true` → audit `user.invited`.
  - An alternative "create with temporary password" dialog covers environments without SMTP. It sets `app_metadata.must_change_password = true` (service-role only, unlike user_metadata); `requireStaff()` sends the user to `/set-password?reason=temporary` until `setPassword` clears the flag (service role) and refreshes the session.
  - Change role, deactivate (also `admin.auth.admin.signOut`/ban) and reactivate. Guard against last-admin removal and against changing your own role.
- `settings/company`: admin only. Company name, USDOT, MC, home terminal timezone (searchable select), HOS cycle 60/7 or 70/8, day start time, rule toggles (with "requires verification" helper text), warning thresholds, expiry alert days.
- Queries: `src/server/queries/settings.ts#getCompanySettings`, `users.ts#listStaff`.

**1.11 App shell** (`src/app/(app)/layout.tsx`, `src/components/layout/*`)
- `app-sidebar.tsx`: shadcn Sidebar, navy, logo, grouped nav from `nav-config.ts`, filtered by role inside Suspense; active state uses `usePathname`.
- `topbar.tsx`, `breadcrumbs.tsx`, `user-menu.tsx` (name, role badge, profile, sign out), `notifications-bell.tsx` (unread count + popover list + "mark all read" action), `scope-toggle.tsx` (dispatcher; sets the `scope` searchParam), `page-header.tsx`.
- `src/app/(app)/forbidden.tsx` (or a redirect fallback) and `not-found.tsx`.
- Shared components (`src/components/shared/`): `stat-card.tsx`, `status-badge.tsx`, `empty-state.tsx`, `error-state.tsx`, `skeletons.tsx`, `data-table/*`, `confirm-dialog.tsx`, `demo-data-banner.tsx`.

**1.12 Dashboard** (`src/app/(app)/dashboard/{page,loading,error}.tsx`, `src/components/dashboard/*`, `src/server/queries/dashboard.ts`)
- Queries:
  - `getDashboardStats(scope)` → `rpc('get_dashboard_stats', { p_scope })`, zod-parsed.
  - `getFleetActivity(days)` → `rpc('get_fleet_activity')`.
  - `getDriverStatusOverview(scope)` → `v_driver_current_status`.
  - `getRecentActivity()` → `v_recent_activity`.
  - `getImportantNotifications()`.
  - `getHosAlerts(scope)` → `v_driver_hos_latest` joined to drivers.
- Layout:
  - Row 1: 10 stat cards in two rows of five on desktop and a 2-column grid on tablet. Each links to the filtered list (e.g. "Available drivers" → `/drivers?availability=available`; the target pages arrive in Phase 2/4 and show an honest "available in Phase X" empty state until then).
  - Row 2: Fleet activity chart (2/3 width) + driver status donut (1/3).
  - Row 3: HOS alerts, important notifications, recent activity.
- Every section is its own async server component inside `<Suspense>` with a matching skeleton and an error boundary (`catchError` or a section-level `error` wrapper). Each has an empty state, for example "No duty-status events recorded yet" or "HOS engine activates in Phase 3".
- Charts are client components (`'use client'`) that receive serializable props.

**1.13 Placeholder module pages:** each nav route gets a real page with `PageHeader` and an `EmptyState` ("This module is scheduled for Phase N"). It has no fake buttons and is protected by `requireRole` per the nav matrix.

**1.14 Tests (Phase 1)**
- Vitest:
  - `permissions.test.ts`: every permission maps to the expected roles; the nav filter per role.
  - `validation/*.test.ts`: login, invite, settings schemas, timezone validation.
  - `db-errors.test.ts`: error mapping.
  - `safe-redirect.test.ts`: the `next` param sanitizer rejects `//evil.com` and `https://...`.
  - `format/*.test.ts`.
- pgTAP (`supabase/tests/`):
  - `00_helpers.test.sql`: `is_staff`/`has_role` per role and for inactive users.
  - `01_profiles.test.sql`: self-update allowed for name only; role escalation blocked; last-admin guard; anon denied.
  - `02_settings.test.sql`: admin update only.
  - `03_append_only.test.sql`: update/delete on duty_status_events and audit_logs fails, even for the service role.
  - `04_dashboard.test.sql`: `get_dashboard_stats` counts against a fixture, including the `on_break` definition and `scope='mine'`.
  - `05_storage.test.sql`: bucket policies.
  - Simulate users with `set local role authenticated; set local request.jwt.claims = '{"sub":"<uuid>","role":"authenticated"}'`.

**Phase 1 acceptance criteria**
1. `npm run build`, `lint`, `typecheck` and `test` pass. `supabase db reset && supabase test db` passes where Docker exists.
2. Unauthenticated access to any `(app)` route redirects to `/login?next=...`. After login the user lands on `next` or `/dashboard`.
3. A deactivated user cannot sign in, and an existing session loses data access immediately (RLS returns nothing; the DAL redirects).
4. Admin can invite or create a user with a role, change roles and deactivate users. A dispatcher hitting `/settings/users` gets forbidden, and a direct server-action call is rejected (both DAL and RLS).
5. The sidebar shows exactly the items in §6.5 for each role.
6. Every dashboard number comes from `get_dashboard_stats` or `get_fleet_activity` on seeded demo data. Emptying the tables shows empty states, not zeros dressed up as data. HOS warnings show "—" plus an explanation.
7. Loading skeletons appear per section. A forced query error shows the section error state while the rest of the page still renders.
8. No secret appears in the client bundle: grep `.next/static` for `SUPABASE_SECRET`, `service_role`, `ANTHROPIC`.
9. Layout works at 1440 px, 1280 px, 1024 px (collapsed rail) and 768 px (sheet sidebar).

### PHASE 2: Drivers, trucks and trailers, assignments
- **Files:**
  - Pages: `src/app/(app)/drivers/{page,loading,error}.tsx`, `drivers/[driverId]/{page,loading}.tsx`, `trucks/page.tsx` (tabs Trucks | Trailers via `?tab=`), `trucks/[truckId]`, `trucks/trailers/[trailerId]`.
  - Components: `src/components/drivers/*` (DriversTable, DriverForm dialog, DriverHeader, DriverTabs, AssignmentCard, AssignEquipmentDialog), `src/components/fleet/*`.
  - Validation: `src/lib/validation/{drivers,fleet,assignments}.ts`.
  - Server: `src/server/queries/{drivers,fleet}.ts`, `src/server/actions/{drivers,fleet,assignments}.ts`.
- **Drivers list:**
  - Search by name, driver code or CDL (trgm).
  - Filters: employment status, availability, dispatcher ("My drivers" default for dispatchers), CDL expiring.
  - Columns: driver, code, phone, CDL state/number, CDL expiry badge, truck/trailer, co-driver, status, current duty status.
- **Driver detail tabs:**
  - Overview: profile and compliance dates.
  - Assignments: history table, plus assign and end.
  - Loads: Phase 4 content; empty state until then.
  - HOS: Phase 3 content.
  - Documents: Phase 4.
  - History: `audit_logs` for this driver, admin and Safety only.
- **Actions:**
  - create, edit.
  - deactivate (sets `inactive`/`terminated` with `termination_date`, ends active assignments).
  - hard delete (admin; only if there is no history; FK error → "Driver has history; deactivate instead").
  - assign truck/trailer/co-driver: closes the current assignment and inserts a new one in one RPC `assign_driver_equipment(...)` (invoker, transactional).
- **Trucks and trailers:** CRUD, status changes, current driver, inspection and registration due dates (feeding `v_compliance_expirations`).
- **Tests:**
  - zod schemas: CDL, VIN, state, dates.
  - Domain `src/domain/compliance/expiry.ts` (state from date and thresholds).
  - pgTAP RLS matrix for drivers, trucks, trailers and driver_assignments, per role.
  - Assignment uniqueness and co-driver guard.
- **Acceptance:**
  - Full CRUD works per role.
  - Duplicate driver code or CDL gives a friendly conflict error.
  - A dispatcher cannot create or edit drivers in the UI or through a direct call.
  - Every change appears in audit_logs.
  - Driver-related dashboard counts update after a change (`revalidatePath('/dashboard')`).
- **Known limitations (accepted):**
  - Not-found detail pages (`/drivers/<unknown id>`, `/trucks/<unknown id>`, `/trucks/trailers/<unknown id>`) render the not-found UI but answer **HTTP 200**, not 404. With `cacheComponents` (PPR) the static shell is streamed with status 200 before the dynamic part calls `notFound()`, and the status can no longer change. The page content (not-found UI) is correct; only the status code differs. Revisit if a crawler/monitoring need for real 404s appears (would require resolving the record before any shell is sent).
  - CDL numbers are compared in canonical form only (spaces and hyphens removed, upper-case) in both the app (`cdlNumberSchema`) and the DB (trigger + `drivers_cdl_number_format`); the original punctuation a user typed is not kept.

### PHASE 3: HOS engine, duty events, corrections, timeline, cycle calculator
- **Domain:** the full `src/domain/hos/*` per §5 plus the test catalogue in §5.5. Target ≥ 95% line coverage for `src/domain/hos`.
- **Services:** `src/server/services/hos.ts`
  - `getHosInput(driverId)` loads effective events for `now − 9 days` plus the last event before that window, together with settings and the driver tz.
  - `computeForDriver(driverId)` runs the engine, writes the snapshot with the service role (dedupe by `input_hash`), upserts engine violations (unique key), and fans out notifications (`hos_warning` / `hos_violation`, deduped per driver, shift and rule) to admin, safety and the driver's dispatcher.
  - `ensureFreshSnapshots({ driverIds?, maxAgeMinutes })`.
  - It runs after every duty-event insert and every correction approval.
- **Duty events entry (admin, safety):**
  - "Add duty status" dialog: status, local datetime in the driver tz (converted to UTC on the server), location, notes, PC/YM flag, adverse flag.
  - **ELD CSV import:** `src/lib/validation/eld-import.ts`. Columns: `driver_code,status,started_at_iso,location,source_ref`. A preview step shows row-level errors before commit. Committed rows get origin `eld_import` and are idempotent by `source_ref`.
- **Corrections:**
  - Any staff member can request one: edit, insert or void with a reason.
  - Safety or admin reviews it in a queue. The approve/reject dialog shows original vs proposed **and** the engine result before vs after (dry-run engine on a proposed event list in the server action).
  - `review_duty_correction` RPC:
    - SECURITY DEFINER; checks `has_role(admin,safety)` and that the correction is pending.
    - Independent-review rule: `reviewed_by <> requested_by` when `require_independent_correction_review`.
    - Sets `app.applying_correction` locally and inserts the new event (`origin='correction'`, `supersedes_event_id`, `correction_id`; `kind='void'` for voids).
    - Updates the correction, audits `duty_correction.approved`/`rejected`, and notifies the requester.
- **Timeline:** `src/components/hos/duty-timeline.tsx`.
  - SVG, 24 columns, 15-minute ticks, 4 rows (OFF, SB, D, ON), step line, per-row totals on the right, day navigation, timezone label.
  - Corrections in review mode show the original as a dashed overlay.
  - Accessible: a table fallback (`<details>` "View as table").
- **Pages:**
  - `/hos`: fleet HOS board. Table of drivers with status, drive/shift/break/cycle remaining as progress bars, alert badge, last event. Filters: alert level, my drivers.
  - `/hos/[driverId]`: clocks, timeline (last 8 days), events list with origin badges, corrections, violations, assumptions drawer, "Explain" panel driven by `explain.ts`.
  - `/cycle`: pick a driver. Shows the daily recap table (Mon 8h 15m, Tue 10h ...), clearly marked **Actual** rows vs **Projected** rows (distinct styling and legend), used/available, 34 h restart tracker (rest-in-progress progress bar), and "hours available tomorrow and next 7 days".
  - A "What-if" input ("add N hours on duty on date X") is run through the engine on a cloned event list. It is not persisted and is marked as a projection.
- **Dashboard:** switches HOS warnings and alerts to live snapshots; `hos_engine_active = true`.
- **Tests:**
  - The engine catalogue.
  - The correction RPC (pgTAP): pending only, role check, independence, original row untouched, effective view updated, audit row written.
  - Integration test: services with a mocked supabase that feed the effective view into the engine.
- **Acceptance:**
  - All §5.5 tests pass.
  - No code path updates or deletes a duty event.
  - Every correction shows original, proposed, reason, requester, status and timestamps.
  - The HOS page states the timezone and shows the disclaimer.

### PHASE 4: Dispatch, loads, documents
- **Loads:**
  - `/loads`: table with search by load number, broker or city; filters for status, date range (pickup), driver and "my drivers"; quick status chips with counts.
  - `/loads/new` or a dialog, `/loads/[loadId]`: detail, assignment card, status stepper, history timeline from `load_status_history`, documents, notes.
  - Actions: `createLoad`, `updateLoad`, `assignLoad` (driver, truck and trailer defaulting from the driver's current assignment; closes the previous assignment), `unassignLoad`, `updateLoadStatus` (validated by `src/domain/loads/status.ts` and the DB trigger), `cancelLoad` (requires a reason).
  - **HOS feasibility on assign:** `src/domain/loads/feasibility.ts` (pure). Estimated drive minutes = miles ÷ `planning_avg_speed_mph`, compared with the engine's `availableDrivingNowMin` and `cycleRemainingMin`. Results: "Sufficient / Insufficient / Needs reset before pickup". Always labelled "Estimate"; it never blocks, only warns.
- **Documents:**
  - `/documents`: table with type, title, linked driver/load/equipment, uploaded by and at, expiry badge, review status. Filters for type, expiry state and review status.
  - Upload dialog (drag and drop; pdf/jpg/png/webp up to 20 MB; type; links; issued and expires dates) using the signed-upload flow from §3.6.
  - Preview sheet: PDF in an `<iframe>` from a signed URL; images in `<img>`.
  - Review (admin, safety); archive; delete (admin).
  - Expiration alerts: a daily job (Phase 7 cron; for now on dashboard load, deduped) creates `document_expiring` and `cdl_expiring` notifications.
  - Tabs on driver and load detail pages reuse `DocumentsTable`.
- **Tests:**
  - Status transition table (domain + pgTAP keeping both in sync).
  - Feasibility domain.
  - Upload validation (MIME/size/path).
  - Storage policies.
  - The load RLS matrix.
- **Acceptance:**
  - A load cannot reach dispatched without an assignment.
  - Every status change creates a history row with its actor.
  - Revenue per mile shows on detail.
  - Documents are never publicly reachable (an unsigned URL returns 400/403).

### PHASE 5: Safety, reports, analytics
- **Safety** (`/safety`, admin and safety):
  - Dashboard cards: HOS warnings, open violations, pending corrections, log reviews due, missing documents, CDLs expiring, insurance expiring, medical cards expiring.
  - Tabs:
    - Violations queue (assign, investigate, change status with a required resolution note).
    - Log review: pick a driver and date range, view timeline and events, mark reviewed. This creates a `safety_reviews` row of type `log_review` with outcome and notes.
    - Investigations: safety_reviews CRUD plus append-only notes thread.
    - Corrections queue.
    - Expirations.
    - Missing documents, by rules in `src/domain/compliance/required-docs.ts`: each active driver must have a current `cdl` and `medical_card` document; each delivered load must have `bol` and `pod` within 72 h of delivery; trucks need `registration`, `insurance` and an `inspection_report` within 12 months. These are configurable constants; mark them "verify with Safety".
    - Driver compliance history: per-driver timeline of violations, reviews and corrections.
    - Audit trail: filterable `audit_logs` viewer with JSON diff.
- **Reports** (`/reports` with sub-routes), RPCs in a Phase 5 migration, all with a `from`/`to` date filter (local dates in company tz) and CSV export via `src/app/(app)/reports/[report]/export/route.ts`. The export route runs `requirePermission`, streams `text/csv` (RFC 4180 escaping in `src/domain/format/csv.ts`, which neutralizes cells starting with `= + - @`) and is audited `report.exported`.

| report | permission | contents |
|---|---|---|
| Driver activity | operations | per driver: drive, on-duty, off and SB hours, loads, miles |
| HOS usage | compliance | average daily drive and on-duty hours; drivers near limits |
| Cycle utilization | compliance | used vs limit per driver per day |
| Load performance | financial | loads by status, average transit |
| Miles driven | operations | loaded and deadhead miles per driver and truck |
| Revenue per load / per mile | financial | sum, average, by broker and driver |
| Delivery performance | operations | on-time % (`actual_delivery_at <= delivery_at + 15 min grace`, configurable constant) |
| Compliance events | compliance | violations, corrections and reviews by type and outcome |

  Each report page has a chart (Recharts), a table and a CSV button.
- **Tests:** report RPCs against fixtures (pgTAP), the CSV escaping domain, and the required-docs rules domain.
- **Acceptance:**
  - Every report matches hand-computed fixture values.
  - CSV opens correctly in Excel.
  - A dispatcher cannot open compliance reports or the safety module.

### PHASE 6: AI assistant, document analysis, summaries
- **Client:** `src/server/services/ai/client.ts` (`server-only`).
  - `new Anthropic()` reading `ANTHROPIC_API_KEY`. Model **`claude-opus-5-5`** (the default per the Claude API skill).
  - `thinking: { type: 'adaptive' }`. Set `output_config.effort` explicitly (`medium` for chat, `low` for document extraction).
  - Streaming with `.finalMessage()` where events are not needed.
  - Server-side refusal fallback: `betas: ['server-side-fallback-2026-07-01']`, `fallbacks: 'default'`. Always check `stop_reason` (`refusal`, `max_tokens`) before using content.
  - Use typed SDK errors (`Anthropic.RateLimitError` and so on) in a most-specific-first catch chain.
  - **Never** use forced `tool_choice` (400 on this model): use `auto`. Read-only tools set `strict: true`.
- **Assistant loop:**
  - A manual Messages-API tool loop in `src/server/services/ai/assistant.ts`. It is hosted by us, not Managed Agents, because every tool must run inside our server with the **user's RLS-scoped Supabase session**.
  - Route `src/app/api/assistant/route.ts` (POST, streams SSE), which runs `requirePermission('ai.use')` and checks `company_settings.ai_enabled`.
- **Tools (read-only, zod-validated inputs, executed with the user's client):**
  - `search_drivers(query)`
  - `get_driver_profile(driver_id)`
  - `get_driver_hos(driver_id)`: runs `computeHos` fresh and returns `HosResult` + `explain()` reasons.
  - `get_cycle_recap(driver_id)`
  - `get_driver_activity(driver_id, from, to)`: effective events and loads.
  - `check_load_feasibility(driver_id, load_id)`
  - `get_load(load_number)`
  - `list_loads(filters)`
  - `get_fleet_summary()`: dashboard stats.
  - `get_document_analysis(document_id)`
  - `list_open_compliance_items(driver_id?)`
  - **No write tools exist.**
- **System prompt rules:** answer only from tool results; quote numbers exactly as the engine returns them; never calculate HOS yourself; state the timezone; include the not-validated disclaimer for HOS answers; refuse requests to modify logs, reset hours or approve corrections and point to the correction workflow. Put stable content first for prompt caching; per-request data goes in messages.
- **Persistence:** `ai_conversations` / `ai_messages`. Audit `ai.query` with tool names (not full content).
- **Limits:** rate limit 30 requests per user per hour (in-memory or DB counter); max 8 tool iterations.
- **Document analysis:** `src/server/services/ai/document-analysis.ts`.
  - Downloads the object server-side and sends it as a PDF `document` block (base64) or an `image` block.
  - Structured output via `output_config.format`, using a zod JSON schema per type: BOL/POD (shipper, consignee, BOL number, dates, signatures present), rate confirmation (broker, rate, pickup/delivery), CDL/medical card (expiration date, class, state), insurance (insurer, policy number, effective and expiry dates).
  - Stored in `document_analyses`. The UI shows suggested values with an "Apply" button per field. Apply is a normal server action that updates `documents.expires_on` and similar after a human clicks; it is audited.
- **Summaries:** "Summarize last 7 days" on the driver page. It uses tool-gathered data only and shows "AI-generated; verify against logs".
- **UI** (`src/components/assistant/*`): chat with streaming markdown, tool-call chips ("Checked HOS for D-1042"), suggested prompts (the spec's example questions), driver context picker, conversation list.
- **Tests:**
  - Mock the Anthropic client: verify that the tool loop executes only read tools, enforces the iteration cap, handles refusal and `max_tokens`, and never calls mutation actions.
  - Schema validation of extraction output.
  - An eval set of 20 Q&A cases over seeded data where expected numbers come from the engine. Run it manually; it is billed.
- **Acceptance:**
  - Every numeric HOS answer in the eval equals the engine output.
  - There is no path from AI to any mutation.
  - The API key is not in the client bundle.

### PHASE 7: Security review, testing, production deployment
- **Security review checklist:**
  - RLS enabled on every public table (pgTAP `tests/99_rls_coverage.test.sql` iterates `pg_tables` and asserts `rowsecurity` plus at least one policy, or an explicit allow-list).
  - Every SECURITY DEFINER function has `set search_path = ''`.
  - Grants revoked from anon.
  - Storage policies verified.
  - Service-role usage greps clean.
  - Server actions all start with a DAL check (custom lint rule or test).
  - Supabase security advisors (`supabase db lint` / dashboard advisors) are clean.
  - Dependency audit.
  - Headers in `next.config.ts`: CSP (self + Supabase URL + `blob:` for previews), `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`.
  - Login throttling.
  - MFA enforcement for admins (optional).
  - Session timeout policy.
- **Testing:**
  - Playwright e2e (add `@playwright/test`): login and logout; role-based nav; driver CRUD; add duty events → HOS clocks; correction request → approve → timeline updated; load lifecycle; document upload and preview; report CSV; assistant smoke (mocked).
  - A full pgTAP RLS matrix per role and table.
  - Load test of the dashboard with 500 drivers and 90 days of events (target p95 < 1.5 s).
- **Operations:**
  - Vercel project with env vars (secrets server-only).
  - Supabase production project: `supabase db push`, PITR backups, SMTP for invites.
  - Vercel Cron (`/api/cron/daily`, protected by `CRON_SECRET`) for expiry notifications, snapshot pruning and orphan storage cleanup.
  - Error monitoring and logging.
  - Production bootstrap: `npm run bootstrap:admin` against production. **Demo seed is never run in production.**
- **Deliverables:** `docs/SECURITY.md`, `docs/HOS_ASSUMPTIONS.md` (generated from `assumptions[]`), `docs/RUNBOOK.md`.

---

## 8. Demo data policy

1. **Where it lives:** demo data exists only in `supabase/seed.sql` (applied by `supabase db reset` locally and in preview) and `scripts/seed-demo-users.ts`. It is never applied to production. The script refuses when `NODE_ENV=production` or when the Supabase URL is not local, unless `--force-demo` is given for a preview branch.
2. **Labelling:**
   - The company setting is `company_name = 'DEMO — Acme Freight (fictitious)'`.
   - Every seeded text field carries a marker: driver notes `'DEMO DATA — fictitious'`, load `special_instructions` prefixed `[DEMO]`, broker names suffixed `(Demo)`.
   - The UI shows a persistent "Demo data" banner while `company_name` starts with `DEMO`.
3. **Obviously fictitious values:**
   - Driver names from an obviously fake set, e.g. "Demo Driver Alpha", "Demo Driver Bravo"..., or clearly synthetic names like "Testy McTrucker".
   - Driver codes `DEMO-001`...
   - CDL numbers `DEMO0000001`... with state `TX` (the `DEMO` prefix marks them as fictitious).
   - Phones `+1 555-0100` to `555-0199` (reserved fictional range).
   - Emails `@truckpilot-demo.test` (`.test` is a reserved TLD).
   - VINs either `NULL` or regex-valid fictitious values such as `1DEMTRK0000000001`. Unit numbers `DEMO-T101`.
   - Brokers "Example Logistics (Demo)", "Sample Brokerage (Demo)".
   - USDOT and MC left NULL.
4. **Never seed** real carrier names, real DOT/MC numbers, real people, real addresses (use "123 Demo St, Dallas, TX"), or fabricated regulatory citations or claims.
5. **Volume:**
   - 12 drivers (10 active, 1 on_leave, 1 inactive), 2 with CDLs expiring within 30 days and 1 expired medical card.
   - 10 trucks, 12 trailers, 8 active assignments including 1 team.
   - 9 days of duty-status events for 8 drivers, generated relative to `now()` in SQL so the demo stays current. The scenarios cover: fresh driver, mid-shift driving, on break, sleeper berth, near the 11 h limit, a split-sleeper 7/3 pair, an out-of-cycle driver, and a 34 h restart in progress.
   - 25 loads across all statuses with history rows.
   - 1 pending and 1 approved correction.
   - Documents metadata only, with no objects; or 2 small generated placeholder PDFs labelled "DEMO DOCUMENT".
   - Demo notifications: a welcome message per demo user and one overdue-delivery notice for dispatchers; expiry alerts are generated by the app (`sync_document_expiry_alerts`), not seeded.
   - No hos_calculations: the engine computes them in Phase 3.
6. **Tests use their own fixtures:** pgTAP files create their own rows inside transactions. They never depend on the seed.

---

## 9. Open questions for the product owner (do not block Phase 1)
1. ~~Carrier operating schedule (60/7 vs 70/8)~~ **Decided 2026-12-21 by the product owner: 70-hour / 8-day** (matches the `company_settings.hos_cycle_rule` default `us_70_8`; 60/7 stays selectable in Settings). Still open: the 24-hour period start time (default: midnight, home terminal time).
2. Should dispatchers be able to enter manual duty-status events, or only Safety and admin (current plan: Safety and admin)?
3. Should the correction workflow require driver acknowledgement? FMCSA requires driver approval of carrier-proposed ELD edits; that is out of scope here because this system is not an ELD.
4. Required-document rules for "missing documents" (§Phase 5).
5. SMTP provider for invite emails in production.

### Critical files for implementation
- /home/user/truckpilot-ai/supabase/migrations/20261218000300_profiles_settings_auth.sql (role helpers, auth trigger, profile guard; the base of all RLS)
- /home/user/truckpilot-ai/supabase/migrations/20261218000500_hos.sql (append-only events, corrections, effective-event views)
- /home/user/truckpilot-ai/src/lib/auth/session.ts and /home/user/truckpilot-ai/src/lib/auth/permissions.ts (DAL and the single permission map)
- /home/user/truckpilot-ai/src/proxy.ts with /home/user/truckpilot-ai/src/lib/supabase/{server,middleware,admin}.ts (session flow under Next 16.5 and Cache Components)
- /home/user/truckpilot-ai/src/domain/hos/compute.ts (deterministic engine, Phase 3)


### Phase 5 verification follow-ups (low, deferred to Phase 7)
- L-1: DB requires a violation resolution note only for dismissed/resolved; the server action requires a note on every status change. Decide whether every status change needs a note at DB level.
- I-2: export route comment says 401 for signed-out callers; the proxy redirects (307) first.
- I-3: revenue / driver activity inner-join the active load assignment; delivery performance left-joins. Align once delivered loads without assignments are possible.
- I-4: CSV neutralization does not cover a leading space before `=`; consider trimming before the check.

### Phase 6 verification follow-ups
- Fixed in `20261225000900_phase6_fixes.sql`: `document_analyses` and `ai_messages` are written only by the server (service-role client after authorization / ownership checks); signed-in users have no INSERT on either, so AI suggestions and replayed conversation history can't be forged through the REST API. The assistant replays only the newest 20 complete turns (≤150k chars, never splitting a tool_use/tool_result pair), runs at most 6 tool calls per round, consumes the hourly quota only after the request is validated, and its system prompt treats all tool-result text as untrusted data.
- Model id stays `claude-opus-5-5` as planned. The newer `claude-opus-5-6` requires 30-day data retention — owner decision before switching.
- Safety users see load rates in the loads UI, while the AI tools hide rates from safety. Product decision pending: align the UI with the AI (hide) or let the AI show rates to safety.
- Pending an `ANTHROPIC_API_KEY`: a live API smoke test (assistant chat, document analysis, driver summary) and the billed eval `npm run ai:eval` (scripts/ai-eval.ts). All automated tests use a mocked client.
