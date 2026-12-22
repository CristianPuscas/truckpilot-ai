# Phase 5 — work split between parallel agents

Branch: `phase5-wip` (from main @ 0f1ab2a = Phases 1–4 verified). Don't commit, don't switch branches.

Source of truth: `docs/ARCHITECTURE_PLAN.md` §7 "PHASE 5" (Safety module, Reports, tests, acceptance), §2/§3 for violations / safety_reviews / safety_review_notes / audit_logs, §6.6 permissions (safety.access = admin+safety; audit.read = admin+safety; reports.financial = admin+dispatcher; reports.compliance = admin+safety; reports.operations = all). Reuse existing code: HOS `src/server/queries/hos.ts` + engine (never re-derive hours), `src/components/hos/*` (timeline, CorrectionList), `/documents/expirations` + `src/server/queries/compliance.ts`, `src/domain/compliance/expiry.ts`, shared DataTable/PageHeader/StatusBadge/EmptyState, authorizeAction + zod + RLS + ActionResult. Replace placeholders `src/app/(app)/safety/**` and `src/app/(app)/reports/**`. Spec decisions: SPEC §11 — never silently modify logs; every correction keeps original/proposed/reason/requester/status/timestamps.

## Ownership
| Agent | Owns |
|---|---|
| **SAFETY** | `src/app/(app)/safety/**`, `src/components/safety/**`, `src/domain/compliance/required-docs.ts` (+tests), `src/lib/validation/safety.ts`, `src/server/queries/safety.ts`, `src/server/actions/safety.ts`, Phase 5 safety migrations/pgTAP named `2026122400xxxx_phase5_safety*.sql` (suffix 0100–0400), `package.json` |
| **REPORTS** | `src/app/(app)/reports/**` (incl. `[report]/export/route.ts`), `src/components/reports/**`, `src/domain/format/csv.ts` (+tests), `src/domain/reports/**`, `src/lib/validation/reports.ts`, `src/server/queries/reports.ts`, Phase 5 reports migrations/pgTAP named `2026122400xxxx_phase5_reports*.sql` (suffix 0500+) |

`src/lib/supabase/database.types.ts`: whoever changes schema regenerates it right before final verification (`npx oxfmt` to keep diffs small).

## Local environment
- Docker + local Supabase running. API `http://127.0.0.1:54321`, DB `postgresql://postgres:postgres@127.0.0.1:54322/postgres`; `NO_PROXY=127.0.0.1,localhost`; details `/tmp/claude-0/s/233697148263/scratchpad/LOCAL_DB.md`, `.env.local`. Supabase CLI needs `SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io SUPABASE_TELEMETRY_DISABLED=1`.
- Only SAFETY runs `npm run db:reset` (then `npm run seed:demo-users`); REPORTS applies migrations with `npx supabase migration up`. Demo logins demo.admin / demo.dispatcher / demo.safety @truckpilot-demo.test, password `DEMO_USER_PASSWORD` in `.env.local` (never print it).
- `.next` is single-user: SAFETY builds/serves from the repo on port 4110; REPORTS from a copy (`/tmp/claude-0/s/233697148263/scratchpad/sync-copy.sh` approach) on port 4120. Stop only your own servers by PID.
- Usage is limited this week: be economical — targeted reads, no redundant full-suite reruns; one full gate run at the end.
