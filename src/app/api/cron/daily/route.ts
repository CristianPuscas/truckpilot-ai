import { connection } from "next/server";

import { handleCronRequest } from "@/server/services/jobs";

/**
 * GET /api/cron/daily — Vercel Cron (vercel.json). Requires
 * `Authorization: Bearer <CRON_SECRET>`; a browser session never authorizes it.
 * Jobs: HOS refresh + held-violation re-check, document/CDL/medical expiry alerts,
 * hos_calculations pruning, expired upload intents, orphan storage objects, AI
 * rate-limit log pruning. See src/server/services/jobs/tasks.ts and docs/RUNBOOK.md.
 */
export const maxDuration = 300;

export async function GET(request: Request): Promise<Response> {
  await connection();
  return handleCronRequest(request, "daily");
}
