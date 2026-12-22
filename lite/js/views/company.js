// Company settings (HOS configuration), backup / restore, demo data, language, desktop install.
import { esc, RX, isValidTz, US_ZONES, sleep } from "../util.js";
import { t, getLang, setLang, LANGS, num, fdt } from "../i18n.js";
import { settings, saveSettings, state, readAll, COLLECTIONS, list, remove, setDoc } from "../store.js";
import { fieldsHtml, readForm, showErrors, toast, errMsg, V, collect, confirmDialog, openDialog, closeDialog } from "../ui.js";
import { zoneOptions } from "./drivers.js";
import { HOS_DISCLAIMER } from "../hos.js";

const fields = () => [
  { type: "section", label: t("company.secCompany") },
  { id: "name", label: t("company.name"), maxlength: 120 },
  { id: "usdot", label: t("company.usdot"), maxlength: 12, inputmode: "numeric" },
  { id: "mc", label: t("company.mc"), maxlength: 12 },
  { id: "timezone", label: t("company.timezone"), type: "select", options: zoneOptions(settings().timezone), hint: t("company.timezoneHint") },
  { type: "section", label: t("company.secHos") },
  { id: "cycle", label: t("company.cycle"), type: "select", options: [["us_70_8", t("hos.cycle708")], ["us_60_7", t("hos.cycle607")]] },
  { id: "dayStart", label: t("company.dayStart"), type: "time", hint: t("company.dayStartHint") },
  { id: "splitSleeper", label: t("company.split"), type: "checkbox" },
  { id: "restart34", label: t("company.restart"), type: "checkbox" },
  { id: "adverse", label: t("company.adverse"), type: "checkbox", hint: t("company.adverseHint") },
  { id: "shortHaul", label: t("company.shortHaul"), type: "checkbox", hint: t("company.notImplemented") },
  { id: "bigDay", label: t("company.bigDay"), type: "checkbox", hint: t("company.notImplemented") },
  { type: "section", label: t("company.secWarn") },
  { id: "warnDrive", label: t("company.warnDrive"), type: "number", min: 0, max: 660, step: 5 },
  { id: "warnShift", label: t("company.warnShift"), type: "number", min: 0, max: 840, step: 5 },
  { id: "warnBreak", label: t("company.warnBreak"), type: "number", min: 0, max: 480, step: 5 },
  { id: "warnCycle", label: t("company.warnCycle"), type: "number", min: 0, max: 4200, step: 15 },
  { type: "section", label: t("company.secOther") },
  { id: "planningMph", label: t("company.mph"), type: "number", min: 20, max: 70, step: 1, hint: t("company.mphHint") },
  { id: "expiryDays", label: t("company.expiryDays"), type: "number", min: 1, max: 180, step: 1 },
];

function validate(v) {
  return collect([
    ["timezone", isValidTz(v.timezone) ? "" : t("errors.timezone")],
    ["dayStart", V.rx(v.dayStart, RX.hhmm, "errors.time")],
    ["usdot", V.rx(v.usdot, /^\d{1,8}$/, "errors.number")],
    ["warnDrive", V.num(v.warnDrive, { min: 0, max: 660 })], ["warnShift", V.num(v.warnShift, { min: 0, max: 840 })],
    ["warnBreak", V.num(v.warnBreak, { min: 0, max: 480 })], ["warnCycle", V.num(v.warnCycle, { min: 0, max: 4200 })],
    ["planningMph", V.req(v.planningMph) || V.num(v.planningMph, { min: 20, max: 70 })], ["expiryDays", V.req(v.expiryDays) || V.num(v.expiryDays, { min: 1, max: 180 })],
  ]);
}

export function render(main, app, ui) {
  const s = settings();
  const values = ui.setDraft || s;
  const counts = COLLECTIONS.filter((c) => c !== "settings").map((c) => [c, c === "duty" ? [...state.data.duty.values()].reduce((a, d) => a + (d.events?.length || 0), 0) : list(c).length]);
  const hasDemo = COLLECTIONS.some((c) => c !== "settings" && list(c).some((x) => x.demo));
  main.innerHTML = `
  <form class="card form" id="set-form" novalidate>
    <div class="card-head"><h2>${esc(t("company.title"))}</h2></div>
    <div class="grid">${fieldsHtml(fields(), values)}</div>
    <p class="muted small">${esc(t("company.hosNote"))}</p>
    <div class="actions"><button class="btn primary" type="submit">${esc(t("common.save"))}</button></div>
  </form>
  <div class="cols">
    <section class="card"><div class="card-head"><h2>${esc(t("company.language"))}</h2></div>
      <div class="row wrap">${LANGS.map((l) => `<button class="btn${l === getLang() ? " primary" : ""}" data-lang="${l}" aria-pressed="${l === getLang()}">${esc(t(`lang.${l}`))}</button>`).join("")}</div>
      <div id="desk"></div>
    </section>
    <section class="card"><div class="card-head"><h2>${esc(t("backup.title"))}</h2></div>
      <p class="muted small">${esc(t("backup.intro"))}</p>
      <div class="row wrap">
        <button class="btn primary" id="bk-down" ${app.caps.downloads ? "" : "disabled"}>${esc(t("backup.download"))}</button>
        <label class="btn" for="bk-file">${esc(t("backup.restore"))}</label><input type="file" id="bk-file" accept=".json,application/json" class="sr">
      </div>
      ${app.caps.downloads ? "" : `<p class="muted small">${esc(t("backup.noDownloads"))}</p>`}
      <ul class="counts">${counts.map(([c, n]) => `<li><span>${esc(t(`backup.c_${c}`))}</span><b>${esc(num(n))}</b></li>`).join("")}</ul>
      <p class="muted small" id="asset-usage"></p>
    </section>
  </div>
  <section class="card demo-card"><div class="card-head"><h2>${esc(t("demo.title"))}</h2><span class="badge warning">DEMO</span></div>
    <p class="muted small">${esc(t("demo.intro"))}</p>
    <div class="row wrap"><button class="btn" id="demo-load">${esc(t("demo.load"))}</button><button class="btn ghost danger" id="demo-del" ${hasDemo ? "" : "disabled"}>${esc(t("demo.delete"))}</button></div>
  </section>
  <section class="card"><div class="card-head"><h2>${esc(t("company.about"))}</h2></div>
    <p class="small">${esc(t("company.aboutText"))}</p><p class="disc-inline small">${esc(t("hos.disclaimer"))}</p>
    <p class="muted small">${esc(t("company.engineLine"))}</p></section>`;

  const form = main.querySelector("#set-form");
  const fl = fields();
  form.addEventListener("input", () => { ui.setDraft = readForm(form, fl); });
  form.onsubmit = async (e) => {
    e.preventDefault();
    const v = readForm(form, fl);
    const errs = validate(v);
    showErrors(form, errs);
    if (Object.keys(errs).length) return;
    const btn = form.querySelector("[type=submit]");
    btn.disabled = true;
    try {
      const out = { ...v };
      for (const k of ["warnDrive", "warnShift", "warnBreak", "warnCycle", "planningMph", "expiryDays"]) out[k] = Number(v[k]);
      await saveSettings(out);
      ui.setDraft = null;
      toast(t("common.saved"));
    } catch (err) { toast(errMsg(err), "err"); } finally { btn.disabled = false; }
  };
  main.querySelectorAll("[data-lang]").forEach((b) => (b.onclick = () => setLang(b.dataset.lang)));
  main.querySelector("#bk-down").onclick = () => downloadBackup(app);
  main.querySelector("#bk-file").onchange = (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) restoreFlow(f, app); };
  main.querySelector("#demo-load").onclick = () => app.loadDemo();
  main.querySelector("#demo-del").onclick = () => app.deleteDemo();
  if (app.caps.assets) app.caps.assets.list().then(({ usage }) => {
    const el = main.querySelector("#asset-usage");
    if (el && usage) el.textContent = t("backup.assetUsage", { files: usage.files, mb: num(usage.bytes / 1048576, 1), max: num(usage.maxBytes / 1048576, 0) });
  }).catch(() => {});
  desktopButton(main.querySelector("#desk"), app);
}

async function desktopButton(box, app) {
  const desk = app.caps.desktop;
  const st = await desk?.install?.state?.().catch(() => "unavailable");
  if (!box || !st || st === "unavailable") return;
  const open = st === "installed" && desk.install.open;
  if (st !== "available" && !open) return;
  box.innerHTML = `<h3>${esc(t("desktop.title"))}</h3><p class="muted small">${esc(t("desktop.text"))}</p><button class="btn" id="desk-btn">${esc(open ? t("desktop.open") : t("desktop.install"))}</button>`;
  box.querySelector("#desk-btn").onclick = async () => {
    try { await (open ? desk.install.open() : desk.install.request()); } catch { toast(t("errors.generic"), "err"); }
  };
}

// ---------- backup ----------
async function downloadBackup(app) {
  try {
    const all = await readAll();
    const assetIds = [...new Set(all.documents.map((d) => d.data.assetId).filter(Boolean))];
    const body = { format: "truckpilot-lite-backup", version: 1, exportedAt: new Date().toISOString(), note: "Files (PDF/images) stay in the artifact's asset storage; assetIds point to them.", collections: all, assetIds };
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
    await app.download(`truckpilot-lite-backup_${stamp}.json`, JSON.stringify(body, null, 1));
  } catch (e) { toast(errMsg(e), "err"); }
}

const ID_RX = /^[A-Za-z0-9_\-.~:@+]{1,200}$/;
function validateBackup(b) {
  if (!b || typeof b !== "object" || b.format !== "truckpilot-lite-backup") return t("backup.errFormat");
  if (b.version !== 1) return t("backup.errVersion");
  if (!b.collections || typeof b.collections !== "object") return t("backup.errFormat");
  let total = 0;
  for (const [c, docs] of Object.entries(b.collections)) {
    if (!COLLECTIONS.includes(c)) return t("backup.errCollection", { c });
    if (!Array.isArray(docs)) return t("backup.errFormat");
    for (const d of docs) {
      if (!d || typeof d.id !== "string" || !ID_RX.test(d.id) || d.id === "." || d.id === ".." || !d.data || typeof d.data !== "object" || Array.isArray(d.data)) return t("backup.errDoc", { c });
      if (c === "settings" && d.id !== "company") return t("backup.errDoc", { c });
      if (c === "duty" && (!Array.isArray(d.data.events) || typeof d.data.driverId !== "string")) return t("backup.errDoc", { c });
      if (JSON.stringify(d.data).length > 250_000) return t("backup.errDoc", { c });
      total++;
    }
  }
  if (total > 20000) return t("backup.errSize");
  return null;
}

async function restoreFlow(file, app) {
  let b;
  try { b = JSON.parse(await file.text()); } catch { toast(t("backup.errJson"), "err"); return; }
  const err = validateBackup(b);
  if (err) { toast(err, "err"); return; }
  let existing;
  try { existing = await readAll(); } catch (e) { toast(errMsg(e), "err"); return; }
  const existingCount = Object.values(existing).reduce((a, d) => a + d.length, 0);
  const summary = COLLECTIONS.map((c) => `${t(`backup.c_${c}`)}: ${(b.collections[c] || []).length}`).join("\n");
  const ok = await confirmDialog({
    title: t("backup.confirmTitle"),
    text: `${t("backup.confirmText", { at: b.exportedAt || "?" })}\n\n${summary}${existingCount ? `\n\n${t("backup.overwriteWarn", { n: existingCount })}` : ""}`,
    confirm: existingCount ? t("backup.overwrite") : t("backup.restore"),
    danger: !!existingCount,
    requireText: existingCount ? t("backup.confirmWord") : null,
  });
  if (!ok) return;
  const body = openDialog({ title: t("backup.restoring"), body: `<p id="rs-prog" class="muted">…</p><progress id="rs-bar" max="1" value="0"></progress>` });
  const prog = (i, n, label) => { const p = body.querySelector("#rs-prog"), bar = body.querySelector("#rs-bar"); if (p) p.textContent = `${label} ${i} / ${n}`; if (bar) { bar.max = n || 1; bar.value = i; } };
  try {
    if (existingCount) {
      const dels = Object.entries(existing).flatMap(([c, docs]) => docs.map((d) => [c, d.id]));
      let i = 0;
      for (const [c, id] of dels) { await remove(c, id); prog(++i, dels.length, t("backup.deleting")); await sleep(30); }
    }
    const writes = Object.entries(b.collections).flatMap(([c, docs]) => docs.map((d) => [c, d]));
    let i = 0;
    for (const [c, d] of writes) {
      await setDoc(c, d.id, d.data);
      prog(++i, writes.length, t("backup.writing"));
      await sleep(40);
    }
    closeDialog();
    toast(t("backup.restored", { n: writes.length }));
  } catch (e) {
    closeDialog();
    toast(`${t("backup.partial")} ${errMsg(e)}`, "err");
  }
}
