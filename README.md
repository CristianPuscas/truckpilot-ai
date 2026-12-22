# TruckPilot AI

Multi-tenant trucking management SaaS (drivers, loads, Hours of Service, DOT compliance, documents, fleet operations).

Product spec: [docs/SPEC.md](docs/SPEC.md)

## Stack

Next.js (App Router) · TypeScript · Tailwind CSS v4 · shadcn/ui · Supabase (Postgres, Auth, Storage, RLS) · Zod · Recharts · Vitest · Anthropic API (server-only)

## Getting started

```bash
cp .env.example .env.local   # fill in Supabase + Anthropic keys
npm install
npm run dev
```

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` | Production build |
| `npm run lint` | ESLint |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` / `npm run test:watch` | Vitest unit tests (`src/**/*.test.ts`) |
| `npm run test:e2e` | Playwright browser checks in `e2e/` against a running server (see [End-to-end tests](#end-to-end-tests-playwright)) |
| `npm run docs:hos-assumptions` / `docs:hos-assumptions:check` | Regenerate `docs/HOS_ASSUMPTIONS.md` from the engine's `assumptions[]` / fail if it is out of date |
| `npm run loadtest:data` | Seed the load-test fleet (500 drivers, 90 days of events) into a **local** database |
| `npm run loadtest` | Dashboard load test against a running server (target p95 < 1.5 s); see `docs/RUNBOOK.md` |

### End-to-end tests (Playwright)

The specs in `e2e/` drive an already running server; they never start one.

```bash
npm run build && npm run start -- -p 3800    # in another terminal
E2E_BASE_URL=http://localhost:3800 \
E2E_ADMIN_EMAIL=demo.admin@truckpilot-demo.test \
E2E_DISPATCHER_EMAIL=demo.dispatcher@truckpilot-demo.test \
E2E_SAFETY_EMAIL=demo.safety@truckpilot-demo.test \
E2E_PASSWORD=... \
npm run test:e2e
```

| Variable | Used by |
| --- | --- |
| `E2E_BASE_URL` | All specs (default `http://localhost:3000`) |
| `E2E_EMAIL`, `E2E_PASSWORD` | `auth-no-js.spec.ts`: the successful no-JS sign-in case (skipped if unset) |
| `E2E_ADMIN_EMAIL`, `E2E_DISPATCHER_EMAIL`, `E2E_SAFETY_EMAIL`, `E2E_PASSWORD` | `drivers.spec.ts`, `fleet.spec.ts` (Phase 2 role checks; skipped unless all are set). With the local demo users (`npm run seed:demo-users`) the password is `DEMO_USER_PASSWORD` from `.env.local`. |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Cleanup of the Phase 2 specs (signed in as the admin user, RLS applies). Read from `.env.local` automatically when not set; must point at the same database as the server under test. |

The Phase 2 specs create rows tagged `QA-E2E-<run>-*` (drivers, trucks, one assignment)
and delete them in `afterAll`, including rows the UI deliberately can't delete (a driver
with assignment history). Audit-log entries for those changes stay, as audit logs are
append-only. Point them only at a local or staging database.

### One `.next` per build

`next build` and `next start` read and write the repo's `.next` directory. Only one
`next build` / `next start` may use it at a time: a second build overwrites the chunks a
running server is serving (pages then fail to hydrate, and stale server-action IDs break
forms). Parallel agents or a second checkout must build into a copy of the repo (e.g.
`rsync -a --exclude .next ./ /tmp/tp-copy/ && cd /tmp/tp-copy && npm run build`), or wait
for the other server to stop. Don't run `next dev` alongside a build in the same
directory either.

## Deployment

Production runs on **Vercel + Supabase cloud**. The step-by-step guide — Supabase
project, `supabase link` / `db push`, auth + SMTP settings, storage and backups, Vercel
env vars (which are server-only), cron, first deploy, `npm run bootstrap:admin`, the AI
assistant, monitoring, incidents, key rotation and restores — is
**[docs/RUNBOOK.md](docs/RUNBOOK.md)**.

**Free self-hosting** (single company, $0/month: Oracle Cloud Always Free VM + Docker +
Caddy HTTPS + Supabase Free, with cron and backups): **[docs/SELF_HOSTING.md](docs/SELF_HOSTING.md)**
(Romanian), files in [`deploy/selfhost/`](deploy/selfhost).

- Scheduled jobs: `vercel.json` calls `/api/cron/daily` (HOS snapshot refresh and
  held-violation re-check, document/CDL/medical expiry alerts, snapshot pruning, upload
  intent and orphan-object cleanup, AI log pruning). `/api/cron/hourly` (HOS refresh
  only) can be added on Vercel Pro. Both require `Authorization: Bearer $CRON_SECRET`.
- Optional security tuning (defaults apply when unset; see [docs/SECURITY.md](docs/SECURITY.md)):
  `LOGIN_MAX_FAILURES` (failed sign-ins per email + IP before throttling, default 5),
  `LOGIN_WINDOW_MINUTES` (throttling window, default 15) and
  `SESSION_IDLE_TIMEOUT_MINUTES` (idle sign-out, default 720 = 12 h; 0 = off).
- Production deployments validate their environment at startup and refuse to start on
  a misconfiguration (variable names only are logged), see `src/instrumentation.ts`.
- The demo seed (`supabase/seed.sql`, `npm run seed:demo-users`) is **never** run in
  production.
- HOS assumptions for the Safety sign-off: [docs/HOS_ASSUMPTIONS.md](docs/HOS_ASSUMPTIONS.md)
  (generated: `npx tsx scripts/gen-hos-assumptions.ts`).
