/**
 * Single source of truth for status → colour/label mapping (ARCHITECTURE_PLAN §6.3).
 * Consumed by `StatusBadge` and anything else that colours a status (charts,
 * timeline legends). Class names are written out in full so Tailwind can see them.
 */

export type StatusTone =
  | "slate"
  | "zinc"
  | "indigo"
  | "green"
  | "amber"
  | "orange"
  | "sky"
  | "blue"
  | "violet"
  | "rose"
  | "red";

export type StatusStyle = {
  label: string;
  /** Short code (e.g. duty status "D", "ON"). */
  short?: string;
  tone: StatusTone;
  /** Dashed outline, no fill (used for "no data"). */
  outline?: boolean;
};

/** Badge classes per tone: bg-50 / text-700 / ring-600/20, plus the dot colour. */
export const TONE_CLASSES: Record<StatusTone, { badge: string; dot: string }> = {
  slate: { badge: "bg-slate-50 text-slate-700 ring-slate-600/20", dot: "bg-slate-500" },
  zinc: { badge: "bg-zinc-50 text-zinc-600 ring-zinc-500/25", dot: "bg-zinc-400" },
  indigo: { badge: "bg-indigo-50 text-indigo-700 ring-indigo-600/20", dot: "bg-indigo-600" },
  green: { badge: "bg-green-50 text-green-700 ring-green-600/20", dot: "bg-green-600" },
  amber: { badge: "bg-amber-50 text-amber-700 ring-amber-600/25", dot: "bg-amber-500" },
  orange: { badge: "bg-orange-50 text-orange-700 ring-orange-600/20", dot: "bg-orange-500" },
  sky: { badge: "bg-sky-50 text-sky-700 ring-sky-600/20", dot: "bg-sky-500" },
  blue: { badge: "bg-blue-50 text-blue-700 ring-blue-600/20", dot: "bg-blue-600" },
  violet: { badge: "bg-violet-50 text-violet-700 ring-violet-600/20", dot: "bg-violet-600" },
  rose: { badge: "bg-rose-50 text-rose-700 ring-rose-600/20", dot: "bg-rose-500" },
  red: { badge: "bg-red-50 text-red-700 ring-red-600/20", dot: "bg-red-600" },
};

/** Hex per tone, for charts (Recharts needs concrete colours). */
export const TONE_HEX: Record<StatusTone, string> = {
  slate: "#64748b",
  zinc: "#a1a1aa",
  indigo: "#4f46e5",
  green: "#16a34a",
  amber: "#d97706",
  orange: "#ea580c",
  sky: "#0ea5e9",
  blue: "#2563eb",
  violet: "#7c3aed",
  rose: "#e11d48",
  red: "#dc2626",
};

export const STATUS_STYLES = {
  duty: {
    off_duty: { label: "Off duty", short: "OFF", tone: "slate" },
    sleeper_berth: { label: "Sleeper berth", short: "SB", tone: "indigo" },
    driving: { label: "Driving", short: "D", tone: "green" },
    on_duty_not_driving: { label: "On duty", short: "ON", tone: "amber" },
  },
  activity: {
    driving: { label: "Driving", short: "D", tone: "green" },
    on_duty: { label: "On duty", short: "ON", tone: "amber" },
    sleeper: { label: "Sleeper", short: "SB", tone: "indigo" },
    on_break: { label: "On break", tone: "sky" },
    off_duty: { label: "Off duty", short: "OFF", tone: "slate" },
    no_data: { label: "No data", tone: "zinc", outline: true },
  },
  availability: {
    available: { label: "Available", tone: "green" },
    on_load: { label: "On load", tone: "blue" },
    unavailable: { label: "Unavailable", tone: "amber" },
    inactive: { label: "Inactive", tone: "slate" },
  },
  load: {
    available: { label: "Available", tone: "slate" },
    assigned: { label: "Assigned", tone: "sky" },
    dispatched: { label: "Dispatched", tone: "blue" },
    picked_up: { label: "Picked up", tone: "indigo" },
    in_transit: { label: "In transit", tone: "violet" },
    delivered: { label: "Delivered", tone: "green" },
    cancelled: { label: "Cancelled", tone: "rose" },
  },
  employment: {
    active: { label: "Active", tone: "green" },
    on_leave: { label: "On leave", tone: "amber" },
    inactive: { label: "Inactive", tone: "slate" },
    terminated: { label: "Terminated", tone: "rose" },
  },
  equipment: {
    active: { label: "Active", tone: "green" },
    in_shop: { label: "In shop", tone: "amber" },
    out_of_service: { label: "Out of service", tone: "rose" },
    retired: { label: "Retired", tone: "slate" },
  },
  hosAlert: {
    ok: { label: "OK", tone: "green" },
    warning: { label: "Warning", tone: "amber" },
    out_of_hours: { label: "Out of hours", tone: "orange" },
    violation: { label: "Violation", tone: "red" },
  },
  severity: {
    low: { label: "Low", tone: "slate" },
    medium: { label: "Medium", tone: "amber" },
    high: { label: "High", tone: "orange" },
    critical: { label: "Critical", tone: "red" },
  },
  notificationSeverity: {
    info: { label: "Info", tone: "sky" },
    warning: { label: "Warning", tone: "amber" },
    critical: { label: "Critical", tone: "red" },
  },
  violationStatus: {
    open: { label: "Open", tone: "red" },
    under_review: { label: "Under review", tone: "amber" },
    confirmed: { label: "Confirmed", tone: "rose" },
    dismissed: { label: "Dismissed", tone: "slate" },
    resolved: { label: "Resolved", tone: "green" },
  },
  approval: {
    pending: { label: "Pending", tone: "amber" },
    approved: { label: "Approved", tone: "green" },
    rejected: { label: "Rejected", tone: "rose" },
    cancelled: { label: "Cancelled", tone: "slate" },
  },
  expiry: {
    valid: { label: "Valid", tone: "green" },
    expiring: { label: "Expiring", tone: "amber" },
    expired: { label: "Expired", tone: "red" },
  },
  role: {
    admin: { label: "Admin", tone: "violet" },
    dispatcher: { label: "Dispatcher", tone: "blue" },
    safety: { label: "Safety", tone: "green" },
  },
} as const satisfies Record<string, Record<string, StatusStyle>>;

export type StatusDomain = keyof typeof STATUS_STYLES;
export type StatusValue<D extends StatusDomain> = keyof (typeof STATUS_STYLES)[D] & string;

function humanize(value: string): string {
  const text = value.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Look up a status style; unknown values fall back to a neutral humanized badge. */
export function getStatusStyle(domain: StatusDomain, value: string): StatusStyle {
  const map = STATUS_STYLES[domain] as Record<string, StatusStyle>;
  return map[value] ?? { label: humanize(value), tone: "zinc" };
}

export function getStatusHex(domain: StatusDomain, value: string): string {
  return TONE_HEX[getStatusStyle(domain, value).tone];
}
