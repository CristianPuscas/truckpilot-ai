# TruckPilot AI — Operations runbook

Step-by-step production setup and day-2 operations for one company's deployment:
**Next.js on Vercel + Supabase cloud**. Every value below in `<angle brackets>` is a
placeholder: never paste real keys, passwords or tokens into this file, a ticket, a
commit or a chat.

Related: [SECURITY.md](SECURITY.md) · [HOS_ASSUMPTIONS.md](HOS_ASSUMPTIONS.md) ·
[ARCHITECTURE_PLAN.md](ARCHITECTURE_PLAN.md) §7 PHASE 7.

> **Free alternative to Vercel:** [SELF_HOSTING.md](SELF_HOSTING.md) (Romanian) runs the
> app in Docker behind Caddy on an Oracle Cloud Always Free VM with Supabase Free, plus
> system-cron jobs and backups (`deploy/selfhost/`). §1 of this runbook (Supabase project
> and auth settings) applies to both.

> **Demo seed is never run in production.** `supabase/seed.sql` and
> `npm run seed:demo-users` are for local / preview databases only. `supabase db push`
> does not run the seed; never run `supabase db reset --linked` against production.

---

## 0. Prerequisites

- Node.js 22 LTS and npm; a checkout of this repository on the release commit.
- Supabase CLI (bundled: `npx supabase --version`), a Supabase account with an
  organization on a paid plan if you need PITR (Pro + PITR add-on).
- Vercel account (Hobby works for a single daily cron; Pro for hourly crons, longer
  functions and team access) and optionally the Vercel CLI (`npx vercel`).
- An SMTP provider for invite / password-reset email (Supabase's built-in mailer is
  rate-limited and meant for testing only).
- `openssl` (to generate `CRON_SECRET`).

Keep a private password manager entry per environment for: database password,
Supabase secret key, `CRON_SECRET`, Anthropic key, SMTP credentials.

---

## 1. Supabase production project

### 1.1 Create the project

1. Supabase dashboard → **New project**. Name `truckpilot-prod`, region close to the
   Vercel region you will use (e.g. `us-east-1` with Vercel `iad1`), generate a strong
   database password and store it in the password manager.
2. Note the **project ref** (`<project-ref>`, the subdomain of
   `https://<project-ref>.supabase.co`).
3. Project Settings → **API Keys**: copy the **publishable** key (`sb_publishable_…`,
   or the legacy `anon` JWT) and create/copy a **secret** key (`sb_secret_…`, or the
   legacy `service_role` JWT). The secret key bypasses RLS: it goes only into Vercel
   server env vars, never into anything prefixed `NEXT_PUBLIC_`.

### 1.2 Link and push the schema

```bash
npx supabase login                                   # opens the browser once
npx supabase link --project-ref <project-ref>        # asks for the DB password
npx supabase db push --dry-run                       # review the migration list
npx supabase db push                                 # applies supabase/migrations/* in order
npx supabase migration list                          # local and remote must match
```

`db push` applies **migrations only** (no seed). Re-run it for every release that adds
files under `supabase/migrations/`. Never edit an applied migration; add a new one.

Check the advisors after every push (Dashboard → Advisors → Security / Performance, or
`npx supabase db lint --linked`). Expected: no errors; see SECURITY.md for accepted
warnings.

### 1.3 Auth settings (Dashboard → Authentication)

| Setting | Value |
|---|---|
| Sign In / Providers → **Allow new users to sign up** | **Off** (accounts are created by an admin) |
| Email provider | On. Confirm email: on (invites confirm the address) |
| Anonymous sign-ins, phone, OAuth providers | Off |
| Minimum password length | 12 (matches `supabase/config.jsonc`) |
| URL Configuration → **Site URL** | `https://<app-domain>` |
| URL Configuration → **Redirect URLs** | `https://<app-domain>/auth/confirm` (add the preview pattern only if previews use this project — they should not) |
| Sessions → JWT expiry | 3600 s; refresh token rotation on, reuse interval 10 s |
| Rate limits | Keep defaults or tighten; the app also throttles logins (SECURITY.md) |
| Multi-factor | Optional TOTP for admins (SECURITY.md) |

**Email templates** (Authentication → Emails → Templates): paste the HTML from
`supabase/templates/invite.html` (subject "You have been invited to TruckPilot AI") and
`supabase/templates/recovery.html` (subject "Reset your TruckPilot AI password"). They
link to `{{ .SiteURL }}/auth/confirm?...`, so the Site URL above must be the app URL.

**SMTP** (Authentication → Emails → SMTP Settings): enable custom SMTP with your
provider's host, port (587), username, password, sender `no-reply@<your-domain>` and a
sender name. Send yourself a password reset to confirm delivery (and SPF/DKIM for the
sender domain at your DNS provider).

### 1.4 Storage

`db push` creates the private `documents` bucket and its policies (migration
`20261218000700_documents_storage.sql`). Verify:

```sql
-- Dashboard → SQL editor
select id, public, file_size_limit, allowed_mime_types from storage.buckets;
-- expected: documents | false | 20971520 | {application/pdf,image/jpeg,image/png,image/webp}
select policyname, cmd from pg_policies where schemaname = 'storage' and tablename = 'objects' order by 1;
```

The bucket must stay **private** (documents are served through short-lived signed URLs).

### 1.5 Backups and PITR

- Daily backups are included on paid plans (Dashboard → Database → Backups).
- Enable **Point-in-Time Recovery** (Pro plan + PITR add-on) for an RPO of minutes.
  Record the retention window here: `<PITR retention, e.g. 7 days>`.
- Storage objects are **not** part of database backups. If documents must be
  recoverable, schedule an export of the `documents` bucket (e.g. a weekly
  `rclone sync` from the Storage S3 endpoint to a bucket you control) and note it here.

---

## 2. Vercel project

### 2.1 Create and connect

1. Vercel → **Add New → Project** → import the Git repository. Framework preset:
   Next.js. Build command `npm run build`, install `npm ci`, output default.
2. Region (Settings → Functions): the one nearest the Supabase region.
3. Production branch: `main`. Preview deployments must **not** use the production
   Supabase keys (give Preview its own Supabase project or leave it unconfigured).

### 2.2 Environment variables (Settings → Environment Variables, scope **Production**)

| Name | Value | Exposure |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<project-ref>.supabase.co` | public (inlined into the browser bundle) |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `<sb_publishable_… key>` (or `NEXT_PUBLIC_SUPABASE_ANON_KEY`) | public; RLS protects data |
| `SUPABASE_SECRET_KEY` | `<sb_secret_… key>` (or `SUPABASE_SERVICE_ROLE_KEY`) | **server-only secret** — mark *Sensitive* |
| `APP_URL` | `https://<app-domain>` (no trailing slash) | server-only |
| `CRON_SECRET` | output of `openssl rand -hex 32` | **server-only secret** — mark *Sensitive* |
| `ANTHROPIC_API_KEY` | `<Anthropic API key>` (optional, §6) | **server-only secret** — mark *Sensitive* |
| `LOGIN_MAX_FAILURES` | optional; default `5` (1–100) failed sign-ins per email + client IP before throttling | server-only (not secret) |
| `LOGIN_WINDOW_MINUTES` | optional; default `15` (1–1440) throttling window | server-only (not secret) |
| `SESSION_IDLE_TIMEOUT_MINUTES` | optional; default `720` (12 h); `0` turns the idle sign-out off | server-only (not secret) |

Never set `BOOTSTRAP_ADMIN_*`, `DEMO_USER_PASSWORD` or any `E2E_*` / `AI_EVAL_*`
variable on Vercel: they are for scripts run from a workstation.

**Fail-fast validation.** On a production deployment (`VERCEL_ENV=production`, or
`APP_ENV=production` on another host) `src/instrumentation.ts` checks the variables at
server start and refuses to start with a list of problems by **name** (values are never
printed): missing variables, non-https or localhost URLs, a secret key placed in a
`NEXT_PUBLIC_` variable (or the publishable key in `SUPABASE_SECRET_KEY`), a
`CRON_SECRET` shorter than 32 characters, and any secret-looking `NEXT_PUBLIC_*` name.
Previews log the same findings as warnings. If production returns 500 on every request
right after a deploy, read the function log line starting
`Invalid production environment configuration:`.

### 2.3 Cron

`vercel.json` schedules the daily maintenance run:

```json
{ "crons": [{ "path": "/api/cron/daily", "schedule": "17 9 * * *" }] }
```

`17 9 * * *` is 09:17 UTC (03:17 Central / 04:17 Eastern), outside business hours.
Vercel calls the path with `GET` and `Authorization: Bearer <CRON_SECRET>` once the
`CRON_SECRET` env var exists. Anything else (no header, wrong secret, a signed-in
browser session) gets `401`. Crons run on **production deployments only**.

| Route | Jobs | Schedule |
|---|---|---|
| `/api/cron/daily` | `hos_refresh` (held-violation re-check + stale snapshots, ≤ 500 drivers), `document_expiry_alerts` (documents, CDL, medical card → admin + safety notifications, deduped), `prune_hos_snapshots` (keep each driver's latest + 30 days; warning/out-of-hours/violation snapshots 400 days; never ones a violation references; never violations or audit logs), `purge_upload_intents` (expired intents + their never-finalized objects), `purge_orphan_objects` (documents-bucket objects with no documents row and no live intent, older than 24 h, removed through the Storage API), `prune_ai_request_log` (rate-limit rows older than 24 h) | daily (vercel.json) |
| `/api/cron/hourly` | `hos_refresh` only (re-check + snapshots older than 20 min, ≤ 300 drivers; the dashboard counts snapshots ≤ 30 min old as current, so after each run every refreshed driver is current) | optional, see below |

**Hobby plan:** only daily crons are allowed (and the exact minute is not guaranteed
within the hour), so `vercel.json` schedules only the daily route. Held HOS violations
(provisional, log changed < 15 min ago, possibly incomplete log) are then recorded by
the daily run or whenever someone opens the dashboard.

**Pro plan (recommended):** add the hourly route to `vercel.json` and redeploy:

```json
{
  "crons": [
    { "path": "/api/cron/daily", "schedule": "17 9 * * *" },
    { "path": "/api/cron/hourly", "schedule": "7 * * * *" }
  ]
}
```

Alternative on Hobby: schedule the hourly call from Supabase (`pg_cron` + `pg_net`, with
the secret stored in Vault) or any external scheduler that can send the bearer header.

Behaviour: each run is claimed in `app.job_runs` (a duplicate delivery within 10 min for
daily / 5 min for hourly is recorded as `skipped` and does nothing), every job is
isolated (one failure does not stop the others), batches are bounded and the run stops
starting new work after 240 s (`maxDuration` 300 s). HTTP 200 = ok or skipped; 500 =
at least one job failed (details in the JSON body and logs). Every run is stored in
`app.job_run_log` (90 days).

Manual run (e.g. after an incident):

```bash
curl -sS -H "Authorization: Bearer $CRON_SECRET" https://<app-domain>/api/cron/daily | jq .
# read CRON_SECRET from your password manager into the shell; do not paste it into history:
#   read -rs CRON_SECRET && export CRON_SECRET
```

### 2.4 First deploy

1. Push the release commit to `main` (or `npx vercel deploy --prod`).
2. Watch the build log; then open `https://<app-domain>/login` — the login page loads
   (no signup link).
3. Settings → Domains: add `<app-domain>`, follow the DNS instructions, wait for TLS.
   If the domain changes, update `APP_URL` **and** Supabase Site URL + Redirect URLs.
4. Check headers: `curl -sI https://<app-domain>/login` shows `content-security-policy`,
   `strict-transport-security`, `x-frame-options: DENY` (SECURITY.md).
5. Check the cron route is protected: `curl -s -o /dev/null -w '%{http_code}\n' https://<app-domain>/api/cron/daily`
   → `401`.

---

## 3. First admin and users

There is no public signup. Create the first admin from a workstation, pointing the
script at **production** through a temporary env file that is never committed:

```bash
cat > .env.production.local <<'EOF'
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SECRET_KEY=<sb_secret_… key>
BOOTSTRAP_ADMIN_EMAIL=<admin@your-company.example>
BOOTSTRAP_ADMIN_NAME=<Full Name>
EOF
read -rs BOOTSTRAP_ADMIN_PASSWORD && export BOOTSTRAP_ADMIN_PASSWORD   # >= 12 chars, letters + digits/symbols
set -a && . ./.env.production.local && set +a
npm run bootstrap:admin
unset BOOTSTRAP_ADMIN_PASSWORD SUPABASE_SECRET_KEY
rm .env.production.local
```

The script is idempotent (re-running repairs the role/active flag; add
`-- --reset-password` to change the password). **Never** run `npm run seed:demo-users`
or apply `supabase/seed.sql` against production (the demo script refuses non-local URLs
unless forced; do not force it).

Then sign in as the admin → **Settings → Users** → invite each person with the right role
(`admin`, `dispatcher`, `safety`). Invites are emailed through the SMTP configured in
§1.3 and land on `/auth/confirm` → set password. Deactivate users there when they leave
(sessions are revoked; the audit log keeps their history).

Company settings (Settings → Company / HOS): company name **without** the `DEMO` prefix,
home-terminal timezone, HOS cycle (70 h / 8 days by default), alert thresholds. Review
[HOS_ASSUMPTIONS.md](HOS_ASSUMPTIONS.md) with the Safety owner — items marked **Verify**
must be signed off before HOS numbers are relied on.

---

## 4. AI assistant (optional)

1. Create an Anthropic API key for this deployment (Anthropic Console → API keys), with
   a monthly spend limit on the workspace.
2. Vercel → `ANTHROPIC_API_KEY` (Production, Sensitive). It is read only by server code
   (`src/server/env.ts`); never add a `NEXT_PUBLIC_` variant. Redeploy.
3. Smoke test in production: sign in as a dispatcher → Assistant → ask "Which drivers
   can drive right now?". The answer must cite HOS tool results; the per-user hourly
   quota applies.
4. Full billed evaluation (`npm run ai:eval`, 20 real Claude requests) runs against the
   **demo data**, so run it locally or on a preview database with the demo seed, never
   against production:

   ```bash
   # local: next start with ANTHROPIC_API_KEY set on the server process
   AI_EVAL_BASE_URL=http://localhost:3000 AI_EVAL_EMAIL=demo.dispatcher@truckpilot-demo.test \
   AI_EVAL_PASSWORD=<demo password> npm run ai:eval      # AI_EVAL_LIMIT=5 for a cheaper run
   ```

To switch the assistant off, remove `ANTHROPIC_API_KEY` and redeploy (the UI shows it as
not configured).

---

## 5. Monitoring and logs

- **Vercel → Logs** (or a log drain): server logs are plain lines plus structured JSON
  for jobs and env checks. Useful filters:
  - `"source":"cron"` — `cron.run` (one line per run: `status`, `durationMs`,
    `failedJobs`), `cron.job` (per job: counts, `error`), `cron.unauthorized`,
    `cron.not_configured`.
  - `"source":"env"` — startup configuration warnings.
  - `[hos]`, `[documents]`, `[document-alerts]` — service warnings.
- **Vercel → Settings → Cron Jobs**: last invocation per route and a "Run" button.
- **Job history (SQL editor):**

  ```sql
  select id, job, status, started_at, duration_ms, details
    from app.job_run_log order by id desc limit 20;
  ```

  Alert if no `cron:daily` row with status `ok` in the last 26 hours.
- **Supabase → Reports / Logs**: API, Auth (failed logins), Postgres slow queries,
  Storage. **Advisors** after each migration.
- Error monitoring: Vercel's built-in error view; a third-party SDK (e.g. Sentry) can be
  added later — it must scrub request bodies (passwords) and must not send PII.
- Uptime: an external monitor on `https://<app-domain>/login` (expects 200).

---

## 6. Incident checklist

1. **Triage**: what is broken (login, a page, cron, uploads, AI)? Since when? Check the
   Vercel deployment list (was there a deploy?), Vercel logs, Supabase status page and
   project logs.
2. **Bad deploy** → Vercel → Deployments → previous good deployment → **Promote to
   Production** (instant rollback). Database migrations are not rolled back by this; if a
   migration is at fault, write a forward fix migration.
3. **App returns 500 everywhere after a deploy** → look for
   `Invalid production environment configuration:` in the logs; fix the named variable,
   redeploy.
4. **Cron failing** → `app.job_run_log` / `cron.job` log lines name the job and error.
   Fix, then trigger a manual run (§2.3). Jobs are idempotent.
5. **Suspected credential leak** → rotate immediately (§7), then review Supabase Auth
   logs and `audit_logs` for the exposure window:

   ```sql
   select occurred_at, actor_id, actor_role, action, table_name, record_id
     from public.audit_logs where occurred_at > now() - interval '<hours> hours'
    order by occurred_at desc limit 200;
   ```

6. **Account compromise** → Settings → Users → deactivate the user (revokes sessions),
   reset their password, review their audit trail.
7. **Data loss / corruption** → stop writes if needed (pause the Vercel project or
   deactivate users), then restore (§8).
8. Write a short post-incident note: timeline, impact, root cause, follow-ups.

---

## 7. Rotating keys and secrets

| Secret | How | Notes |
|---|---|---|
| `CRON_SECRET` | `openssl rand -hex 32` → update in Vercel → redeploy | No downtime beyond one possibly-401 cron call |
| Supabase secret key | Supabase → API Keys → create a new secret key → update `SUPABASE_SECRET_KEY` in Vercel → redeploy → delete the old key | With legacy JWT keys, rotating the JWT secret also invalidates every user session and the anon key |
| Publishable key | Create new → update `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` → redeploy (it is inlined at build time) → delete old | |
| `ANTHROPIC_API_KEY` | Anthropic Console → new key → Vercel → redeploy → revoke old | |
| Database password | Supabase → Database → Settings → reset password | Only scripts / CLI use it; update `supabase link` |
| SMTP password | Provider → new credential → Supabase SMTP settings | Send a test reset email |
| User passwords | Users reset via "Forgot password"; admins can force via Settings → Users | |

After any rotation, re-check: login works, a document preview loads (signed URLs),
`/api/cron/daily` with the new secret answers 200 (or `skipped`).

---

## 8. Restoring backups

**Point-in-time (PITR) / daily backup restore** replaces the whole database of the
project:

1. Decide the target time (just before the incident) and announce downtime.
2. Supabase → Database → Backups → **Point in time** (or a daily backup) → choose the
   timestamp → Restore. The project is unavailable during the restore.
3. After restore: run `npx supabase migration list` — remote must equal the repo; if
   the restore predates a migration, run `npx supabase db push`.
4. Storage objects are not rolled back: documents uploaded after the restore point
   become orphans (the daily `purge_orphan_objects` job removes them after 24 h — export
   them first if they matter); documents deleted after the restore point keep a row but
   may have lost their file.
5. Users created or deactivated after the restore point must be re-done; sessions issued
   before the restore keep working until they expire.
6. Smoke test: login, dashboard, a driver's HOS page, a document preview, a manual cron
   run.

**Selective recovery** (one table / a few rows): restore into a **new** project from the
backup (Dashboard → Backups → "Restore to new project" where available, or `pg_dump`
from a PITR clone), then copy the rows back with `psql` in a transaction. Append-only
tables (duty events, audit logs) must not be edited in place: add correction events.

Practice a restore into a scratch project at least once before go-live and record the
time it took: `<restore drill date / duration>`.

---

## 9. Release checklist (every deploy)

```bash
npm ci
npm run lint && npm run typecheck && npm test
npm run test:db                      # local Supabase running
npx tsx scripts/gen-hos-assumptions.ts --check
npm run build
npx supabase db push --dry-run       # then: npx supabase db push (before or with the deploy)
```

Deploy (push to `main`), then: login page loads, `/api/cron/daily` without the header →
401, Vercel Cron shows the daily job, `app.job_run_log` gets an `ok` row the next morning.

---

## 10. Load test (local only)

`scripts/load-test-data.ts` creates clearly labelled synthetic data (500 drivers
`LOADTEST-0001…`, 90 days of compliant duty events, a 6-hourly snapshot history) in the
**local** database only (it refuses non-localhost URLs), and `scripts/load-test.ts`
measures the dashboard, `/hos` and report RPCs against a local production build:

```bash
npx tsx scripts/load-test-data.ts --create
npm run build && CRON_SECRET=<local test value> npx next start -p 4320     # other shell
NO_PROXY=127.0.0.1,localhost CRON_SECRET=<same value> \
  npx tsx scripts/load-test.ts --base http://127.0.0.1:4320 --out /tmp/load-test.json
npx tsx scripts/load-test-data.ts --remove                               # always
```

Results (2026-12-22, local Docker stack, production build, 512 active drivers, 193k
duty events, 181k snapshots, 3 concurrent clients; ms):

| Measurement | Before `20261226000600_ops_perf` | After |
|---|---|---|
| `/dashboard` full page p50 / p95 | 2347 / 3400 | **506 / 658** (target p95 < 1500) |
| `/dashboard` with 500 stale snapshots (inline recompute of 100) | 1925 / 2218 | 1548 / 1593 |
| `/hos` board full page p50 / p95 | 5729 / 9094 | 4032 / 5750 (computed every driver live; see the second table) |
| `get_dashboard_stats` RPC p50 / p95 | 419 / 870 | 27 / 42 |
| `report_hos_usage` 30 days p50 / p95 | 1282 / 2177 | 612 / 796 |
| `report_hos_usage` 90 days p50 / p95 | 7118 / 8008 (1 of 5 hit the statement timeout) | 1218 / 1438 |
| `v_driver_hos_latest` (all drivers) p50 / p95 | 191 / 264 | 7 / 11 |

The migration rewrote `v_driver_hos_latest` (one index probe per driver instead of a
DISTINCT ON over every snapshot), bounded the duty-event branch of `v_recent_activity`
to the newest 500 events, and made `app.report_duty_by_day` expand each duty segment
only to the days it touches; results were verified identical on the load dataset.

Second pass (`20261226000700_perf_hos_board` + service changes; same dataset and setup):

| Measurement | Before | After |
|---|---|---|
| `/hos` board full page p95 | error page — the board's `driver_id=in.(<512 ids>)` read failed with "URI too long" (the old ok-check counted that 200 page as a success) | **516** |
| `/dashboard` full page p95 | 658 | **495** |

Changes: the board loads every driver's engine input with one `hos_board_events` RPC per
500 drivers (ids in the POST body) instead of an `in.(…)` URL plus one prior-event request
per driver, and reuses a driver's board result for 15–30 s while its engine input is
identical (docs/HOS_ENGINE.md, service notes); the dashboard recomputes at most 20 stale
drivers inline per load (the cron job does the rest). `scripts/load-test.ts` now counts a
page as ok only with HTTP 200, no error page / failed-section marker ("could not be
loaded", "couldn't load", `data-dgst`) and its real content (dashboard stat cards and
driver table; at least one `/hos` board row with an engine `data-as-of`).
