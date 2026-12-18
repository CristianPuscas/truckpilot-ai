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
