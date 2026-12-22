import { esc, RX, todayLocal } from "../util.js";
import { t, fdate, num } from "../i18n.js";
import { list, get, save, remove } from "../store.js";
import { formDialog, openDialog, closeDialog, confirmDialog, toast, errMsg, V, collect, badge, emptyState } from "../ui.js";
import { EQUIP_STATUS, TRAILER_TYPES, currentAssignment, driverName, truckName, trailerName, byUnit } from "../domain.js";
import { notesPanel, bindNotes, linkedDocs, expiryBadge, searchBox } from "./common.js";
import { openAssignForm } from "./drivers.js";

const yearNow = new Date().getFullYear();
const fields = (kind) => [
  { id: "unitNumber", label: t("fleet.unit"), required: true, maxlength: 20, upper: true },
  { id: "status", label: t("fleet.status"), type: "select", options: EQUIP_STATUS.map((s) => [s, t(`equip.${s}`)]), value: "active" },
  ...(kind === "trailers" ? [
    { id: "trailerType", label: t("fleet.trailerType"), type: "select", options: TRAILER_TYPES.map((s) => [s, t(`trailerType.${s}`)]), value: "dry_van" },
    { id: "lengthFt", label: t("fleet.lengthFt"), type: "number", min: 10, max: 60, step: 1, inputmode: "numeric" },
  ] : []),
  { id: "vin", label: "VIN", upper: true, maxlength: 17, hint: t("fleet.vinHint") },
  { id: "make", label: t("fleet.make"), maxlength: 60 },
  { id: "model", label: t("fleet.model"), maxlength: 60 },
  { id: "year", label: t("fleet.year"), type: "number", min: 1980, max: yearNow + 1, step: 1, inputmode: "numeric" },
  { id: "plate", label: t("fleet.plate"), upper: true, maxlength: 12 },
  { id: "plateState", label: t("fleet.plateState"), upper: true, maxlength: 2, placeholder: "TX" },
  ...(kind === "trucks" ? [{ id: "odometer", label: t("fleet.odometer"), type: "number", min: 0, step: 1, inputmode: "numeric" }] : []),
  { id: "registrationExpiresOn", label: t("fleet.registration"), type: "date" },
  { id: "inspectionDueOn", label: t("fleet.inspection"), type: "date" },
  { id: "notes", label: t("drivers.notesField"), type: "textarea", full: true, maxlength: 2000 },
];

function validate(kind, v, id) {
  const dup = list(kind).some((x) => x.id !== id && x.unitNumber === v.unitNumber);
  const dupVin = v.vin && list(kind).some((x) => x.id !== id && x.vin === v.vin);
  return collect([
    ["unitNumber", V.req(v.unitNumber) || (dup ? t("errors.duplicate") : "")],
    ["vin", V.rx(v.vin, RX.vin, "errors.vin") || (dupVin ? t("errors.duplicate") : "")],
    ["year", V.num(v.year, { min: 1980, max: yearNow + 1 })],
    ["plateState", V.rx(v.plateState, RX.state, "errors.state")],
    ["odometer", V.num(v.odometer, { min: 0, max: 5_000_000 })],
    ["lengthFt", V.num(v.lengthFt, { min: 10, max: 60 })],
  ]);
}

export function openUnitForm(kind, x = null, app) {
  formDialog({
    title: x ? t(`fleet.edit_${kind}`) : t(`fleet.new_${kind}`),
    key: `${kind}:${x?.id || "new"}`,
    fields: fields(kind),
    values: x || { status: "active", trailerType: "dry_van" },
    wide: true,
    validate: (v) => validate(kind, v, x?.id),
    onSubmit: async (v) => {
      const out = { ...(x || {}), ...v };
      for (const k of ["year", "odometer", "lengthFt"]) out[k] = v[k] === "" || v[k] == null ? null : Number(v[k]);
      await save(kind, out);
      toast(t("common.saved"));
    },
  });
}

export function render(main, app, ui) {
  const tab = ui.fleetTab || "trucks";
  if (ui.create) { ui.create = false; setTimeout(() => openUnitForm(tab === "trailers" ? "trailers" : "trucks", null, app)); }
  const tabs = ["trucks", "trailers", "assignments"].map((k) => `<button role="tab" aria-selected="${k === tab}" data-tab="${k}">${esc(t(`fleet.tab_${k}`))} <small>${k === "assignments" ? list("assignments").filter((a) => !a.endedAt).length : list(k).length}</small></button>`).join("");
  let body;
  if (tab === "assignments") body = assignmentsHtml();
  else {
    const rows = list(tab).sort(byUnit);
    body = rows.length ? `<div class="toolbar">${searchBox("fleet-q", ui.fq, t("fleet.search"))}<button class="btn primary" data-new>${esc(t(`fleet.new_${tab}`))}</button></div>
    <div class="card"><div class="scroll"><table class="tbl stack" id="fleet-table"><thead><tr><th>${esc(t("fleet.unit"))}</th><th>${esc(t("fleet.status"))}</th><th>${esc(tab === "trucks" ? t("fleet.makeModel") : t("fleet.trailerType"))}</th><th>${esc(t("fleet.plate"))}</th><th>${esc(t("fleet.registration"))}</th><th>${esc(t("fleet.inspection"))}</th><th>${esc(t("loads.driver"))}</th></tr></thead><tbody>
    ${rows.map((x) => {
      const a = currentAssignment(tab === "trucks" ? { truckId: x.id } : { trailerId: x.id });
      return `<tr data-id="${esc(x.id)}" tabindex="0" data-search="${esc([x.unitNumber, x.vin, x.make, x.model, x.plate].join(" ").toLowerCase())}"><td><b>${esc(x.unitNumber)}</b>${x.demo ? ' <span class="badge">DEMO</span>' : ""}</td><td>${badge(t(`equip.${x.status || "active"}`), x.status === "active" ? "ok" : x.status === "out_of_service" ? "expired" : "")}</td>
      <td>${esc(tab === "trucks" ? [x.year, x.make, x.model].filter(Boolean).join(" ") || "—" : `${t(`trailerType.${x.trailerType || "dry_van"}`)}${x.lengthFt ? ` · ${x.lengthFt} ft` : ""}`)}</td>
      <td>${esc([x.plate, x.plateState].filter(Boolean).join(" · ") || "—")}</td><td>${expiryBadge(x.registrationExpiresOn) || "—"}</td><td>${expiryBadge(x.inspectionDueOn) || "—"}</td><td>${esc(a ? driverName(a.driverId) : "—")}</td></tr>`;
    }).join("")}</tbody></table></div></div>`
      : emptyState(t(`fleet.empty_${tab}`), t("fleet.emptyText"), `<button class="btn primary" data-new>${esc(t(`fleet.new_${tab}`))}</button>`);
  }
  main.innerHTML = `<div class="tabs" role="tablist">${tabs}</div>${body}`;
  main.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => { ui.fleetTab = b.dataset.tab; app.rerender(); }));
  main.querySelector("[data-new]")?.addEventListener("click", () => openUnitForm(tab, null, app));
  main.querySelector("[data-new-assign]")?.addEventListener("click", () => openAssignForm({}, app));
  main.querySelectorAll("[data-end]").forEach((b) => (b.onclick = async () => {
    const a = get("assignments", b.dataset.end);
    if (!a) return;
    if (!(await confirmDialog({ title: t("assign.endTitle"), text: t("assign.endText"), confirm: t("assign.end") }))) return;
    try { await save("assignments", { ...a, endedAt: todayLocal() }); } catch (e) { toast(errMsg(e), "err"); }
  }));
  const q = main.querySelector("#fleet-q");
  const filter = () => { const s = (ui.fq || "").toLowerCase(); main.querySelectorAll("#fleet-table tbody tr").forEach((tr) => { tr.hidden = s && !tr.dataset.search.includes(s); }); };
  if (q) { q.oninput = (e) => { ui.fq = e.target.value; filter(); }; filter(); }
  main.querySelectorAll("#fleet-table tbody tr").forEach((tr) => {
    tr.onclick = () => openUnitDetail(tab, tr.dataset.id, app);
    tr.onkeydown = (e) => { if (e.key === "Enter") openUnitDetail(tab, tr.dataset.id, app); };
  });
}

function assignmentsHtml() {
  const all = list("assignments").sort((a, b) => (b.startedOn || "").localeCompare(a.startedOn || ""));
  return `<div class="toolbar"><span class="muted">${esc(t("assign.help"))}</span><button class="btn primary" data-new-assign>${esc(t("assign.title"))}</button></div>
  <div class="card">${all.length ? `<div class="scroll"><table class="tbl stack"><thead><tr><th>${esc(t("loads.driver"))}</th><th>${esc(t("fleet.truck"))}</th><th>${esc(t("fleet.trailer"))}</th><th>${esc(t("assign.from"))}</th><th>${esc(t("assign.to"))}</th><th></th></tr></thead><tbody>
  ${all.map((a) => `<tr><td><b>${esc(driverName(a.driverId))}</b></td><td>${esc(a.truckId ? truckName(a.truckId) : "—")}</td><td>${esc(a.trailerId ? trailerName(a.trailerId) : "—")}</td><td>${esc(fdate(a.startedOn))}</td><td>${a.endedAt ? esc(fdate(a.endedAt)) : badge(t("assign.current"), "ok")}</td><td>${a.endedAt ? "" : `<button class="btn small" data-end="${esc(a.id)}">${esc(t("assign.end"))}</button>`}</td></tr>`).join("")}
  </tbody></table></div>` : `<p class="muted pad">${esc(t("assign.none"))}</p>`}</div>`;
}

function openUnitDetail(kind, id, app) {
  const draw = () => {
    const x = get(kind, id);
    if (!x) { closeDialog(); return; }
    const a = currentAssignment(kind === "trucks" ? { truckId: id } : { trailerId: id });
    const linkType = kind === "trucks" ? "truck" : "trailer";
    const body = openDialog({
      title: `${t(`fleet.${linkType}`)} ${x.unitNumber}`, wide: true, key: `${kind}-detail:${id}`,
      body: `<dl class="kv">
        <dt>${esc(t("fleet.status"))}</dt><dd>${esc(t(`equip.${x.status || "active"}`))}</dd>
        ${kind === "trailers" ? `<dt>${esc(t("fleet.trailerType"))}</dt><dd>${esc(t(`trailerType.${x.trailerType || "dry_van"}`))}${x.lengthFt ? ` · ${esc(x.lengthFt)} ft` : ""}</dd>` : ""}
        <dt>VIN</dt><dd>${esc(x.vin || "—")}</dd>
        <dt>${esc(t("fleet.makeModel"))}</dt><dd>${esc([x.year, x.make, x.model].filter(Boolean).join(" ") || "—")}</dd>
        <dt>${esc(t("fleet.plate"))}</dt><dd>${esc([x.plate, x.plateState].filter(Boolean).join(" · ") || "—")}</dd>
        ${kind === "trucks" ? `<dt>${esc(t("fleet.odometer"))}</dt><dd>${x.odometer != null ? esc(num(x.odometer)) + " mi" : "—"}</dd>` : ""}
        <dt>${esc(t("fleet.registration"))}</dt><dd>${expiryBadge(x.registrationExpiresOn) || "—"}</dd>
        <dt>${esc(t("fleet.inspection"))}</dt><dd>${expiryBadge(x.inspectionDueOn) || "—"}</dd>
        <dt>${esc(t("loads.driver"))}</dt><dd>${esc(a ? driverName(a.driverId) : "—")}</dd>
      </dl>${x.notes ? `<p class="pre muted">${esc(x.notes)}</p>` : ""}
      <div class="row wrap"><button class="btn" data-edit>${esc(t("common.edit"))}</button><button class="btn" data-assign>${esc(t("assign.title"))}</button><button class="btn ghost danger" data-del>${esc(t("common.delete"))}</button></div>
      <h3>${esc(t("docs.title"))}</h3>${linkedDocs(linkType, id)}${notesPanel(linkType, id)}`,
    });
    body.querySelector("[data-edit]").onclick = () => openUnitForm(kind, x, app);
    body.querySelector("[data-assign]").onclick = () => openAssignForm(kind === "trucks" ? { truckId: id, driverId: a?.driverId || "" } : { trailerId: id, driverId: a?.driverId || "" }, app);
    body.querySelector("[data-del]").onclick = async () => {
      const used = list("assignments").some((y) => y[kind === "trucks" ? "truckId" : "trailerId"] === id) || list("loads").some((l) => l[kind === "trucks" ? "truckId" : "trailerId"] === id);
      if (used) { toast(t("fleet.cannotDelete"), "err"); return; }
      if (await confirmDialog({ title: t("fleet.deleteTitle"), text: t("fleet.deleteText", { unit: x.unitNumber }), confirm: t("common.delete"), danger: true })) {
        try { await remove(kind, id); toast(t("common.deleted")); } catch (e) { toast(errMsg(e), "err"); }
      } else draw();
    };
    bindNotes(body, draw);
  };
  draw();
}
