// UI primitives: dialogs built into the page (alert/confirm/prompt are blocked in artifacts),
// toasts, and a small form builder with validation.
import { esc } from "./util.js";
import { t } from "./i18n.js";

const $ = (s, r = document) => r.querySelector(s);

// ---------- toasts ----------
export function toast(msg, kind = "ok") {
  const box = $("#toasts");
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.setAttribute("role", kind === "err" ? "alert" : "status");
  el.textContent = msg;
  box.append(el);
  setTimeout(() => el.remove(), kind === "err" ? 7000 : 3500);
}
export function errMsg(e) {
  const code = e?.code;
  if (code === "quota_exceeded") return t("errors.quota");
  if (code === "resource_exhausted" || code === "rate_limited") return t("errors.rate");
  if (code === "invalid_argument") return t("errors.denied");
  if (code === "unavailable" || code === "revoked") return t("errors.offline");
  return t("errors.generic");
}

// ---------- dialog ----------
let current = null; // {key, onClose}
export const draft = { key: null, values: null };

export function openDialog({ title, body, wide = false, onClose, key = null }) {
  closeDialog();
  const dlg = $("#dlg");
  dlg.className = wide ? "wide" : "";
  dlg.innerHTML = `<div class="dlg-head"><h2 id="dlg-title">${esc(title)}</h2><button type="button" class="icon-btn" data-close aria-label="${esc(t("common.close"))}">✕</button></div><div class="dlg-body"></div>`;
  const b = dlg.querySelector(".dlg-body");
  if (typeof body === "string") b.innerHTML = body; else if (body) b.append(body);
  dlg.querySelector("[data-close]").onclick = () => closeDialog();
  dlg.onclose = () => { if (current) { const c = current; current = null; draft.key = null; c.onClose?.(); } };
  current = { key, onClose };
  if (!dlg.open) dlg.showModal();
  return b;
}
export function closeDialog() {
  const dlg = $("#dlg");
  if (dlg.open) dlg.close();
}

/** Confirm dialog: resolves true/false. `danger` styles the confirm button red. */
export function confirmDialog({ title, text, confirm, danger = false, requireText = null, extra = "" }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const body = openDialog({
      title,
      onClose: () => finish(false),
      body: `<p class="muted pre">${esc(text)}</p>${extra}${requireText ? `<label class="fld"><span>${esc(t("common.typeToConfirm", { word: requireText }))}</span><input id="cf-word" autocomplete="off"></label>` : ""}
      <div class="actions"><button type="button" class="btn ghost" data-no>${esc(t("common.cancel"))}</button><button type="button" class="btn ${danger ? "danger" : "primary"}" data-yes>${esc(confirm || t("common.confirm"))}</button></div>`,
    });
    const yes = body.querySelector("[data-yes]");
    if (requireText) {
      yes.disabled = true;
      body.querySelector("#cf-word").oninput = (e) => { yes.disabled = e.target.value.trim() !== requireText; };
    }
    body.querySelector("[data-no]").onclick = () => { finish(false); closeDialog(); };
    yes.onclick = () => { finish(true); closeDialog(); };
  });
}

// ---------- forms ----------
/**
 * fields: [{id, label, type, options:[[value,label]], required, hint, step, min, max, full, placeholder, upper}]
 */
export function fieldsHtml(fields, values = {}) {
  return fields.map((f) => {
    if (f.type === "section") return `<h3 class="fsec">${esc(f.label)}</h3>`;
    if (f.type === "html") return f.html;
    const id = `f-${f.id}`;
    const v = values[f.id] ?? f.value ?? "";
    const req = f.required ? " required" : "";
    const hint = f.hint ? `<small class="hint">${esc(f.hint)}</small>` : "";
    const err = `<small class="err" id="${id}-err" role="alert"></small>`;
    const cls = `fld${f.full ? " full" : ""}`;
    if (f.type === "checkbox") {
      return `<label class="${cls} chk"><input type="checkbox" id="${id}" name="${f.id}"${v ? " checked" : ""}><span>${esc(f.label)}</span>${hint}</label>`;
    }
    let input;
    if (f.type === "select") {
      input = `<select id="${id}" name="${f.id}"${req}>${(f.options || []).map(([ov, ol]) => `<option value="${esc(ov)}"${String(ov) === String(v) ? " selected" : ""}>${esc(ol)}</option>`).join("")}</select>`;
    } else if (f.type === "textarea") {
      input = `<textarea id="${id}" name="${f.id}" rows="${f.rows || 3}"${req}${f.maxlength ? ` maxlength="${f.maxlength}"` : ""}>${esc(v)}</textarea>`;
    } else {
      const type = f.type === "datetime" ? "datetime-local" : f.type || "text";
      const attrs = [
        f.step != null ? `step="${f.step}"` : "", f.min != null ? `min="${esc(f.min)}"` : "", f.max != null ? `max="${esc(f.max)}"` : "",
        f.placeholder ? `placeholder="${esc(f.placeholder)}"` : "", f.maxlength ? `maxlength="${f.maxlength}"` : "",
        f.upper ? `data-upper autocapitalize="characters"` : "", f.inputmode ? `inputmode="${f.inputmode}"` : "",
        f.autocomplete ? `autocomplete="${f.autocomplete}"` : `autocomplete="off"`,
      ].join(" ");
      input = `<input id="${id}" name="${f.id}" type="${type}" value="${esc(v)}" ${attrs}${req}>`;
    }
    return `<label class="${cls}"><span>${esc(f.label)}${f.required ? ' <b class="req" aria-hidden="true">*</b>' : ""}</span>${input}${hint}${err}</label>`;
  }).join("");
}

export function readForm(root, fields) {
  const out = {};
  for (const f of fields) {
    if (!f.id || f.type === "section" || f.type === "html") continue;
    const el = root.querySelector(`#f-${CSS.escape(f.id)}`);
    if (!el) continue;
    if (f.type === "checkbox") out[f.id] = el.checked;
    else {
      let v = el.value.trim();
      if (f.upper) v = v.toUpperCase();
      out[f.id] = v;
    }
  }
  return out;
}

export function showErrors(root, errors) {
  root.querySelectorAll(".err").forEach((e) => { e.textContent = ""; });
  root.querySelectorAll("[aria-invalid]").forEach((e) => e.removeAttribute("aria-invalid"));
  let first = null;
  for (const [k, msg] of Object.entries(errors)) {
    const el = root.querySelector(`#f-${CSS.escape(k)}`);
    const er = root.querySelector(`#f-${CSS.escape(k)}-err`);
    if (er) er.textContent = msg;
    if (el) { el.setAttribute("aria-invalid", "true"); first ??= el; }
  }
  first?.focus();
  return !first && !Object.keys(errors).length;
}

/**
 * Open a form dialog. validate(values) → {field: message}; onSubmit(values) may throw.
 * The draft (values typed so far) is kept for hot reloads under `key`.
 */
export function formDialog({ title, fields, values = {}, validate, onSubmit, submit, key, intro = "", wide = false, danger = false }) {
  const restored = draft.key === key && draft.values ? { ...values, ...draft.values } : values;
  const body = openDialog({
    title, key, wide,
    body: `<form novalidate class="form">${intro}<div class="grid">${fieldsHtml(fields, restored)}</div>
    <div class="actions"><button type="button" class="btn ghost" data-cancel>${esc(t("common.cancel"))}</button><button type="submit" class="btn ${danger ? "danger" : "primary"}">${esc(submit || t("common.save"))}</button></div></form>`,
  });
  const form = body.querySelector("form");
  draft.key = key;
  draft.values = null;
  form.addEventListener("input", (e) => {
    if (e.target.matches("[data-upper]")) {
      const s = e.target.selectionStart; e.target.value = e.target.value.toUpperCase(); e.target.setSelectionRange?.(s, s);
    }
    draft.values = readForm(form, fields);
  });
  form.querySelector("[data-cancel]").onclick = () => closeDialog();
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const v = readForm(form, fields);
    const errors = validate ? validate(v) || {} : {};
    showErrors(form, errors);
    if (Object.keys(errors).length) return;
    const btn = form.querySelector("[type=submit]");
    btn.disabled = true;
    btn.classList.add("busy");
    try {
      await onSubmit(v);
      draft.key = null;
      closeDialog();
    } catch (err) {
      console.error(err);
      toast(err?.userMessage || errMsg(err), "err");
    } finally {
      btn.disabled = false;
      btn.classList.remove("busy");
    }
  });
  setTimeout(() => form.querySelector("input,select,textarea")?.focus(), 30);
  return form;
}

/** Common validators: return message or "" */
export const V = {
  req: (v) => (v === "" || v == null ? t("errors.required") : ""),
  max: (v, n) => (v && v.length > n ? t("errors.maxLength", { max: n }) : ""),
  rx: (v, rx, key) => (v && !rx.test(v) ? t(key) : ""),
  num: (v, { min = -Infinity, max = Infinity } = {}) => {
    if (v === "" || v == null) return "";
    const n = Number(v);
    if (!Number.isFinite(n)) return t("errors.number");
    if (n < min) return t("errors.min", { min });
    if (n > max) return t("errors.maxNum", { max });
    return "";
  },
};
/** Build an errors object from [field, message] pairs, keeping the first message per field. */
export function collect(pairs) {
  const out = {};
  for (const [k, m] of pairs) if (m && !out[k]) out[k] = m;
  return out;
}

export function badge(text, kind = "") {
  return `<span class="badge ${kind}">${esc(text)}</span>`;
}
export function emptyState(title, text, actions = "") {
  return `<div class="empty"><svg viewBox="0 0 120 64" aria-hidden="true" class="empty-art"><rect x="6" y="18" width="62" height="30" rx="4" class="ea1"/><path d="M68 26h22l14 12v10H68z" class="ea2"/><rect x="74" y="29" width="14" height="8" rx="1.5" class="ea3"/><circle cx="24" cy="50" r="7" class="ea4"/><circle cx="88" cy="50" r="7" class="ea4"/><circle cx="24" cy="50" r="2.6" class="ea3"/><circle cx="88" cy="50" r="2.6" class="ea3"/></svg><h3>${esc(title)}</h3><p class="muted">${esc(text)}</p>${actions ? `<div class="row">${actions}</div>` : ""}</div>`;
}
