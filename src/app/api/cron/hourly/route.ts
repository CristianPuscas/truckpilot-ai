import { connection } from "next/server";

import { handleCronRequest } from "@/server/services/jobs";

/**
 * GET /api/cron/hourly — HOS snapshot refresh + held-violation re-check only.
 * Requires `Authorization: Bearer <CRON_SECRET>`. Not scheduled in vercel.json by
 * default (Vercel Hobby allows daily crons only); see docs/RUNBOOK.md §Cron.
 */
export const maxDuration = 300;

export async function GET(request: Request): Promise<Response> {
  await connection();
  return handleCronRequest(request, "hourly");
}
