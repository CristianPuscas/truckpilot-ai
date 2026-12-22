// Shared pieces of entity screens: notes panel, linked documents, search box.
import { esc } from "../util.js";
import { t, fdt, fdate } from "../i18n.js";
import { list, save, remove, settings } from "../store.js";
import { toast, errMsg, confirmDialog, badge } from "../ui.js";
import { expiryState } from "../domain.js";

export function notesPanel(linkedType, linkedId) {
  const notes = list("notes").filter((n) => n.linkedType === linkedType && n.linkedId === linkedId).sort((a, b) => b.createdAt - a.createdAt);
  return `<section class="notes" data-notes="${esc(linkedType)}:${esc(linkedId)}">
    <h3>${esc(t("notes.title"))}</h3>
    <form class="note-add"><label class="sr" for="note-text">${esc(t("notes.add"))}</label><textarea id="note-text" rows="2" maxlength="2000" placeholder="${esc(t("notes.placeholder"))}"></textarea><button class="btn small" type="submit">${esc(t("notes.add"))}</button></form>
    <ul class="nlist">${notes.map((n) => `<li><p class="pre">${esc(n.text)}</p><small class="muted">${esc(fdt(n.createdAt, settings().timezone))}</small><button class="link danger" data-del-note="${esc(n.id)}">${esc(t("common.delete"))}</button></li>`).join("") || `<li class="muted">${esc(t("notes.none"))}</li>`}</ul>
  </section>`;
}

export function bindNotes(root, refresh) {
  const sec = root.querySelector("[data-notes]");
  if (!sec) return;
  const [linkedType, linkedId] = sec.dataset.notes.split(":");
  sec.querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    const ta = sec.querySelector("textarea");
    const text = ta.value.trim();
    if (!text) return;
    try {
      await save("notes", { linkedType, linkedId, text: text.slice(0, 2000) });
      ta.value = "";
      refresh?.();
    } catch (err) { toast(errMsg(err), "err"); }
  };
  sec.querySelectorAll("[data-del-note]").forEach((b) => (b.onclick = async () => {
    if (!(await confirmDialog({ title: t("notes.deleteTitle"), text: t("notes.deleteText"), confirm: t("common.delete"), danger: true }))) { refresh?.(); return; }
    try { await remove("notes", b.dataset.delNote); refresh?.(); } catch (err) { toast(errMsg(err), "err"); }
  }));
}

export function linkedDocs(linkedType, linkedId) {
  const docs = list("documents").filter((d) => d.linkedType === linkedType && d.linkedId === linkedId);
  if (!docs.length) return `<p class="muted small">${esc(t("docs.noneLinked"))}</p>`;
  return `<ul class="dlist">${docs.map((d) => `<li><span>${esc(t(`docs.type.${d.type}`))}: ${esc(d.title || d.fileName || "")}</span>${d.expiresOn ? expiryBadge(d.expiresOn) : ""}</li>`).join("")}</ul>`;
}

export function expiryBadge(ymd) {
  const st = expiryState(ymd);
  if (!st) return "";
  return `${badge(`${t(`expiry.${st}`)} · ${fdate(ymd)}`, st)}`;
}

export function searchBox(id, value, placeholder) {
  return `<label class="search"><span class="sr">${esc(placeholder)}</span><input id="${id}" type="search" value="${esc(value || "")}" placeholder="${esc(placeholder)}" autocomplete="off"></label>`;
}
export const match = (q, ...fields) => !q || fields.some((f) => String(f ?? "").toLowerCase().includes(q.toLowerCase()));
