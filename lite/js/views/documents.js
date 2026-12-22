// Documents: files go to the artifact's `assets` store; db keeps metadata + the asset id only.
import { esc } from "../util.js";
import { t, fdate, fdt, num } from "../i18n.js";
import { list, get, save, remove, settings } from "../store.js";
import { formDialog, openDialog, closeDialog, confirmDialog, toast, errMsg, V, collect, badge, emptyState } from "../ui.js";
import { DOC_TYPES, DOC_MIME, linkedLabel, byName, byUnit } from "../domain.js";
import { expiryBadge, searchBox } from "./common.js";

const MAX_BYTES = 32 * 1024 * 1024;

function linkOptions() {
  return [
    ["", t("docs.noLink")],
    ...list("drivers").sort(byName).map((d) => [`driver:${d.id}`, `${t("docs.lDriver")} · ${d.fullName}`]),
    ...list("trucks").sort(byUnit).map((x) => [`truck:${x.id}`, `${t("fleet.truck")} · ${x.unitNumber}`]),
    ...list("trailers").sort(byUnit).map((x) => [`trailer:${x.id}`, `${t("fleet.trailer")} · ${x.unitNumber}`]),
    ...list("loads").sort((a, b) => (b.pickupAt || 0) - (a.pickupAt || 0)).map((l) => [`load:${l.id}`, `${t("loads.load")} · ${l.loadNumber}`]),
  ];
}

const metaFields = (withFile) => [
  ...(withFile ? [{ id: "file", label: t("docs.file"), type: "file", required: true, full: true, hint: t("docs.fileHint") }] : []),
  { id: "type", label: t("docs.type_"), type: "select", required: true, options: DOC_TYPES.map((x) => [x, t(`docs.type.${x}`)]) },
  { id: "title", label: t("docs.titleField"), maxlength: 160 },
  { id: "link", label: t("docs.linkedTo"), type: "select", options: linkOptions(), full: true },
  { id: "expiresOn", label: t("docs.expires"), type: "date" },
  { id: "notes", label: t("drivers.notesField"), type: "textarea", full: true, maxlength: 1000 },
];

export function openUpload(app, preset = {}) {
  const assets = app.caps.assets;
  if (!assets) { toast(t("docs.noAssets"), "err"); return; }
  let form;
  const file = () => form?.querySelector("#f-file")?.files?.[0];
  form = formDialog({
    title: t("docs.upload"),
    key: "doc-upload",
    fields: metaFields(true).map((f) => (f.id === "file" ? { ...f, type: "file" } : f)),
    values: { type: "bol", ...preset },
    submit: t("docs.uploadBtn"),
    validate: (v) => {
      const f = file();
      return collect([
        ["file", !f ? t("errors.required") : !DOC_MIME[f.type] ? t("docs.errType") : f.size > MAX_BYTES ? t("docs.errSize") : f.size === 0 ? t("docs.errEmpty") : ""],
        ["title", V.max(v.title, 160)],
      ]);
    },
    onSubmit: async (v) => {
      const f = file();
      let up;
      try { up = await assets.upload(f, { type: f.type }); } catch (e) {
        throw Object.assign(e instanceof Error ? e : new Error(String(e?.message)), { userMessage: e?.code === "unsupported_type" ? e.message : e?.code === "too_large" ? t("docs.errSize") : e?.code === "quota_or_state" ? t("docs.errQuota") : t("docs.errUpload") });
      }
      const [linkedType, linkedId] = v.link ? v.link.split(":") : [null, null];
      await save("documents", { type: v.type, title: v.title || f.name, fileName: f.name.slice(0, 200), assetId: up.id, contentType: up.contentType, sizeBytes: up.sizeBytes, linkedType, linkedId, expiresOn: v.expiresOn || null, notes: v.notes || "" });
      toast(t("docs.uploaded"));
    },
  });
  // the generic form builder renders type="file" as a plain input; restrict the picker
  form.querySelector("#f-file")?.setAttribute("accept", ".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp");
}

function openEdit(doc) {
  formDialog({
    title: t("docs.edit"),
    key: `doc:${doc.id}`,
    fields: metaFields(false),
    values: { ...doc, link: doc.linkedType && doc.linkedId ? `${doc.linkedType}:${doc.linkedId}` : "" },
    onSubmit: async (v) => {
      const [linkedType, linkedId] = v.link ? v.link.split(":") : [null, null];
      await save("documents", { ...doc, type: v.type, title: v.title, linkedType, linkedId, expiresOn: v.expiresOn || null, notes: v.notes || "" });
      toast(t("common.saved"));
    },
  });
}

export function render(main, app, ui) {
  const docs = list("documents").sort((a, b) => b.createdAt - a.createdAt);
  const canUpload = !!app.caps.assets;
  if (ui.create) { ui.create = false; setTimeout(() => openUpload(app)); }
  if (!docs.length) {
    main.innerHTML = emptyState(t("docs.emptyTitle"), canUpload ? t("docs.emptyText") : t("docs.noAssets"), canUpload ? `<button class="btn primary" data-up>${esc(t("docs.upload"))}</button>` : "");
    main.querySelector("[data-up]")?.addEventListener("click", () => openUpload(app));
    return;
  }
  const ft = ui.docType || "";
  main.innerHTML = `<div class="toolbar"><label class="fld inline"><span>${esc(t("docs.type_"))}</span><select id="doc-type"><option value="">${esc(t("docs.allTypes"))}</option>${DOC_TYPES.map((x) => `<option value="${x}"${x === ft ? " selected" : ""}>${esc(t(`docs.type.${x}`))}</option>`).join("")}</select></label>${searchBox("doc-q", ui.dq, t("docs.search"))}${canUpload ? `<button class="btn primary" data-up>${esc(t("docs.upload"))}</button>` : ""}</div>
  ${canUpload ? "" : `<p class="warnline">${esc(t("docs.noAssets"))}</p>`}
  <div class="doc-grid" id="doc-grid">${docs.filter((d) => !ft || d.type === ft).map((d) => `<button class="doc-card" data-id="${esc(d.id)}" data-search="${esc([d.title, d.fileName, linkedLabel(d.linkedType, d.linkedId), t(`docs.type.${d.type}`)].join(" ").toLowerCase())}">
    <span class="doc-thumb ${d.contentType === "application/pdf" ? "pdf" : d.assetId ? "img" : "none"}">${d.assetId && d.contentType?.startsWith("image/") ? `<img alt="" loading="lazy" src="/_blob/${esc(encodeURIComponent(d.assetId))}">` : `<b>${esc(d.contentType === "application/pdf" ? "PDF" : d.assetId ? "FILE" : "—")}</b>`}</span>
    <span class="doc-meta"><b>${esc(d.title || d.fileName || "—")}</b><small>${esc(t(`docs.type.${d.type}`))} · ${esc(linkedLabel(d.linkedType, d.linkedId))}</small>${d.expiresOn ? expiryBadge(d.expiresOn) : ""}${d.demo ? '<span class="badge">DEMO</span>' : ""}</span>
  </button>`).join("")}</div>`;
  main.querySelector("[data-up]")?.addEventListener("click", () => openUpload(app));
  main.querySelector("#doc-type").onchange = (e) => { ui.docType = e.target.value; app.rerender(); };
  const filter = () => { const s = (ui.dq || "").toLowerCase(); main.querySelectorAll("#doc-grid .doc-card").forEach((c) => { c.hidden = s && !c.dataset.search.includes(s); }); };
  main.querySelector("#doc-q").oninput = (e) => { ui.dq = e.target.value; filter(); };
  filter();
  main.querySelectorAll(".doc-card").forEach((c) => (c.onclick = () => openPreview(c.dataset.id, app)));
}

function openPreview(id, app) {
  const d = get("documents", id);
  if (!d) return;
  const url = d.assetId ? `/_blob/${encodeURIComponent(d.assetId)}` : null;
  const isImg = d.contentType?.startsWith("image/");
  const body = openDialog({
    title: d.title || d.fileName || t("docs.title"), wide: true, key: `doc-preview:${id}`,
    body: `<div class="preview">${!url ? `<p class="muted">${esc(t("docs.noFile"))}</p>` : isImg ? `<img src="${esc(url)}" alt="${esc(d.title || "")}">` : `<div class="pdf-box"><b>PDF</b><p class="muted small">${esc(t("docs.pdfHint"))}</p><a class="btn primary" href="${esc(url)}" target="_blank" rel="noopener">${esc(t("docs.openPdf"))}</a><button class="btn" data-embed>${esc(t("docs.tryInline"))}</button></div><div id="pdf-slot"></div>`}</div>
    <dl class="kv"><dt>${esc(t("docs.type_"))}</dt><dd>${esc(t(`docs.type.${d.type}`))}</dd><dt>${esc(t("docs.linkedTo"))}</dt><dd>${esc(linkedLabel(d.linkedType, d.linkedId))}</dd>
    <dt>${esc(t("docs.expires"))}</dt><dd>${d.expiresOn ? expiryBadge(d.expiresOn) : "—"}</dd><dt>${esc(t("docs.file"))}</dt><dd>${esc(d.fileName || "—")}${d.sizeBytes ? ` · ${esc(num(d.sizeBytes / 1024, 0))} KB` : ""}</dd>
    <dt>${esc(t("docs.uploadedAt"))}</dt><dd>${esc(fdt(d.createdAt, settings().timezone))}</dd></dl>${d.notes ? `<p class="pre muted">${esc(d.notes)}</p>` : ""}
    <div class="row wrap"><button class="btn" data-edit>${esc(t("common.edit"))}</button><button class="btn ghost danger" data-del>${esc(t("common.delete"))}</button></div>`,
  });
  body.querySelector("[data-embed]")?.addEventListener("click", () => {
    const slot = body.querySelector("#pdf-slot");
    slot.innerHTML = `<iframe class="pdf-frame" src="${esc(url)}" title="${esc(d.title || "PDF")}"></iframe>`;
  });
  body.querySelector("[data-edit]").onclick = () => openEdit(d);
  body.querySelector("[data-del]").onclick = async () => {
    if (!(await confirmDialog({ title: t("docs.deleteTitle"), text: t("docs.deleteText", { name: d.title || d.fileName || "" }), confirm: t("common.delete"), danger: true }))) return;
    try {
      await remove("documents", id);
      if (d.assetId && app.caps.assets && !list("documents").some((x) => x.assetId === d.assetId)) await app.caps.assets.delete(d.assetId).catch(() => {});
      toast(t("common.deleted"));
    } catch (e) { toast(errMsg(e), "err"); }
  };
}
