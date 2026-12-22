/**
 * Runs one cron schedule: claims the run (ops_job_begin — overlapping / retried
 * deliveries do nothing), runs each job in isolation (a failure is recorded and the
 * next job still runs), stops starting jobs when the time budget is spent, records
 * the run (ops_job_finish → app.job_run_log) and logs one JSON line per job + run.
 */
import { errorMessage, jsonLogger, type JobLogger } from "./log";
import { SCHEDULES, type CronSchedule, type Job, type JobResult, type OpsDb } from "./tasks";

export type JobStatus = "ok" | "failed" | "skipped";
export type RunStatus = "ok" | "partial" | "failed" | "skipped";

export type JobReport = { status: JobStatus; durationMs: number; result?: JobResult; error?: string };

export type RunReport = {
  schedule: CronSchedule;
  runId: number | null;
  status: RunStatus;
  durationMs: number;
  jobs: Record<string, JobReport>;
  reason?: string;
};

export type RunOptions = {
  /** Total budget for the run; Vercel maxDuration is set above this. */
  budgetMs?: number;
  now?: () => number;
  log?: JobLogger;
  /** Override the schedule's jobs (tests). */
  jobs?: readonly (readonly [string, Job])[];
};

export const DEFAULT_BUDGET_MS = 240_000;

function overall(reports: JobReport[]): Exclude<RunStatus, "skipped"> {
  const failed = reports.filter((r) => r.status === "failed").length;
  if (failed === 0) return "ok";
  return failed === reports.filter((r) => r.status !== "skipped").length ? "failed" : "partial";
}

export async function runSchedule(db: OpsDb, schedule: CronSchedule, opts: RunOptions = {}): Promise<RunReport> {
  const now = opts.now ?? Date.now;
  const log = opts.log ?? jsonLogger;
  const def = SCHEDULES[schedule];
  const jobs = opts.jobs ?? def.jobs;
  const startedMs = now();
  const deadlineMs = startedMs + (opts.budgetMs ?? DEFAULT_BUDGET_MS);
  const job = `cron:${schedule}`;

  const { data: claim, error: claimErr } = await db.rpc("ops_job_begin", {
    p_job: job,
    p_min_interval_seconds: def.minIntervalSeconds,
  });
  if (claimErr) {
    const report: RunReport = {
      schedule,
      runId: null,
      status: "failed",
      durationMs: now() - startedMs,
      jobs: {},
      reason: `could not claim the run: ${claimErr.message}`,
    };
    log("error", "cron.run", { ...report });
    return report;
  }
  const c = (claim ?? {}) as { claimed?: boolean; run_id?: number };
  const runId = typeof c.run_id === "number" ? c.run_id : null;
  if (!c.claimed) {
    const report: RunReport = {
      schedule,
      runId,
      status: "skipped",
      durationMs: now() - startedMs,
      jobs: {},
      reason: "another run of this schedule started recently",
    };
    log("info", "cron.run", { ...report });
    return report;
  }

  const reports: Record<string, JobReport> = {};
  for (const [name, fn] of jobs) {
    const t0 = now();
    if (t0 >= deadlineMs) {
      reports[name] = { status: "skipped", durationMs: 0, error: "time budget spent" };
      log("warn", "cron.job", { schedule, runId, job: name, ...reports[name] });
      continue;
    }
    try {
      const result = await fn({ db, nowMs: t0, deadlineMs, now });
      reports[name] = { status: "ok", durationMs: now() - t0, result };
      log("info", "cron.job", { schedule, runId, job: name, ...reports[name] });
    } catch (err) {
      reports[name] = { status: "failed", durationMs: now() - t0, error: errorMessage(err) };
      log("error", "cron.job", { schedule, runId, job: name, ...reports[name] });
    }
  }

  const status = overall(Object.values(reports));
  const report: RunReport = { schedule, runId, status, durationMs: now() - startedMs, jobs: reports };
  if (runId !== null) {
    const { error } = await db.rpc("ops_job_finish", {
      p_run_id: runId,
      p_status: status,
      p_details: JSON.parse(JSON.stringify({ jobs: reports })),
    });
    if (error) log("warn", "cron.finish_failed", { schedule, runId, error: error.message });
  }
  log(status === "ok" ? "info" : "error", "cron.run", {
    schedule,
    runId,
    status,
    durationMs: report.durationMs,
    failedJobs: Object.entries(reports)
      .filter(([, r]) => r.status === "failed")
      .map(([n]) => n),
  });
  return report;
}
