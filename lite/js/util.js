// Small helpers shared by every view: escaping, ids, time zones, formatting.
// Everything that comes from the database is text: build HTML only through esc().

export const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export const MIN = 60_000;
export const HOUR = 3_600_000;
export const DAY = 86_400_000;

/** Short random id that fits the db path grammar. */
export function newId(prefix = "") {
  const a = new Uint8Array(9);
  crypto.getRandomValues(a);
  return prefix + Array.from(a, (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 14);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- time zones (no library: Intl only) ----------

const dtfCache = new Map();
function dtf(tz) {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
    dtfCache.set(tz, f);
  }
  return f;
}

export function isValidTz(tz) {
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
}

/** Wall-clock parts of an instant in a zone. */
export function partsIn(ms, tz) {
  const p = {};
  for (const x of dtf(tz).formatToParts(new Date(ms))) if (x.type !== "literal") p[x.type] = +x.value;
  return { y: p.year, mo: p.month, d: p.day, h: p.hour === 24 ? 0 : p.hour, mi: p.minute, s: p.second };
}

function offsetAt(ms, tz) {
  const p = partsIn(ms, tz);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
}

/** Local wall time (y, mo 1-based, d, h, mi) in tz → epoch ms. Times in a DST gap move forward. */
export function zonedToEpoch(y, mo, d, h, mi, tz) {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const cands = [...new Set([guess - offsetAt(guess - 12 * HOUR, tz), guess - offsetAt(guess + 12 * HOUR, tz)])].sort((a, b) => a - b);
  for (const c of cands) {
    const p = partsIn(c, tz);
    if (p.h === h && p.mi === mi && p.d === d) return c; // first match (earlier one when the hour repeats)
  }
  return cands[cands.length - 1]; // DST gap: the later instant, i.e. the wall time moves forward
}

const pad = (n) => String(n).padStart(2, "0");

/** "YYYY-MM-DD" of an instant in tz. */
export function ymdIn(ms, tz) {
  const p = partsIn(ms, tz);
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}`;
}
/** "YYYY-MM-DDTHH:mm" (datetime-local value) of an instant in tz. */
export function localInputValue(ms, tz) {
  const p = partsIn(ms, tz);
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`;
}
/** Parse a datetime-local value as wall time in tz. */
export function parseLocalInput(v, tz) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v || "");
  if (!m) return NaN;
  return zonedToEpoch(+m[1], +m[2], +m[3], +m[4], +m[5], tz);
}
/** "YYYY-MM-DD" + "HH:mm" day start → epoch of that carrier-day start in tz. */
export function dayStartEpoch(ymd, dayStart, tz) {
  const [y, mo, d] = ymd.split("-").map(Number);
  const [h, mi] = (dayStart || "00:00").split(":").map(Number);
  return zonedToEpoch(y, mo, d, h || 0, mi || 0, tz);
}
/** Calendar arithmetic on "YYYY-MM-DD". */
export function addDaysYmd(ymd, n) {
  const [y, mo, d] = ymd.split("-").map(Number);
  const t = new Date(Date.UTC(y, mo - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}
/** Carrier day ("YYYY-MM-DD" on which the 24h period starts) that contains an instant. */
export function carrierDayOf(ms, dayStart, tz) {
  let ymd = ymdIn(ms, tz);
  if (dayStartEpoch(ymd, dayStart, tz) > ms) ymd = addDaysYmd(ymd, -1);
  return ymd;
}
/** Today in the viewer's own zone (for date inputs). */
export function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
/** Days from today (viewer's calendar) to a "YYYY-MM-DD" date; negative when past. */
export function daysUntil(ymd) {
  if (!ymd) return null;
  const [y, mo, d] = ymd.split("-").map(Number);
  const [ty, tm, td] = todayLocal().split("-").map(Number);
  return Math.round((Date.UTC(y, mo - 1, d) - Date.UTC(ty, tm - 1, td)) / DAY);
}
export const monthKey = (ms, tz) => ymdIn(ms, tz).slice(0, 7);

export const US_ZONES = [
  "America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles",
  "America/Anchorage", "Pacific/Honolulu", "America/Detroit", "America/Indiana/Indianapolis",
  "America/Kentucky/Louisville", "America/Boise", "UTC",
];

// ---------- validation ----------
export const RX = {
  state: /^[A-Z]{2}$/,
  vin: /^[A-HJ-NPR-Z0-9]{17}$/,
  phone: /^\+?[0-9 ()\-.]{7,20}$/,
  email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  code: /^[A-Z0-9-]{2,20}$/,
  ymd: /^\d{4}-\d{2}-\d{2}$/,
  hhmm: /^([01]\d|2[0-3]):[0-5]\d$/,
};

/** CSV with a BOM so spreadsheet apps read UTF-8 (Romanian/Russian letters). */
export function toCsv(rows) {
  const cell = (v) => {
    let s = String(v ?? "");
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // no formula injection
    return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "\ufeff" + rows.map((r) => r.map(cell).join(",")).join("\r\n");
}
