// TruckPilot Lite: shell, router (#hash), capabilities, language, hot-reload state.
import { initI18n, t, setLang, onLang, getLang, LANGS } from "./i18n.js";
import { state, connect, onChange, allLoaded, list, settings } from "./store.js";
import { toast, confirmDialog, openDialog, closeDialog, draft } from "./ui.js";
import { esc } from "./util.js";
import * as dashboard from "./views/dashboard.js";
import * as drivers from "./views/drivers.js";
import * as fleet from "./views/fleet.js";
import * as loads from "./views/loads.js";
import * as hos from "./views/hos.js";
import * as cycle from "./views/cycle.js";
import * as documents from "./views/documents.js";
import * as reports from "./views/reports.js";
import * as assistant from "./views/assistant.js";
import * as company from "./views/company.js";
import { loadDemo, deleteDemo } from "./demo.js";

const VIEWS = { dashboard, drivers, fleet, loads, hos, cycle, documents, reports, assistant, company };
const $ = (s) => document.querySelector(s);

const ui = {}; // per-view UI state (selected driver, day, filters, drafts); kept across hot reloads
const app = {
  route: "dashboard",
  caps: { db: null, assets: null, sample: undefined, downloads: null, desktop: null, user: null },
  nav(route, opts = {}) {
    if (!VIEWS[route]) route = "dashboard";
    Object.assign(ui, opts);
    if (location.hash.slice(1) !== route) history.replaceState(null, "", `#${route}`);
    app.route = route;
    closeDrawer();
    render(true);
  },
  rerender: () => render(true),
  async download(filename, data) {
    const d = app.caps.downloads;
    if (!d) { toast(t("errors.noDownloads"), "err"); return false; }
    try { await d.save({ filename, data }); toast(t("common.downloaded")); return true; } catch (e) {
      if (e?.code === "declined") return false;
      toast(e?.code === "rate_limited" ? t("errors.rate") : e?.code === "host_unavailable" ? t("errors.hostSave") : t("errors.noDownloads"), "err");
      return false;
    }
  },
  async loadDemo() {
    if (!state.db || !allLoaded()) { toast(t("errors.notReady"), "err"); return; }
    if (list("drivers").some((d) => d.demo)) { toast(t("demo.already"), "err"); return; }
    if (!(await confirmDialog({ title: t("demo.loadTitle"), text: t("demo.loadText"), confirm: t("demo.load") }))) return;
    const body = openDialog({ title: t("demo.loading"), body: `<progress id="pg" max="1" value="0"></progress>` });
    try {
      await loadDemo((i, n) => { const p = body.querySelector("#pg"); if (p) { p.max = n; p.value = i; } });
      closeDialog();
      toast(t("demo.loaded"));
      app.nav("dashboard");
    } catch (e) { closeDialog(); console.error(e); toast(t("demo.failed"), "err"); }
  },
  async deleteDemo() {
    if (!(await confirmDialog({ title: t("demo.deleteTitle"), text: t("demo.deleteText"), confirm: t("demo.delete"), danger: true }))) return;
    const body = openDialog({ title: t("demo.deleting"), body: `<progress id="pg" max="1" value="0"></progress>` });
    try {
      const n = await deleteDemo((i, m) => { const p = body.querySelector("#pg"); if (p) { p.max = m; p.value = i; } });
      closeDialog();
      toast(t("demo.deleted", { n }));
    } catch (e) { closeDialog(); console.error(e); toast(t("demo.failed"), "err"); }
  },
};

const NAV = ["dashboard", "hos", "cycle", "drivers", "fleet", "loads", "documents", "reports", "assistant", "company"];

// ---------- static text ----------
function applyStatic() {
  document.querySelectorAll("[data-i18n]").forEach((el) => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll("[data-i18n-aria]").forEach((el) => el.setAttribute("aria-label", t(el.dataset.i18nAria)));
  const sel = $("#lang");
  if (sel) sel.value = getLang();
}

// ---------- render ----------
let pending = false;
function render(force = false) {
  const main = $("#main");
  // never rebuild under a field the owner is typing in; render when they leave it
  const a = document.activeElement;
  if (!force && a && main.contains(a) && a.matches("input,textarea,select")) {
    if (!pending) { pending = true; a.addEventListener("blur", () => { pending = false; setTimeout(() => render(), 0); }, { once: true }); }
    banner();
    return;
  }
  document.querySelectorAll("[data-route]").forEach((b) => b.setAttribute("aria-current", b.dataset.route === app.route ? "page" : "false"));
  $("#ptitle").textContent = t(`nav.${app.route}`);
  document.title = `${t(`nav.${app.route}`)} · TruckPilot Lite`;
  banner();
  if (state.dbStatus === "connecting" && !allLoaded()) {
    main.innerHTML = `<div class="loading" role="status"><span class="spin"></span>${esc(t("app.loading"))}</div>`;
    return;
  }
  const sy = main.scrollTop;
  try {
    VIEWS[app.route].render(main, app, ui);
  } catch (e) {
    console.error(e);
    main.innerHTML = `<div class="card"><h2>${esc(t("errors.viewTitle"))}</h2><p class="muted">${esc(t("errors.viewText"))}</p><button class="btn" id="retry">${esc(t("common.retry"))}</button></div>`;
    main.querySelector("#retry").onclick = () => render(true);
  }
  if (!force) main.scrollTop = sy;
}

function banner() {
  const b = $("#banner");
  let msg = "", kind = "info";
  if (state.dbStatus === "slow") { msg = t("app.slow"); kind = "warn"; }
  else if (state.dbStatus === "offline") { msg = t("app.offline"); kind = "warn"; }
  else if (state.dbStatus === "error") { msg = t("app.dbError"); kind = "err"; }
  else if (app.notOwner) { msg = t("app.notOwner"); kind = "warn"; }
  b.hidden = !msg;
  b.className = `banner ${kind}`;
  b.textContent = msg;
  const pill = $("#syncpill");
  pill.textContent = t(`app.status.${state.dbStatus}`);
  pill.className = `pill ${state.dbStatus}`;
}

// ---------- drawer (phones) ----------
function openDrawer() { document.body.classList.add("drawer"); $("#side").setAttribute("aria-hidden", "false"); }
function closeDrawer() { document.body.classList.remove("drawer"); }

// ---------- hot reload: keep where the owner was and what they typed ----------
function hot() {
  const h = self.claude?.hot;
  if (!h) return;
  h.snapshot?.(() => {
    const keep = {};
    for (const [k, v] of Object.entries(ui)) if (!k.startsWith("_") && typeof v !== "function") keep[k] = v;
    if (keep.chat) keep.chat = keep.chat.filter((m) => !m.pending);
    delete keep.aiBusy;
    return { route: app.route, ui: JSON.parse(JSON.stringify(keep)), draft: draft.key ? { key: draft.key, values: draft.values } : null };
  });
}
function restore(d) {
  if (!d || typeof d !== "object") return;
  if (d.ui && typeof d.ui === "object") Object.assign(ui, d.ui);
  if (d.draft?.key) { draft.key = d.draft.key; draft.values = d.draft.values; }
  if (d.route && VIEWS[d.route]) app.route = d.route;
}

// ---------- desktop app icon ----------
function drawIcon() {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d");
  g.fillStyle = "#0B1B33"; g.beginPath(); g.roundRect(0, 0, 256, 256, 56); g.fill();
  g.fillStyle = "#2563EB"; g.fillRect(34, 92, 116, 70);
  g.fillStyle = "#E2E8F0"; g.beginPath(); g.moveTo(150, 110); g.lineTo(194, 110); g.lineTo(222, 138); g.lineTo(222, 162); g.lineTo(150, 162); g.closePath(); g.fill();
  g.fillStyle = "#0B1B33"; g.fillRect(162, 118, 28, 18);
  for (const x of [70, 186]) { g.fillStyle = "#E2E8F0"; g.beginPath(); g.arc(x, 170, 20, 0, 7); g.fill(); g.fillStyle = "#0B1B33"; g.beginPath(); g.arc(x, 170, 8, 0, 7); g.fill(); }
  return c.toDataURL("image/png");
}

// ---------- boot ----------
async function boot() {
  const h = self.claude?.hot;
  if (h?.ready) h.ready((d) => { restore(d); render(true); });
  else restore(h?.data);
  const fromHash = location.hash.slice(1);
  if (VIEWS[fromHash]) app.route = fromHash;
  try { await initI18n(); } catch (e) { console.error(e); }
  applyStatic();
  // nav
  document.querySelectorAll("[data-route]").forEach((b) => (b.onclick = (e) => { e.preventDefault(); app.nav(b.dataset.route); }));
  $("#menu-btn").onclick = openDrawer;
  $("#more-btn").onclick = openDrawer;
  $("#scrim").onclick = closeDrawer;
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeDrawer(); });
  $("#lang").onchange = (e) => setLang(e.target.value);
  onLang(() => { applyStatic(); render(true); });
  addEventListener("hashchange", () => { const r = location.hash.slice(1); if (VIEWS[r] && r !== app.route) { app.route = r; render(true); } });
  onChange(() => render());
  hot();
  render(true);

  const use = (n) => (self.claude?.use ? self.claude.use(n).catch(() => null) : Promise.resolve(null));
  use("db").then((db) => { app.caps.db = db; connect(db); render(true); });
  use("assets").then((x) => { app.caps.assets = x; if (["documents", "company"].includes(app.route)) render(); });
  use("sample").then((x) => { app.caps.sample = x; if (app.route === "assistant") render(); });
  use("downloads").then((x) => { app.caps.downloads = x; if (["reports", "company"].includes(app.route)) render(); });
  use("desktop").then((x) => { app.caps.desktop = x; x?.app?.dock?.setIcon?.(drawIcon()).catch(() => {}); });
  use("user").then(async (u) => {
    app.caps.user = u;
    const owner = u ? await u.isOwner().catch(() => null) : null;
    app.notOwner = owner === false;
    banner();
  });
  // claude:export: hand over whole lists (screens may show filtered rows)
  addEventListener("claude:export", (e) => {
    const s = settings();
    const set = (rows) => e.detail?.setRows?.("#main", rows);
    if (app.route === "drivers") set(list("drivers").map((d) => ({ [t("drivers.fullName")]: d.fullName, [t("drivers.code")]: d.driverCode, CDL: `${d.cdlNumber} ${d.cdlState}`, [t("drivers.cdlExpires")]: d.cdlExpiresOn || "", [t("drivers.medicalExpires")]: d.medicalExpiresOn || "", [t("drivers.timezone")]: d.timezone || s.timezone })));
    else if (app.route === "loads") set(list("loads").map((l) => ({ [t("loads.number")]: l.loadNumber, [t("loads.status")]: t(`loadStatus.${l.status}`), [t("loads.broker")]: l.brokerName, [t("loads.route")]: `${l.pickupCity}, ${l.pickupState} → ${l.deliveryCity}, ${l.deliveryState}`, [t("loads.rateUsd")]: l.rate, [t("loads.miles")]: l.miles ?? "" })));
    else if (app.route === "documents") set(list("documents").map((d) => ({ [t("docs.type_")]: t(`docs.type.${d.type}`), [t("docs.titleField")]: d.title || d.fileName || "", [t("docs.expires")]: d.expiresOn || "" })));
  });
}

boot();
