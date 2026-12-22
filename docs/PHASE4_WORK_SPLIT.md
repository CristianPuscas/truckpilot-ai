# Phase 4 — work split between parallel agents

Branch: `phase4-wip` (from main @ bfe24ac = Phases 1–3 verified). Don't commit, don't switch branches.

Source of truth: `docs/ARCHITECTURE_PLAN.md` §7 "PHASE 4" (loads, HOS feasibility, documents, acceptance) plus §2/§3 for loads / load_assignments / load_status_history / documents / storage policies (§3.6), §6.6 permissions (loads.write = admin+dispatcher; documents.upload = admin+dispatcher+safety; documents.review = admin+safety; documents.delete = admin). Reuse Phase 1–3 patterns: authorizeAction + zod + RLS + ActionResult, shared DataTable / PageHeader / StatusBadge / EmptyState, `src/server/queries/hos.ts` + engine for HOS numbers (never re-derive hours), `src/domain/compliance/expiry.ts` for expiry states. Existing placeholders to replace: `src/app/(app)/loads/**` (incl. `loads/[loadId]`), `src/app/(app)/documents/**`, the Loads and Documents tabs on `/drivers/[driverId]`.

## Ownership

| Agent | Owns |
|---|---|
| **LOADS** | `src/app/(app)/loads/**`, `src/components/loads/**`, `src/domain/loads/**` (status transitions mirror of the DB trigger + `feasibility.ts`), `src/lib/validation/loads.ts`, `src/server/queries/loads.ts`, `src/server/actions/loads.ts`, the **Loads tab** on driver detail (`src/components/drivers/*` loads tab only), Phase 4 **loads** migrations/pgTAP (name them `2026122300xxxx_phase4_loads*.sql`), `package.json` |
| **DOCS** | `src/app/(app)/documents/**`, `src/components/documents/**` (incl. a reusable `DocumentsTable` + `DocumentUploadDialog` + `DocumentPreviewSheet`), `src/lib/validation/documents.ts`, `src/server/queries/documents.ts`, `src/server/actions/documents.ts`, `src/server/services/document-alerts.ts` (expiry notifications on dashboard load, deduped), the **Documents tab** on driver detail, Phase 4 **documents/storage** migrations/pgTAP (name them `2026122300xxxx_phase4_documents*.sql`, numbered after LOADS' — use suffix numbers 0500+) |

Interface: LOADS embeds DOCS' `DocumentsTable` (props: `{ loadId?, driverId?, truckId?, trailerId?, canUpload, canReview, canDelete }`) and `DocumentUploadDialog` (same link props) in the load detail Documents section — if not there yet, leave a clearly marked slot and check again before finishing. `src/lib/supabase/database.types.ts`: whoever changes schema regenerates it; coordinate by regenerating right before your final verification (format with `npx oxfmt` to keep diffs small).

## Local environment
- Docker + local Supabase are running. API `http://127.0.0.1:54321`, DB `postgresql://postgres:postgres@127.0.0.1:54322/postgres`; `NO_PROXY=127.0.0.1,localhost` for node; details `/tmp/claude-0/s/233697148263/scratchpad/LOCAL_DB.md`, `.env.local`. Supabase CLI needs `SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io SUPABASE_TELEMETRY_DISABLED=1`.
- DB resets: only LOADS runs `npm run db:reset` (then `npm run seed:demo-users`); DOCS applies its migrations with `npx supabase migration up` and asks the coordinator (in its report) if it needs a reset. Demo logins demo.admin / demo.dispatcher / demo.safety @truckpilot-demo.test, password `DEMO_USER_PASSWORD` in `.env.local` (never print it).
- **`.next` is single-user**: LOADS builds/serves from the repo on port 4010; DOCS builds/serves from a copy (see the sync approach in `/tmp/claude-0/s/233697148263/scratchpad/sync-copy.sh`: tar copy, `cp -al` node_modules, pinned turbopack.root) on port 4020. Stop only your own servers by PID.
- Failures in the other agent's files while it is mid-edit: ignore, report.
