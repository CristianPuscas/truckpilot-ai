import { describe, expect, it, vi } from "vitest";

import type { JobLogger } from "../log";
import { runSchedule } from "../runner";
import type { Job } from "../tasks";

import { mockDb } from "./mock-db";

const claimed = () => ({ data: { claimed: true, run_id: 42 }, error: null });

function capture() {
  const lines: { level: string; event: string; fields: Record<string, unknown> }[] = [];
  const log: JobLogger = (level, event, fields = {}) => lines.push({ level, event, fields });
  return { lines, log };
}

describe("runSchedule", () => {
  it("runs every job, isolates a failure and records a partial run", async () => {
    const db = mockDb({ rpc: { ops_job_begin: claimed, ops_job_finish: () => ({ data: null, error: null }) } });
    const ran: string[] = [];
    const jobs: [string, Job][] = [
      ["first", async () => (ran.push("first"), { n: 1 })],
      ["boom", async () => {
        ran.push("boom");
        throw new Error("database unavailable");
      }],
      ["last", async () => (ran.push("last"), { n: 3 })],
    ];
    const { lines, log } = capture();
    const report = await runSchedule(db.client, "daily", { jobs, log });

    expect(ran).toEqual(["first", "boom", "last"]);
    expect(report.status).toBe("partial");
    expect(report.runId).toBe(42);
    expect(report.jobs.first).toMatchObject({ status: "ok", result: { n: 1 } });
    expect(report.jobs.boom).toMatchObject({ status: "failed", error: "database unavailable" });
    expect(report.jobs.last.status).toBe("ok");

    const begin = db.rpcCalls.find((c) => c.name === "ops_job_begin");
    expect(begin?.args).toEqual({ p_job: "cron:daily", p_min_interval_seconds: 600 });
    const finish = db.rpcCalls.find((c) => c.name === "ops_job_finish");
    expect(finish?.args).toMatchObject({ p_run_id: 42, p_status: "partial" });
    expect(Object.keys((finish?.args.p_details as { jobs: object }).jobs)).toEqual(["first", "boom", "last"]);

    // one structured line per job + one for the run
    expect(lines.filter((l) => l.event === "cron.job")).toHaveLength(3);
    expect(lines.at(-1)).toMatchObject({ level: "error", event: "cron.run", fields: { status: "partial", failedJobs: ["boom"] } });
  });

  it("reports ok when every job succeeds and failed when all fail", async () => {
    const db = mockDb({ rpc: { ops_job_begin: claimed, ops_job_finish: () => ({ data: null, error: null }) } });
    const okRun = await runSchedule(db.client, "hourly", { jobs: [["a", async () => ({})]], log: () => {} });
    expect(okRun.status).toBe("ok");
    const badRun = await runSchedule(db.client, "hourly", {
      jobs: [["a", async () => Promise.reject(new Error("x"))]],
      log: () => {},
    });
    expect(badRun.status).toBe("failed");
  });

  it("does nothing when another run holds the claim", async () => {
    const db = mockDb({ rpc: { ops_job_begin: () => ({ data: { claimed: false, run_id: 7 }, error: null }) } });
    const job = vi.fn(async () => ({}));
    const report = await runSchedule(db.client, "daily", { jobs: [["a", job]], log: () => {} });
    expect(report.status).toBe("skipped");
    expect(job).not.toHaveBeenCalled();
    expect(db.rpcCalls.map((c) => c.name)).toEqual(["ops_job_begin"]);
  });

  it("fails without running jobs when the claim errors", async () => {
    const db = mockDb({ rpc: { ops_job_begin: () => ({ data: null, error: { message: "permission denied" } }) } });
    const job = vi.fn(async () => ({}));
    const report = await runSchedule(db.client, "daily", { jobs: [["a", job]], log: () => {} });
    expect(report.status).toBe("failed");
    expect(report.reason).toContain("permission denied");
    expect(job).not.toHaveBeenCalled();
  });

  it("skips the remaining jobs once the time budget is spent", async () => {
    const db = mockDb({ rpc: { ops_job_begin: claimed, ops_job_finish: () => ({ data: null, error: null }) } });
    let t = 0;
    const now = () => t;
    const slow: Job = async () => {
      t += 1000;
      return {};
    };
    const never = vi.fn(async () => ({}));
    const report = await runSchedule(db.client, "daily", {
      jobs: [["slow", slow], ["never", never]],
      budgetMs: 500,
      now,
      log: () => {},
    });
    expect(report.jobs.slow.status).toBe("ok");
    expect(report.jobs.never).toMatchObject({ status: "skipped", error: "time budget spent" });
    expect(never).not.toHaveBeenCalled();
    expect(report.status).toBe("ok");
  });
});
