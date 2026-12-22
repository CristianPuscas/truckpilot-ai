import { esc, RX, US_ZONES, isValidTz, todayLocal } from "../util.js";
import { t, fdate, dur } from "../i18n.js";
import { list, get, save, remove, settings, dutyRecords, state } from "../store.js";
import { formDialog, openDialog, closeDialog, confirmDialog, toast, errMsg, V, collect, badge, emptyState } from "../ui.js";
import { EMPLOY_STATUS, currentAssignment, truckName, trailerName, byName, byUnit } from "../domain.js";
import { hosFor, statusCode } from "../hos.js";
import { notesPanel, bindNotes, linkedDocs, expiryBadge, searchBox } from "./common.js";

const fields = () => [
  { type: "section", label: t("drivers.secPerson") },
  { id: "fullName", label: t("drivers.fullName"), required: true, maxlength: 120, autocomplete: "name" },
  { id: "driverCode", label: t("drivers.code"), required: true, upper: true, maxlength: 20, hint: t("drivers.codeHint") },
  { id: "phone", label: t("drivers.phone"), type: "tel", maxlength: 20, inputmode: "tel" },
  { id: "email", label: t("drivers.email"), type: "email", maxlength: 160 },
  { id: "status", label: t("drivers.status"), type: "select", options: EMPLOY_STATUS.map((s) => [s, t(`employ.${s}`)]), value: "active" },
  { id: "hireDate", label: t("drivers.hireDate"), type: "date" },
  { type: "section", label: t("drivers.secCdl") },
  { id: "cdlNumber", label: t("drivers.cdlNumber"), required: true, upper: true, maxlength: 25 },
  { id: "cdlState", label: t("drivers.cdlState"), required: true, upper: true, maxlength: 2, placeholder: "TX" },
  { id: "cdlClass", label: t("drivers.cdlClass"), type: "select", options: [["A", "A"], ["B", "B"], ["C", "C"]], value: "A" },
  { id: "cdlExpiresOn", label: t("drivers.cdlExpires"), type: "date", required: true },
  { id: "medicalExpiresOn", label: t("drivers.medicalExpires"), type: "date" },
  { id: "timezone", label: t("drivers.timezone"), type: "select", options: zoneOptions(), hint: t("drivers.timezoneHint") },
  { id: "notes", label: t("drivers.notesField"), type: "textarea", full: true, maxlength: 2000 },
];
export const zoneOptions = (extra) => {
  const z = [...US_ZONES];
  if (extra && !z.includes(extra)) z.push(extra);
  return z.map((x) => [x, x.replace("_", " ")]);
};

function validate(v, id) {
  const dupCode = list("drivers").some((d) => d.id !== id && d.driverCode === v.driverCode);
  const dupCdl = list("drivers").some((d) => d.id !== id && d.cdlState === v.cdlState && d.cdlNumber === v.cdlNumber);
  return collect([
    ["fullName", V.req(v.fullName) || V.max(v.fullName, 120)],
    ["driverCode", V.req(v.driverCode) || V.rx(v.driverCode, RX.code, "errors.code") || (dupCode ? t("errors.duplicate") : "")],
    ["phone", V.rx(v.phone, RX.phone, "errors.phone")],
    ["email", V.rx(v.email, RX.email, "errors.email")],
    ["cdlNumber", V.req(v.cdlNumber) || (v.cdlNumber.length < 4 || v.cdlNumber.length > 25 ? t("errors.cdlLen") : "") || (dupCdl ? t("errors.duplicate") : "")],
    ["cdlState", V.req(v.cdlState) || V.rx(v.cdlState, RX.state, "errors.state")],
    ["cdlExpiresOn", V.req(v.cdlExpiresOn)],
    ["timezone", isValidTz(v.timezone) ? "" : t("errors.timezone")],
  ]);
}

export function openDriverForm(d = null, app) {
  formDialog({
    title: d ? t("drivers.edit") : t("drivers.new"),
    key: `driver:${d?.id || "new"}`,
    fields: fields().map((f) => (f.id === "timezone" ? { ...f, options: zoneOptions(d?.timezone) } : f)),
    values: d || { status: "active", cdlClass: "A", timezone: settings().timezone },
    wide: true,
    validate: (v) => validate(v, d?.id),
    onSubmit: async (v) => {
      const id = await save("drivers", { ...(d || {}), ...v });
      toast(t("common.saved"));
      if (!d) app?.nav("drivers", { openDriver: id });
    },
  });
}

export function render(main, app, ui) {
  const drivers = list("drivers").sort(byName);
  if (ui.create) { ui.create = false; setTimeout(() => openDriverForm(null, app)); }
  if (!drivers.length) {
    main.innerHTML = emptyState(t("drivers.emptyTitle"), t("drivers.emptyText"), `<button class="btn primary" data-new>${esc(t("drivers.new"))}</button>`);
    main.querySelector("[data-new]").onclick = () => openDriverForm(null, app);
    return;
  }
  const now = Date.now();
  main.innerHTML = `<div class="toolbar">${searchBox("drv-q", ui.q, t("drivers.search"))}<button class="btn primary" data-new>${esc(t("drivers.new"))}</button></div>
  <div class="card"><div class="scroll"><table class="tbl stack" id="drv-table"><thead><tr><th>${esc(t("drivers.fullName"))}</th><th>${esc(t("drivers.code"))}</th><th>${esc(t("drivers.status"))}</th><th>${esc(t("drivers.duty"))}</th><th>${esc(t("drivers.cdlExpires"))}</th><th>${esc(t("drivers.medicalExpires"))}</th><th>${esc(t("drivers.equipment"))}</th></tr></thead><tbody>
  ${drivers.map((d) => {
    const r = hosFor(d.id, now, state.version);
    const a = currentAssignment({ driverId: d.id });
    return `<tr data-id="${esc(d.id)}" data-search="${esc([d.fullName, d.driverCode, d.phone, d.cdlNumber].join(" ").toLowerCase())}" tabindex="0">
      <td><b>${esc(d.fullName)}</b>${d.demo ? ' <span class="badge">DEMO</span>' : ""}</td><td>${esc(d.driverCode)}</td><td>${badge(t(`employ.${d.status || "active"}`), d.status === "active" ? "ok" : "")}</td>
      <td><span class="duty ${esc(r.currentStatus || "none")}">${esc(statusCode(r.currentStatus))}</span> ${r.canDrive ? esc(dur(r.clocks.availableBeforeBreakMin)) : badge(t(`alert.${r.alertLevel}`), r.alertLevel)}</td>
      <td>${expiryBadge(d.cdlExpiresOn) || "—"}</td><td>${d.medicalExpiresOn ? expiryBadge(d.medicalExpiresOn) : "—"}</td>
      <td>${esc(a ? [a.truckId && truckName(a.truckId), a.trailerId && trailerName(a.trailerId)].filter(Boolean).join(" + ") : "—")}</td></tr>`;
  }).join("")}
  </tbody></table></div></div>`;
  main.querySelector("[data-new]").onclick = () => openDriverForm(null, app);
  const filter = () => {
    const q = (ui.q || "").toLowerCase();
    main.querySelectorAll("#drv-table tbody tr").forEach((tr) => { tr.hidden = q && !tr.dataset.search.includes(q); });
  };
  main.querySelector("#drv-q").oninput = (e) => { ui.q = e.target.value; filter(); };
  filter();
  main.querySelectorAll("#drv-table tbody tr").forEach((tr) => {
    tr.onclick = () => openDriverDetail(tr.dataset.id, app);
    tr.onkeydown = (e) => { if (e.key === "Enter") openDriverDetail(tr.dataset.id, app); };
  });
  if (ui.openDriver && get("drivers", ui.openDriver)) { const id = ui.openDriver; ui.openDriver = null; setTimeout(() => openDriverDetail(id, app)); }
}

export function openDriverDetail(id, app) {
  const draw = () => {
    const d = get("drivers", id);
    if (!d) { closeDialog(); return; }
    const a = currentAssignment({ driverId: id });
    const body = openDialog({
      title: d.fullName, wide: true, key: `driver-detail:${id}`,
      body: `<div class="detail">
        <dl class="kv">
          <dt>${esc(t("drivers.code"))}</dt><dd>${esc(d.driverCode)}</dd>
          <dt>${esc(t("drivers.status"))}</dt><dd>${esc(t(`employ.${d.status || "active"}`))}</dd>
          <dt>${esc(t("drivers.phone"))}</dt><dd>${esc(d.phone || "—")}</dd>
          <dt>${esc(t("drivers.email"))}</dt><dd>${esc(d.email || "—")}</dd>
          <dt>CDL</dt><dd>${esc(`${d.cdlNumber} · ${d.cdlState} · ${t("drivers.class")} ${d.cdlClass || "—"}`)}</dd>
          <dt>${esc(t("drivers.cdlExpires"))}</dt><dd>${expiryBadge(d.cdlExpiresOn)}</dd>
          <dt>${esc(t("drivers.medicalExpires"))}</dt><dd>${d.medicalExpiresOn ? expiryBadge(d.medicalExpiresOn) : "—"}</dd>
          <dt>${esc(t("drivers.hireDate"))}</dt><dd>${esc(fdate(d.hireDate))}</dd>
          <dt>${esc(t("drivers.timezone"))}</dt><dd>${esc(d.timezone || settings().timezone)}</dd>
          <dt>${esc(t("drivers.equipment"))}</dt><dd>${esc(a ? [a.truckId && `${t("fleet.truck")} ${truckName(a.truckId)}`, a.trailerId && `${t("fleet.trailer")} ${trailerName(a.trailerId)}`].filter(Boolean).join(" + ") || "—" : "—")}</dd>
        </dl>
        ${d.notes ? `<p class="pre muted">${esc(d.notes)}</p>` : ""}
        <div class="row wrap">
          <button class="btn primary" data-hos>${esc(t("drivers.openHos"))}</button>
          <button class="btn" data-edit>${esc(t("common.edit"))}</button>
          <button class="btn" data-assign>${esc(t("assign.change"))}</button>
          <button class="btn ghost danger" data-del>${esc(t("common.delete"))}</button>
        </div>
        <h3>${esc(t("docs.title"))}</h3>${linkedDocs("driver", id)}
        ${notesPanel("driver", id)}
      </div>`,
    });
    body.querySelector("[data-hos]").onclick = () => { closeDialog(); app.nav("hos", { driver: id }); };
    body.querySelector("[data-edit]").onclick = () => openDriverForm(d, app);
    body.querySelector("[data-assign]").onclick = () => openAssignForm({ driverId: id }, app);
    body.querySelector("[data-del]").onclick = async () => {
      if (dutyRecords(id).length || list("loads").some((l) => l.driverId === id)) {
        toast(t("drivers.cannotDelete"), "err");
        return;
      }
      if (await confirmDialog({ title: t("drivers.deleteTitle"), text: t("drivers.deleteText", { name: d.fullName }), confirm: t("common.delete"), danger: true })) {
        try { await remove("drivers", id); toast(t("common.deleted")); } catch (e) { toast(errMsg(e), "err"); }
      } else draw();
    };
    bindNotes(body, draw);
  };
  draw();
}

/** Assign truck/trailer to a driver: closes the current assignment (kept as history) and opens a new one. */
export function openAssignForm({ driverId = "", truckId = "", trailerId = "" }, app) {
  const cur = driverId ? currentAssignment({ driverId }) : null;
  const drivers = list("drivers").filter((d) => d.status !== "terminated").sort(byName);
  const trucks = list("trucks").filter((x) => x.status !== "retired").sort(byUnit);
  const trailers = list("trailers").filter((x) => x.status !== "retired").sort(byUnit);
  formDialog({
    title: t("assign.title"),
    key: "assign",
    fields: [
      { id: "driverId", label: t("loads.driver"), type: "select", required: true, options: [["", "—"], ...drivers.map((d) => [d.id, d.fullName])] },
      { id: "truckId", label: t("fleet.truck"), type: "select", options: [["", t("assign.none")], ...trucks.map((x) => [x.id, x.unitNumber])] },
      { id: "trailerId", label: t("fleet.trailer"), type: "select", options: [["", t("assign.none")], ...trailers.map((x) => [x.id, x.unitNumber])] },
      { id: "startedOn", label: t("assign.from"), type: "date", required: true },
      { id: "note", label: t("assign.note"), type: "textarea", full: true, maxlength: 500 },
    ],
    values: { driverId, truckId: truckId || cur?.truckId || "", trailerId: trailerId || cur?.trailerId || "", startedOn: todayLocal() },
    validate: (v) => collect([["driverId", V.req(v.driverId)], ["startedOn", V.req(v.startedOn)]]),
    onSubmit: async (v) => {
      // Close every open assignment that involves this driver, truck or trailer.
      const open = list("assignments").filter((a) => !a.endedAt && (a.driverId === v.driverId || (v.truckId && a.truckId === v.truckId) || (v.trailerId && a.trailerId === v.trailerId)));
      for (const a of open) await save("assignments", { ...a, endedAt: v.startedOn });
      if (v.truckId || v.trailerId) await save("assignments", { driverId: v.driverId, truckId: v.truckId || null, trailerId: v.trailerId || null, startedOn: v.startedOn, endedAt: null, note: v.note || "" });
      toast(t("common.saved"));
    },
  });
}
