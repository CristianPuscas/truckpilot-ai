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
| `npm run test:e2e` | Playwright browser checks in `e2e/` against a running server (`E2E_BASE_URL`, optional `E2E_EMAIL` / `E2E_PASSWORD`) |

### One `.next` per build

`next build` and `next start` read and write the repo's `.next` directory. Only one
`next build` / `next start` may use it at a time: a second build overwrites the chunks a
running server is serving (pages then fail to hydrate, and stale server-action IDs break
forms). Parallel agents or a second checkout must build into a copy of the repo (e.g.
`rsync -a --exclude .next ./ /tmp/tp-copy/ && cd /tmp/tp-copy && npm run build`), or wait
for the other server to stop. Don't run `next dev` alongside a build in the same
directory either.
