# Phase 3 — work split between parallel agents

Branch: `phase3-wip` (main + the HOS engine). Don't commit, don't switch branches.

Source of truth: `docs/ARCHITECTURE_PLAN.md` §7 "PHASE 3" (services, duty-event entry, ELD CSV import, corrections, timeline, pages, dashboard) plus §2/§3 for duty_status_events / duty_event_corrections / hos_calculations / violations / notifications, and **`docs/HOS_ENGINE.md`** (engine API and the "notes for services/UI" section). The engine in `src/domain/hos` is DONE and verified (81 tests, 100% line coverage): call it, never re-implement or modify hour arithmetic. If you find an engine bug, describe it precisely in your report instead of editing `src/domain/hos/**`.

Product decisions: single company; roles admin/dispatcher/safety; drivers don't log in. HOS cycle default **70h/8d** (60/7 selectable). 24h period start: midnight home-terminal time (configurable `hos_day_start`). Manual duty events: **admin and safety only**; dispatchers read HOS. Corrections: any staff may request; admin/safety review; original events are never updated or deleted.

## Ownership

| Agent | Owns |
|---|---|
| **HOS-DATA** | new `supabase/migrations/*` + `supabase/tests/*` for Phase 3 (e.g. `review_duty_correction` RPC, any snapshot/violation upsert helpers, dashboard `hos_warnings` switch), `src/lib/supabase/database.types.ts`, `src/server/services/hos.ts` (getHosInput, computeForDriver → snapshot via service role with input_hash dedupe, engine violations reconcile, notifications fan-out, ensureFreshSnapshots), `src/server/actions/{duty-events,corrections}.ts`, `src/lib/validation/{duty-events,corrections,eld-import}.ts`, ELD CSV import (validation + preview + commit, idempotent by source_ref), `src/server/queries/{corrections,violations}.ts`, `src/components/hos/{duty-event-dialog,eld-import,correction-*}.tsx`, `src/server/queries/dashboard.ts` + dashboard HOS widgets switch-over, `package.json` |
| **HOS-UI** | `src/server/queries/hos.ts` (reads effective events + settings + driver tz, calls `computeHos` for the board and detail; uses snapshots only if fresher/equal by input_hash), `src/components/hos/{duty-timeline,hos-clocks,hos-board,explain-panel,assumptions-drawer,recap-table,restart-tracker,what-if}.tsx` and other HOS view components, pages `src/app/(app)/hos/**` and `src/app/(app)/cycle/**`, driver detail HOS tab content (`src/components/drivers/*` HOS tab only) |

Interface: HOS-UI's driver HOS page embeds HOS-DATA's components (`DutyEventDialog`, `EldImport`, `CorrectionRequestDialog`, corrections list/review queue) — import them by those names from `src/components/hos/`; if not there yet, leave a clearly marked slot and check again before finishing. HOS-DATA's actions `revalidatePath('/hos')`, `/hos/[driverId]`, `/cycle`, `/dashboard`.

## Local environment
- Docker + local Supabase are running (coordinator started them). API `http://127.0.0.1:54321`, DB `postgresql://postgres:postgres@127.0.0.1:54322/postgres`. `NO_PROXY=127.0.0.1,localhost` for node. Details: `/tmp/claude-0/s/233697148263/scratchpad/LOCAL_DB.md`, `.env.local`. Every supabase CLI command needs `SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io SUPABASE_TELEMETRY_DISABLED=1`.
- Only HOS-DATA runs `npm run db:reset` (then `npm run seed:demo-users`). Demo logins demo.admin / demo.dispatcher / demo.safety @truckpilot-demo.test, password `DEMO_USER_PASSWORD` in `.env.local` (never print it).
- **`.next` is single-user**: HOS-DATA builds/serves from this repo on port 3910; HOS-UI must build/serve from a copy (`rsync -a --exclude .next --exclude node_modules ./ /tmp/claude-0/s/233697148263/scratchpad/hosui-copy/ && ln -s "$PWD/node_modules" .../hosui-copy/node_modules`, port 3920) or coordinate. Stop only your own servers, by PID.
- Failures in the other agent's files while it is mid-edit: ignore, report.
