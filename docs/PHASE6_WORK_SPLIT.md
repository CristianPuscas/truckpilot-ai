# Phase 6 — work split between parallel agents

Branch: `phase6-wip` (from main @ 0aaed87 = Phases 1–5 verified). Don't commit, don't switch branches.

**First step for every agent: invoke the `claude-api` skill (Skill tool) and follow it** for model id, SDK usage (`@anthropic-ai/sdk` is installed), thinking/effort, streaming, tool use, structured outputs, error handling. Source of truth for the feature: `docs/ARCHITECTURE_PLAN.md` §7 "PHASE 6" (client, assistant loop, tools, system-prompt rules, persistence, limits, document analysis, summaries, UI, tests, acceptance) and `docs/SPEC.md` §12. HOS numbers come ONLY from `computeHos` / existing queries (`src/server/queries/hos.ts`, loads feasibility, dashboard, compliance) — the model never computes hours. There are NO write tools; AI never modifies logs, resets hours or approves anything.

**No API key in this environment.** Build everything so it works with a real `ANTHROPIC_API_KEY` (server-only, read via `src/server/env.ts`), but test with a mocked Anthropic client (inject the client; never call the real API in tests). When the key is missing, the UI shows a clear "AI assistant not configured (set ANTHROPIC_API_KEY on the server)" state instead of erroring, and `company_settings.ai_enabled` (add if missing) lets admins turn it off. The billed eval set (20 Q&A cases with engine-derived expected numbers) is written as a script `scripts/ai-eval.ts` that is NOT run here.

## Ownership
| Agent | Owns |
|---|---|
| **AI-CORE** | `src/server/services/ai/{client,assistant,tools,system-prompt,rate-limit}.ts` (+ tests), `src/app/api/assistant/route.ts` (SSE), `src/server/queries/ai.ts`, `src/server/actions/ai.ts` (conversations list/rename/delete-own), Phase 6 migration `2026122500xxxx_phase6_ai*.sql` (suffix 0100–0400: `ai_conversations`, `ai_messages`, `ai_enabled`, rate counter, RLS own-rows-only, audit `ai.query`) + pgTAP, `scripts/ai-eval.ts`, `package.json` |
| **AI-UI** | `src/app/(app)/assistant/**`, `src/components/assistant/**` (chat with streaming markdown, tool-call chips, suggested prompts from SPEC §12, driver context picker, conversation list), `src/server/services/ai/document-analysis.ts` (+ tests, zod schemas per doc type) and its migration `2026122500xxxx_phase6_document_analysis.sql` (suffix 0500+: `document_analyses`), the "Analyze with AI" + per-field "Apply" UI in `src/components/documents/**` and its server actions in `src/server/actions/document-analysis.ts`, the driver "Summarize last 7 days" button (driver detail) calling AI-CORE's assistant service |

## Interface (AI-CORE ↔ AI-UI)
- `POST /api/assistant` body `{ conversationId?: string, message: string, driverId?: string }` → `text/event-stream` with JSON events: `{type:"conversation",id}`, `{type:"text",delta}`, `{type:"tool",name,label,status:"start"|"done"|"error"}`, `{type:"done",messageId,stopReason}`, `{type:"error",code,message}` (codes: NOT_CONFIGURED, DISABLED, RATE_LIMITED, FORBIDDEN, REFUSAL, MAX_TOKENS, UPSTREAM).
- `runAssistantTurn({ supabase, staff, conversationId?, message, driverId?, client?, onEvent })` exported from `assistant.ts` for server-side reuse (summaries).
- `getAiStatus(): { configured: boolean, enabled: boolean }` from `src/server/services/ai/client.ts`.
- If a piece you need isn't there yet, code against this contract and check again before finishing.

## Local environment
- Docker + local Supabase running. `NO_PROXY=127.0.0.1,localhost`; details `/tmp/claude-0/s/233697148263/scratchpad/LOCAL_DB.md`, `.env.local`. Supabase CLI needs `SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io SUPABASE_TELEMETRY_DISABLED=1`.
- Only AI-CORE runs `npm run db:reset` (then `npm run seed:demo-users`); AI-UI applies its migration with `npx supabase migration up`. Demo logins demo.admin / demo.dispatcher / demo.safety @truckpilot-demo.test, password `DEMO_USER_PASSWORD` in `.env.local` (never print it).
- `.next` is single-user: AI-CORE builds/serves from the repo on port 4210; AI-UI from a copy (`/tmp/claude-0/s/233697148263/scratchpad/sync-copy.sh` approach) on port 4220. Stop only your own servers by PID.
- **Usage is very tight this week:** be economical — targeted reads, no redundant reruns, one full gate run at the end.
