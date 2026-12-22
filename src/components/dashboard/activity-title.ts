import type { Translator } from "@/i18n/translator";

/**
 * Localizes the English activity titles built by the `v_recent_activity` view
 * (supabase/migrations/20261226000600_ops_perf.sql). The view only returns a
 * finished English sentence, so each kind's pattern is parsed back into its parts
 * (load number, statuses, driver, …) and re-assembled from dashboard `activity.*`.
 * Anything that doesn't match is shown unchanged, so a view change can never
 * produce a wrong sentence — only an untranslated one.
 */

const LOAD_STATUS: Record<string, string> = {
  Available: "available",
  Assigned: "assigned",
  Dispatched: "dispatched",
  "Picked up": "picked_up",
  "In transit": "in_transit",
  Delivered: "delivered",
  Cancelled: "cancelled",
};

const DUTY_STATUS: Record<string, string> = {
  "Off duty": "off_duty",
  "Sleeper berth": "sleeper_berth",
  Driving: "driving",
  "On duty (not driving)": "on_duty_not_driving",
};

export function localizeActivityTitle(
  kind: string,
  title: string,
  t: Translator<"dashboard">,
  common: Translator<"common">,
): string {
  const load = (english: string) => {
    const value = LOAD_STATUS[english];
    return value ? common.dynamic(`status.load.${value}`, undefined, english) : english;
  };
  let m: RegExpExecArray | null;
  switch (kind) {
    case "load_created":
      if ((m = /^Load (.+) created$/.exec(title))) return t("activity.loadCreated", { load: m[1] });
      break;
    case "load_status":
      if ((m = /^Load (.+?): (.+) → (.+)$/.exec(title)) && LOAD_STATUS[m[2]!] && LOAD_STATUS[m[3]!]) {
        return t("activity.loadStatus", { load: m[1], from: load(m[2]!), to: load(m[3]!) });
      }
      break;
    case "duty_status":
      if ((m = /^(.+): ([^:]+)$/.exec(title)) && DUTY_STATUS[m[2]!]) {
        const status = common.dynamic(`status.duty.${DUTY_STATUS[m[2]!]}`, undefined, m[2]);
        return t("activity.dutyStatus", { driver: m[1], status });
      }
      break;
    case "document_uploaded":
      if ((m = /^Document uploaded: ([\s\S]+)$/.exec(title))) return t("activity.documentUploaded", { title: m[1] });
      break;
    case "violation_created":
      if ((m = /^Violation: (.+) — (.+)$/.exec(title))) {
        return t("activity.violationCreated", { rule: m[1], driver: m[2] });
      }
      break;
    case "correction_requested":
      if ((m = /^Log correction requested — (.+)$/.exec(title))) {
        return t("activity.correctionRequested", { driver: m[1] });
      }
      break;
    case "correction_approved":
    case "correction_rejected":
      if ((m = /^Log correction (approved|rejected) — (.+)$/.exec(title))) {
        return m[1] === "approved"
          ? t("activity.correctionApproved", { driver: m[2] })
          : t("activity.correctionRejected", { driver: m[2] });
      }
      break;
  }
  return title;
}
