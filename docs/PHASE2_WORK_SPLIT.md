# Phase 2 — work split between parallel agents

Source of truth: `docs/ARCHITECTURE_PLAN.md` §7 "PHASE 2" (plus §2 schema, §3 RLS, §6 design system, §6.6 permissions). Phase 1 is done and verified (git `1ea4b6f`): reuse what exists — `src/lib/auth/*` (requireRole, authorizeAction, can), `src/components/shared/*` (PageHeader, DataTable with URL state, StatusBadge, EmptyState, ConfirmDialog, skeletons), `src/lib/utils/{action-result,db-errors}.ts`, `src/server/queries/records.ts`, `src/components/layout/nav-config.ts` (rolesForRoute). Next.js 16.5 with `cacheComponents` + `authInterrupts`: read `AGENTS.md` and `node_modules/next/dist/docs/` before writing Next code. Forms: shadcn `field.tsx` + react-hook-form `Controller` + zodResolver (no `form.tsx`). `@tanstack/react-table` is installed.

## Ownership

| Agent | Owns |
|---|---|
| **DRIVERS** | `src/app/(app)/drivers/**`, `src/components/drivers/**`, `src/lib/validation/{drivers,assignments}.ts`, `src/server/queries/drivers.ts`, `src/server/actions/{drivers,assignments}.ts`, `src/domain/compliance/**`, all new `supabase/migrations/*` and `supabase/tests/*` for Phase 2 (incl. `assign_driver_equipment` RPC), `src/lib/supabase/database.types.ts` regeneration, `package.json` |
| **FLEET** | `src/app/(app)/trucks/**`, `src/components/fleet/**`, `src/lib/validation/fleet.ts`, `src/server/queries/fleet.ts`, `src/server/actions/fleet.ts` |

Shared files (`src/components/shared/**`, `src/server/queries/records.ts`, nav-config): small additive changes allowed if needed; mention them in your report. If FLEET needs a DB change, it asks DRIVERS in its report (coordinator relays) — don't write migrations.

## Local environment
- The container was restarted: Docker and Supabase are DOWN. DRIVERS starts them first: `nohup setsid dockerd > /tmp/claude-0/s/233697148263/scratchpad/dockerd.log 2>&1 < /dev/null &`, wait for `docker ps`, then from the repo root `SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io SUPABASE_TELEMETRY_DISABLED=1 npx supabase start -x studio,imgproxy,edge-runtime,logflare,vector,realtime,supavisor,mailpit`. FLEET waits until `docker ps` lists the supabase containers before touching the DB.
- API `http://127.0.0.1:54321`, DB `postgresql://postgres:postgres@127.0.0.1:54322/postgres`. Node fetches need `NO_PROXY=127.0.0.1,localhost`. Keys and details: `/tmp/claude-0/s/233697148263/scratchpad/LOCAL_DB.md` and `.env.local`.
- Only DRIVERS runs `npm run db:reset`; after any reset run `npm run seed:demo-users`. Demo logins: demo.admin / demo.dispatcher / demo.dispatcher2 / demo.safety @truckpilot-demo.test, password `DEMO_USER_PASSWORD` in `.env.local` (never print it).
- Dev servers: DRIVERS uses port 3510, FLEET 3520. Stop only your own.
- **`.next` is single-user.** Only one `next build` / `next start` may use the repo's `.next` at a time: a parallel build overwrites the chunks a running server serves (pages stop hydrating; server-action IDs go stale). A parallel agent that needs a production build must build into a copy of the repo (e.g. `rsync -a --exclude .next --exclude node_modules ./ <copy>/ && ln -s "$PWD/node_modules" <copy>/node_modules`, then build/start there), or coordinate so only one runs. `next dev` must not run alongside a build in the same directory either.
- Do NOT `git commit`. Failures in the other agent's files while it is mid-edit: ignore, report.
