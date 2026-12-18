# Phase 1 — work split between parallel agents

Three agents work at the same time in this repo. Each one edits ONLY the files it owns. If you need something in a file you don't own, code against the contract in `docs/ARCHITECTURE_PLAN.md` and mention the need in your final report — do not edit the other agent's files.

Source of truth: `docs/ARCHITECTURE_PLAN.md` (single-company internal system; roles admin/dispatcher/safety; drivers never log in). Phase 1 tasks are in §7 "PHASE 1". Next.js 16.5 with `cacheComponents: true`: read `AGENTS.md` and the relevant files in `node_modules/next/dist/docs/` before writing Next code (proxy.ts instead of middleware.ts, Suspense around cookies()/session reads, no `runtime`/`dynamic` exports). Tailwind v4 (tokens in `src/app/globals.css`), shadcn style `radix-nova` (use `field.tsx` + react-hook-form `Controller` for forms; there is no `form.tsx`).

## Ownership

| Agent | Owns |
|---|---|
| **DB** | `supabase/**` (config, migrations, seed.sql, tests), `src/lib/supabase/database.types.ts` |
| **AUTH** | `src/lib/supabase/{client,server,middleware,admin}.ts`, `src/proxy.ts`, `src/lib/auth/**`, `src/lib/validation/**`, `src/lib/utils/{action-result,db-errors,env,safe-redirect}.ts`, `src/server/env.ts`, `src/app/(auth)/**`, `src/app/(app)/settings/**`, `src/components/settings/**`, `src/server/queries/{settings,users}.ts`, `src/server/actions/{auth,users,settings,profile}.ts`, `scripts/**`, `package.json` + `package-lock.json` (sole owner: other agents send script/dep requests in their report), `eslint.config.mjs`, `.env.example`, `.env.local` |
| **UI** | `src/app/globals.css`, `src/app/layout.tsx`, `src/app/page.tsx`, `src/app/(app)/layout.tsx` + `(app)/not-found.tsx`/`forbidden.tsx`, `src/app/(app)/{dashboard,drivers,trucks,hos,cycle,loads,documents,safety,reports,assistant}/**`, `src/components/layout/**`, `src/components/shared/**`, `src/components/dashboard/**`, `src/server/queries/{dashboard,notifications}.ts`, `src/server/actions/notifications.ts`, `src/domain/format/**`, `src/lib/utils/status-styles.ts` |

`src/components/ui/**` (shadcn) is shared read-only; if a missing shadcn component is needed, UI agent adds it.

## Interfaces between agents (from the plan)
- AUTH writes FIRST (within its first steps) `src/lib/auth/roles.ts` (`AppRole`, labels), `src/lib/auth/permissions.ts` (§6.6 `PERMISSIONS`, `can`), `src/lib/auth/session.ts` (`getCurrentStaff(): Promise<StaffSession|null>` cached, `requireStaff()`, `requireRole(roles)`, `requirePermission(p)`; `StaffSession = { userId, email, fullName, role }`), `src/lib/auth/staff-context.tsx` (`StaffProvider`, `useStaff()`), `src/lib/supabase/server.ts` (`createClient()`), `src/lib/utils/action-result.ts`. UI agent imports these; if they don't exist yet, wait and check again rather than creating them.
- DB produces migrations + `database.types.ts` FIRST, then seed and pgTAP tests. Until types exist, other agents may type query results with local zod schemas.
- AUTH owns the settings pages but they render inside UI's `(app)/layout.tsx` shell and should use UI's shared components (`PageHeader`, `EmptyState`, `StatusBadge`, data table) once they exist.

## Local environment
- Local Supabase is running in Docker (project_id `truckpilot-ai`). Details: `/tmp/claude-0/s/233697148263/scratchpad/LOCAL_DB.md`. API `http://127.0.0.1:54321`, DB `postgresql://postgres:postgres@127.0.0.1:54322/postgres`. Every `supabase` CLI command needs `SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io SUPABASE_TELEMETRY_DISABLED=1`. Node fetches to 127.0.0.1 need `NO_PROXY=127.0.0.1,localhost`.
- Only the DB agent runs `supabase db reset`. Others may read the DB.
- Do NOT run `git commit` — the coordinator commits after verification. Do not run `npm install` unless you are AUTH.
- While others are mid-edit, `typecheck`/`build` may fail in files you don't own: ignore those, make your own files clean, and report.
