# Phase 7 — work split between parallel agents

Branch: `phase7-wip` (from main @ efde99b = Phases 1–6 verified). Don't commit, don't switch branches.

Source of truth: `docs/ARCHITECTURE_PLAN.md` §7 "PHASE 7" plus the "Phase 5 verification follow-ups" and "Phase 6 verification follow-ups" sections at the end of that file, and the open items from earlier phases (held HOS violations re-checked only on dashboard load; document expiry alerts and orphan storage cleanup waiting for a cron). Product decisions still pending with the owner (do NOT decide them, just keep them documented): model id (`claude-opus-5-5` kept), whether safety sees load rates in the UI, report rules marked "verify with Safety/Operations".

## Ownership
| Agent | Owns |
|---|---|
| **SECURITY** | `next.config.ts` (security headers/CSP), `package.json` + `package-lock.json` (dependency audit/upgrades; OPS sends script requests in its report), `eslint.config.mjs`, login throttling + session timeout (`src/lib/auth/**`, `src/server/actions/auth.ts`, `src/proxy.ts`, `src/lib/supabase/middleware.ts`), security migrations/pgTAP `20261226000100–0400` (incl. `supabase/tests/99_rls_coverage.test.sql`), fixes for the Phase 5 follow-ups (L-1, I-2, I-3, I-4), any security bug it finds anywhere (minimal fix, listed in report), `docs/SECURITY.md` |
| **OPS** | `src/app/api/cron/**`, `src/server/services/jobs/**`, `vercel.json`, `src/server/env.ts` additions (CRON_SECRET etc.), ops migrations/pgTAP `20261226000500+` (e.g. snapshot pruning helpers), `scripts/**` new files (load test, HOS assumptions doc generator — run via `npx tsx`), `docs/RUNBOOK.md`, `docs/HOS_ASSUMPTIONS.md`, `.env.example` additions, README deployment section |

## Local environment
- Docker + local Supabase running. `NO_PROXY=127.0.0.1,localhost`; details `/tmp/claude-0/s/233697148263/scratchpad/LOCAL_DB.md`, `.env.local`. Supabase CLI needs `SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io SUPABASE_TELEMETRY_DISABLED=1`.
- Only SECURITY runs `npm run db:reset` (then `npm run seed:demo-users`); OPS applies migrations with `npx supabase migration up`. Demo logins demo.admin / demo.dispatcher / demo.safety @truckpilot-demo.test, password `DEMO_USER_PASSWORD` in `.env.local` (never print it).
- `.next` is single-user: SECURITY builds/serves from the repo on port 4310; OPS from a copy (`/tmp/claude-0/s/233697148263/scratchpad/sync-copy.sh` approach) on port 4320. Stop only your own servers by PID.
- The repo is PUBLIC: never write real-looking keys/tokens/passwords into any file (use obviously fake placeholders in docs/tests).
- Be economical: targeted reads, one full gate run at the end.
