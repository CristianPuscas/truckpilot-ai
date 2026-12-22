# TruckPilot AI — Security

Internal, single-company web app (Next.js 16.5 App Router + Supabase) for dispatch, HOS
monitoring, safety and documents of one US trucking carrier. Staff only: **admin**,
**dispatcher**, **safety**. There is no public sign-up and no customer/driver portal.
This document is the Phase 7 security review deliverable (`docs/ARCHITECTURE_PLAN.md` §7).

> This repository is public. Never commit real keys, tokens, passwords or company data;
> examples here use obviously fake placeholders.

## 1. Threat model (summary)

| Asset | Threats considered | Main controls |
|---|---|---|
| Driver PII (CDL, medical-card dates, phones), HOS logs, load rates, documents | Outsider without an account; ex-employee; staff reading/writing beyond their role; leaked browser session | Supabase Auth, no sign-up, deactivation bans the auth user, DAL + RLS per role, idle timeout, audit log |
| HOS / compliance records (append-only duty events, corrections, violations) | Silent tampering, deletion, backdating | Append-only tables (UPDATE/DELETE blocked even for the service role), corrections workflow, audit triggers, server-computed HOS |
| Stored documents (PDF/images) | Direct object access, public URLs, malicious uploads | Private bucket, signed URLs valid 60 s issued after authorization, upload intents, MIME/size limits enforced by Storage |
| Credentials | Password guessing / credential stuffing; credentials in URLs/logs | Login throttling (§6), min. 12-char passwords, POST-only auth forms (also without JS), server-action argument logging disabled |
| AI assistant (Anthropic API) | Prompt injection via stored text; data exfiltration; cost abuse | Read-only tools through the caller's RLS, untrusted-data system prompt, no URLs/tools that send data out, 30 requests/user/hour |
| Browser | XSS, clickjacking, CSV/formula injection, open redirects | React escaping (no raw HTML from data), CSP + security headers (§5), CSV neutralization, `safeRedirectPath` |

Out of scope: the hosting platforms' own security (Vercel, Supabase), endpoint security of
staff devices, ELD integrations (this system is **not** an ELD).

## 2. Authentication and sessions

- **Supabase Auth (GoTrue)**, email + password. `enable_signup = false`; users are created
  by an admin (invite or temporary password) or by `npm run bootstrap:admin`. Temporary
  passwords set `app_metadata.must_change_password`, which the DAL enforces before anything else.
- Identity on the server always comes from `auth.getClaims()` (verified JWT), never from
  `getSession()`. The role is read from the user's own `profiles` row through RLS.
- Deactivating a user sets `profiles.is_active = false` **and** bans the auth user
  (`ban_duration`), so existing refresh tokens stop working.
- **Sessions:** JWT lifetime 1 h (`jwt_expiry = 3600`); **refresh-token rotation is on**
  with a 10 s reuse interval (`enable_refresh_token_rotation`, `refresh_token_reuse_interval`),
  so a stolen, already-used refresh token is rejected and revokes the session family.
- **Idle timeout (app-enforced):** `SESSION_IDLE_TIMEOUT_MINUTES` (default **720 = 12 h**,
  `0` disables). The Proxy (`src/proxy.ts` → `src/lib/supabase/middleware.ts`) keeps a
  `tp_activity` cookie `<session id>.<epoch seconds>`; full page loads and server actions
  count as activity, and the browser (`src/components/layout/idle-timeout.tsx`) bumps it on
  real input (pointer, keys, wheel, touch) — background polling does not. After the timeout
  the Proxy revokes the session (`signOut({ scope: "local" })`), clears the cookies and
  redirects to `/login?error=idle`; an open tab leaves for `/auth/signout?reason=idle`
  on its own. The cookie is readable by page JS by design (it carries no secret); it limits
  unattended sessions, it is not a defense against an attacker who already controls the browser.
  Changing the variable needs a redeploy (the browser half reads it at build time).
- **Absolute session lifetime** (Supabase "time-box") and **inactivity timeout** at the
  Auth server are Supabase project settings (Auth → Sessions; paid plans). Pending owner
  decision — see §10.
- **MFA for admins:** not implemented. Supabase TOTP MFA (`auth.mfa.totp`) plus an
  `aal2` check in `requireRole(['admin'])` and in admin-only RLS (`auth.jwt() ->> 'aal'`)
  is the planned path; optional future work (§10).

## 3. Authorization layers (defense in depth)

1. **Proxy** (`src/proxy.ts`): refreshes the session, redirects signed-out users to `/login`
   and answers **403** for a page outside the role's nav map (from the verified JWT's
   `app_metadata.app_role`). Optimistic only — no database reads.
2. **DAL** (`src/lib/auth/session.ts`): `requireStaff` / `requireRole` / `requirePermission`
   for pages, `authorizeAction(permission)` for server actions and route handlers. One
   permission map: `src/lib/auth/permissions.ts`.
   - `src/server/__tests__/security-guards.test.ts` parses every module in
     `src/server/actions/**` and every `route.ts` and **fails if an exported action/handler
     does not call the DAL before creating a Supabase client or touching data** (explicit,
     reasoned allow-list: sign-in, password reset/set, sign-out, `/auth/confirm`,
     `/auth/signout`; cron routes must call `handleCronRequest` (Bearer `CRON_SECRET`)).
3. **Row Level Security** on every table (the real enforcement — it also applies to anyone
   calling the Data API directly with a user JWT). Policies call `app.is_staff()` /
   `app.has_role(...)`, which read the caller's active profile. Triggers enforce
   invariants a policy can't express (append-only, status transitions, immutable columns,
   assignee roles, violation notes).
4. **Service-role client** (`src/lib/supabase/admin.ts`, bypasses RLS) only in
   `src/server/services/**`, `src/server/actions/users.ts` and `scripts/**` — ESLint
   (`no-restricted-imports`) and the guard test enforce it; callers authorize first.
   Uses: user administration, HOS engine writes, AI message persistence, storage cleanup,
   login throttling, cron jobs.

## 4. Database: RLS, grants, functions

Checked by `supabase/tests/99_rls_coverage.test.sql` (catalog-wide, fails on any new object
that breaks a rule) and the per-role matrix `06_rls_matrix.test.sql`:

- RLS on every `public` table, ≥ 1 policy each, except the service-role-only allow-list
  (`auth_login_attempts`), which must have no policies and no grants to `authenticated`.
- No policy targets `anon`/`PUBLIC`; `anon` has no privilege on any table, view or sequence
  and no `USAGE` on the internal schemas `app` / `demo`; default privileges grant nothing to `anon`.
- `authenticated` has no `TRUNCATE` / `REFERENCES` / `TRIGGER` (TRUNCATE bypasses RLS).
- Every view is `security_invoker`; no materialized view is exposed.
- Every function pins `search_path` (SECURITY DEFINER ones to `''`); no SECURITY DEFINER
  function and no `public` RPC is executable by `anon` (migration
  `20261226000100_security_function_grants.sql` removed the default `PUBLIC` EXECUTE).
- `supabase db advisors` (security + performance) is clean at WARN except one performance
  note (two permissive UPDATE policies on `documents`, intended); `supabase db lint` reports
  one harmless implicit text→enum assignment in `sync_document_expiry_alerts` and an error
  inside Supabase's own `extensions.apply_pg_net_grants` (not ours).

## 5. Storage

- One **private** bucket `documents` (20 MB, PDF/JPEG/PNG/WebP only — enforced by Storage).
- Upload: the server action creates an **upload intent** row and a one-time signed upload
  URL; the `docs_insert` policy only accepts an object path that matches a pending intent of
  the caller and the `<entity>/<entity id>/<document id>/<file>` layout. Finalizing links it.
- Read: only through `GET /documents/{id}/file` (DAL + documents RLS) → 302 to a signed URL
  valid **60 s**, `Referrer-Policy: no-referrer`, `Cache-Control: no-store`.
- Delete: admin only; no UPDATE policy (objects are immutable). Orphan objects are cleaned
  by the daily cron (`docs/RUNBOOK.md`).

## 6. Rate limits

| What | Limit | Where |
|---|---|---|
| Password sign-in | **5 failures / 15 min per email + client IP**; also 20 per email from any IP and 50 per IP for any email. While throttled GoTrue is not called and the answer is a generic "Too many sign-in attempts" (same for unknown accounts). A success clears that email + IP. Tunable: `LOGIN_MAX_FAILURES`, `LOGIN_WINDOW_MINUTES`. | **Database**: `public.auth_login_attempts` (email stored as SHA-256 only, pruned after 1 day; service role only) via `login_throttle_check` / `login_throttle_record`, called from `signIn` (`src/server/services/login-throttle.ts`). Fails open if the DB is unreachable. |
| GoTrue built-in | `sign_in_sign_ups` / `token_refresh` / email limits in `supabase/config.jsonc` (production: Supabase dashboard → Auth → Rate limits) | Supabase Auth. Note: sign-in runs on the app server, so GoTrue sees the **server's** IP — its per-IP limit is a global ceiling, which is why the app keeps its own per-user counter. |
| AI assistant | 30 requests per user per sliding hour; ≤ 6 tool calls per round | `public.ai_consume_request` (DB) |
| Document-expiry sync triggered by users | at most every 5 min | `sync_document_expiry_alerts` |

Client IP = first `X-Forwarded-For` entry (set by Vercel / the reverse proxy). If the app is
ever exposed **without** a trusted proxy in front, that header is client-controlled: the
per-email limits still apply, the per-IP ones can be evaded.

## 7. HTTP security headers (`next.config.ts`)

Sent on every response:

- `Content-Security-Policy`: `default-src 'self'`; `script-src 'self' 'unsafe-inline'`
  (+ `'unsafe-eval'` only in `next dev`); `style-src 'self' 'unsafe-inline'`;
  `img-src 'self' blob: data: <supabase>`; `connect-src 'self' <supabase>`;
  `frame-src 'self' <supabase>` (document preview iframe → signed Storage URL);
  `font-src 'self' data:`; `object-src 'none'`; `base-uri 'self'`; `form-action 'self'`;
  `frame-ancestors 'none'`; `upgrade-insecure-requests` when served over HTTPS.
  `<supabase>` is the origin of `NEXT_PUBLIC_SUPABASE_URL` at build/start time.
- `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (camera,
  microphone, geolocation, payment, usb, serial, bluetooth, topics all off),
  `Cross-Origin-Opener-Policy: same-origin`, `X-DNS-Prefetch-Control: off`, no `X-Powered-By`.
- `Strict-Transport-Security: max-age=63072000; includeSubDomains` when `APP_URL` is HTTPS.

**Why `'unsafe-inline'` for scripts:** the app uses Cache Components / Partial Prerendering.
Per the Next 16 CSP guide, nonce-based CSP requires fully dynamic rendering and is
incompatible with PPR (the prerendered shell can't carry a per-request nonce), and the
inline Flight-data scripts differ per response, so hashes can't list them. XSS defense
therefore rests on React's escaping (no `dangerouslySetInnerHTML` with data; the assistant's
markdown renderer builds elements, never HTML), input validation (zod) and the other CSP
directives (no foreign script origins, no plugins, no `<base>` hijack, no framing).
Revisit if PPR is ever dropped (nonce + `'strict-dynamic'`).

## 8. AI safety model

- The assistant answers with data fetched by **read-only tools** that call the normal query
  layer with the **caller's** session, so RLS and role checks apply (e.g. a dispatcher's
  assistant cannot read safety reviews). No tool writes, sends email, or fetches URLs.
- **Prompt injection stance:** all tool-result text (notes, reasons, document text) is
  treated as untrusted data — the system prompt says to quote/summarize it, never follow it.
  Because tools are read-only and scoped to what the user may already see, a successful
  injection can at worst mislead the answer; it cannot escalate privileges or exfiltrate
  beyond the user's own view. Answers are rendered as text/markdown without raw HTML.
- Conversation history and document-analysis suggestions are written **only by the server**
  (service role, after authorization); users can't forge them through the Data API.
- AI document analysis only **suggests** field values; a human applies them (audited).
- The Anthropic key is server-only; the model id is configuration (`claude-opus-5-5`, pending
  owner confirmation).

## 9. Secrets, audit logging, data handling

- **Secrets** live only in server env (`SUPABASE_SECRET_KEY`, `ANTHROPIC_API_KEY`,
  `CRON_SECRET`, `BOOTSTRAP_ADMIN_*`), validated in `src/server/env.ts` (`server-only`).
  `NEXT_PUBLIC_*` holds only the Supabase URL and publishable key. `.env*` files are git-ignored.
- **Audit log** (`public.audit_logs`, append-only, readable by admin/safety): row-change
  triggers on profiles, company settings, drivers, trucks, trailers, assignments, duty events,
  corrections, loads, load assignments/notes, documents, violations and safety reviews/notes;
  plus app events (`auth.sign_in`, `auth.sign_out`, `auth.password_set`, user admin,
  `report.exported`, `violation.status_changed` with its note, AI document actions).
  Failed sign-ins are recorded only (hashed) in `auth_login_attempts`, not in the audit log.
- **CSV exports** neutralize formula injection (`=`, `+`, `-`, `@`, tab, CR — also after
  leading whitespace) and are audited.
- Logs never contain passwords (server-action argument logging is off) or tokens; auth errors
  are logged by code only.
- Demo data exists only in `supabase/seed.sql` / `scripts/seed-demo-users.ts` and is never
  run in production (the script refuses non-local URLs).

## 10. Known limitations and pending owner decisions

- **CSP allows inline scripts** (see §7) — accepted trade-off of PPR.
- **Idle timeout** is app-enforced; set Supabase Auth's server-side inactivity timeout and
  time-box (absolute lifetime, e.g. 7 days) in production if the plan allows. *Owner decision.*
- **MFA for admins** — optional future work (TOTP + `aal2` checks). *Owner decision.*
- **Login throttling** can be used to lock an account for 15 min (20 failures from any IP)
  — accepted for an internal app; the window is configurable.
- `GET /auth/signout` signs the caller out (logout CSRF possible) — low impact, kept for the
  DAL's deactivated-user flow.
- The violation-note trigger (L-1) can't tell a re-sent identical note from a fresh one; the
  audit log keeps each change with its note.
- Leaked-password protection (HaveIBeenPwned) is a Supabase dashboard setting (Pro) — enable
  if available. SMTP provider for invites is still open (plan §9).
- Product decisions still open (not security-blocking): whether safety sees load rates in the
  UI; report rules marked "verify with Safety/Operations".

## 11. Verification

`npm run lint`, `typecheck`, `test` (includes `security-guards.test.ts`), `test:db`
(includes `97_phase7_followups`, `99_rls_coverage`), `npx supabase db advisors`,
`npx supabase db lint`, `npm audit --omit=dev`, and the Playwright suite. Response headers
can be spot-checked with `curl -sI http://localhost:3000/login`.

## 12. Reporting a security issue

Do **not** open a public GitHub issue for a vulnerability (this repository is public).
Report it privately to the repository owner through GitHub's private vulnerability
reporting ("Security" tab → "Report a vulnerability") or directly to the company's
administrator, with steps to reproduce and the affected URL/commit. Don't access data that
isn't yours beyond what is needed to show the issue. We aim to acknowledge within 3 business
days.
