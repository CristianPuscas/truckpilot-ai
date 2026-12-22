import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { getCronSecret } from "@/server/env";

import { isAuthorizedCronRequest } from "./cron-auth";
import { jsonLogger } from "./log";
import { runSchedule, type RunReport } from "./runner";
import type { CronSchedule } from "./tasks";

/**
 * Entry point for /api/cron/{daily,hourly}. Authorization is the CRON_SECRET bearer
 * header ONLY (never a browser session); everything else answers 401 with no detail.
 * The service-role client is created only after the secret matched.
 */

const NO_STORE = { "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8" } as const;

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: NO_STORE });
}

export async function handleCronRequest(request: Request, schedule: CronSchedule): Promise<Response> {
  const secret = getCronSecret();
  if (!secret) {
    // Logged server-side only; the caller just sees 401.
    jsonLogger("error", "cron.not_configured", { schedule, hint: "Set CRON_SECRET (>= 32 characters)." });
    return json({ error: "UNAUTHORIZED" }, 401);
  }
  if (!isAuthorizedCronRequest(request.headers.get("authorization"), secret)) {
    jsonLogger("warn", "cron.unauthorized", { schedule });
    return json({ error: "UNAUTHORIZED" }, 401);
  }

  let report: RunReport;
  try {
    report = await runSchedule(createAdminClient(), schedule);
  } catch (err) {
    jsonLogger("error", "cron.crashed", { schedule, error: err instanceof Error ? err.message : "Unknown error" });
    return json({ schedule, status: "failed" }, 500);
  }
  const httpStatus = report.status === "ok" || report.status === "skipped" ? 200 : 500;
  return json(report, httpStatus);
}

export type { CronSchedule, RunReport };
