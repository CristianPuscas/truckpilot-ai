/**
 * Structured (one JSON object per line) logs for scheduled jobs. Vercel / any log
 * drain can filter on `source = "cron"`. Never pass secrets, tokens or personal data:
 * only counts, ids, durations and error messages.
 */
export type JobLogLevel = "info" | "warn" | "error";

export type JobLogger = (level: JobLogLevel, event: string, fields?: Record<string, unknown>) => void;

export const jsonLogger: JobLogger = (level, event, fields = {}) => {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, source: "cron", event, ...fields });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
};

/** Error message without stack traces (they may include file paths / env details). */
export function errorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : typeof err === "string" ? err : "Unknown error";
  return msg.length > 500 ? `${msg.slice(0, 500)}…` : msg;
}
