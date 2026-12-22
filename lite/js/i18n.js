// Tiny i18n: JSON catalogs in i18n/{ro,ru,en}.json, "{name}" placeholders,
// plural forms as {"one": "...", "few": "...", "many": "...", "other": "..."} objects.
// Romanian is the default; the choice is remembered in localStorage.

export const LANGS = ["ro", "ru", "en"];
const LOCALE = { ro: "ro-RO", ru: "ru-RU", en: "en-US" };
const KEY = "tp-lite-lang";

let lang = "ro";
let cat = {};
let fallback = {};
const listeners = new Set();

function stored() {
  try { const v = localStorage.getItem(KEY); return LANGS.includes(v) ? v : null; } catch { return null; }
}

async function fetchCat(l) {
  const r = await fetch(`i18n/${l}.json`);
  if (!r.ok) throw new Error(`i18n ${l}: ${r.status}`);
  return r.json();
}

export async function initI18n() {
  lang = stored() || "ro";
  const [c, f] = await Promise.all([fetchCat(lang), lang === "en" ? null : fetchCat("en").catch(() => ({}))]);
  cat = c;
  fallback = f || c;
  document.documentElement.lang = lang;
}

export async function setLang(l) {
  if (!LANGS.includes(l) || l === lang) return;
  cat = await fetchCat(l);
  lang = l;
  try { localStorage.setItem(KEY, l); } catch { /* private mode */ }
  document.documentElement.lang = l;
  listeners.forEach((fn) => fn(l));
}
export const getLang = () => lang;
export const locale = () => LOCALE[lang];
export const onLang = (fn) => listeners.add(fn);

function lookup(obj, key) {
  let o = obj;
  for (const k of key.split(".")) { if (o == null) return undefined; o = o[k]; }
  return o;
}
const plural = new Map();

/** t("drivers.title"), t("x.count", {count: 3}). Unknown keys fall back to English, then the key. */
export function t(key, params) {
  let v = lookup(cat, key);
  if (v === undefined) v = lookup(fallback, key);
  if (v === undefined) return key;
  if (typeof v === "object" && v !== null && "other" in v) {
    const n = Number(params?.count ?? 0);
    let pr = plural.get(lang);
    if (!pr) { pr = new Intl.PluralRules(LOCALE[lang]); plural.set(lang, pr); }
    v = (v[pr.select(n)] ?? v.other).replace(/#/g, num(n));
  }
  if (typeof v !== "string") return key;
  if (!params) return v;
  return v.replace(/\{(\w+)\}/g, (m, k) => (k in params ? (typeof params[k] === "number" ? num(params[k]) : String(params[k])) : m));
}
/** Same as t() but returns undefined for a missing key (used for optional per-code texts). */
export function tMaybe(key, params) {
  const v = lookup(cat, key);
  return v === undefined ? undefined : t(key, params);
}

// ---------- formatters ----------
const nf = new Map();
function getNf(opts) {
  const k = lang + JSON.stringify(opts);
  let f = nf.get(k);
  if (!f) { f = new Intl.NumberFormat(LOCALE[lang], opts); nf.set(k, f); }
  return f;
}
export const num = (n, digits = 0) => getNf({ maximumFractionDigits: digits, minimumFractionDigits: 0 }).format(n);
export const money = (n) => getNf({ style: "currency", currency: "USD" }).format(n || 0);
export const pct = (n) => getNf({ style: "percent", maximumFractionDigits: 0 }).format(n);

const UNITS = { en: ["h", "m", ""], ro: ["h", "min", " "], ru: ["ч", "мин", " "] };
/** Engine minutes → "10h 30m" / "10 h 30 min" / "10 ч 30 мин". Formatting only: no arithmetic on hours. */
export function dur(min) {
  const [hu, mu, sp] = UNITS[lang];
  const total = Math.max(0, Math.round(Number(min) || 0));
  const h = Math.floor(total / 60), m = total % 60;
  if (h === 0) return `${m}${sp}${mu}`;
  if (m === 0) return `${h}${sp}${hu}`;
  return `${h}${sp}${hu} ${m}${sp}${mu}`;
}
/** h:mm stays numeric in every language. */
export function hmm(min) {
  const total = Math.max(0, Math.round(Number(min) || 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

const dfCache = new Map();
function df(tz, style) {
  const k = `${lang}|${tz}|${style}`;
  let f = dfCache.get(k);
  if (!f) {
    const o = { timeZone: tz };
    if (style === "dt") Object.assign(o, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: lang === "en" ? "h12" : "h23" });
    if (style === "dty") Object.assign(o, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: lang === "en" ? "h12" : "h23" });
    if (style === "t") Object.assign(o, { hour: "2-digit", minute: "2-digit", hourCycle: lang === "en" ? "h12" : "h23" });
    if (style === "d") Object.assign(o, { year: "numeric", month: "short", day: "numeric" });
    if (style === "wd") Object.assign(o, { weekday: "short", month: "short", day: "numeric" });
    f = new Intl.DateTimeFormat(LOCALE[lang], o);
    dfCache.set(k, f);
  }
  return f;
}
const abbrCache = new Map();
/** US-style zone abbreviation ("CST"), like the full app, in every language. */
export function tzAbbr(ms, tz) {
  const hourKey = `${tz}|${Math.floor(ms / 3_600_000)}`;
  let a = abbrCache.get(hourKey);
  if (!a) {
    a = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(new Date(ms)).find((p) => p.type === "timeZoneName")?.value || tz;
    if (abbrCache.size > 2000) abbrCache.clear();
    abbrCache.set(hourKey, a);
  }
  return a;
}
const toMs = (v) => (typeof v === "number" ? v : Date.parse(v));
/** Date + time in tz with the zone abbreviation. */
export const fdt = (v, tz, withYear = false) => { const ms = toMs(v); return Number.isFinite(ms) ? `${df(tz, withYear ? "dty" : "dt").format(ms)} ${tzAbbr(ms, tz)}` : "—"; };
export const ftime = (v, tz) => { const ms = toMs(v); return Number.isFinite(ms) ? df(tz, "t").format(ms) : "—"; };
/** A plain calendar date "YYYY-MM-DD" (no zone shift). */
export function fdate(ymd) {
  if (!ymd) return "—";
  const [y, m, d] = String(ymd).split("-").map(Number);
  if (!y || !m || !d) return String(ymd);
  return df("UTC", "d").format(Date.UTC(y, m - 1, d, 12));
}
export function fweekday(ymd) {
  const [y, m, d] = String(ymd).split("-").map(Number);
  return df("UTC", "wd").format(Date.UTC(y, m - 1, d, 12));
}
