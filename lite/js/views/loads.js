import { esc, RX, MIN, localInputValue, parseLocalInput } from "../util.js";
import { t, dur, fdt, money, num } from "../i18n.js";
import { list, get, save, settings, state } from "../store.js";
import { formDialog, openDialog, closeDialog, toast, errMsg, V, collect, badge, emptyState } from "../ui.js";
import { LOAD_FLOW, TRAILER_TYPES, nextLoadNumber, driverName, truckName, trailerName, rpm, rpmAllIn, byName, byUnit, currentAssignment } from "../domain.js";
import { hosFor } from "../hos.js";
import { notesPanel, bindNotes, linkedDocs, searchBox } from "./common.js";

const tzC = () => settings().timezone;

function fields() {
  const drivers = list("drivers").filter((d) => d.status !== "terminated").sort(byName);
  const trucks = list("trucks").filter((x) => x.status !== "retired").sort(byUnit);
  const trailers = list("trailers").filter((x) => x.status !== "retired").sort(byUnit);
  return [
    { type: "section", label: t("loads.secBroker") },
    { id: "loadNumber", label: t("loads.number"), required: true, maxlength: 20, upper: true },
    { id: "brokerName", label: t("loads.broker"), required: true, maxlength: 160 },
    { id: "brokerMc", label: t("loads.brokerMc"), maxlength: 20 },
    { id: "brokerRef", label: t("loads.brokerRef"), maxlength: 60 },
    { type: "section", label: t("loads.pickup") },
    { id: "pickupFacility", label: t("loads.facility"), maxlength: 120 },
    { id: "pickupAddress", label: t("loads.address"), required: true, maxlength: 200 },
    { id: "pickupCity", label: t("loads.city"), required: true, maxlength: 80 },
    { id: "pickupState", label: t("loads.state"), required: true, maxlength: 2, upper: true, placeholder: "TX" },
    { id: "pickupAt", label: t("loads.appt", { tz: tzC() }), type: "datetime", required: true },
    { type: "section", label: t("loads.delivery") },
    { id: "deliveryFacility", label: t("loads.facility"), maxlength: 120 },
    { id: "deliveryAddress", label: t("loads.address"), required: true, maxlength: 200 },
    { id: "deliveryCity", label: t("loads.city"), required: true, maxlength: 80 },
    { id: "deliveryState", label: t("loads.state"), required: true, maxlength: 2, upper: true, placeholder: "IL" },
    { id: "deliveryAt", label: t("loads.appt", { tz: tzC() }), type: "datetime", required: true },
    { type: "section", label: t("loads.secMoney") },
    { id: "rate", label: t("loads.rateUsd"), type: "number", required: true, min: 0, step: 0.01, inputmode: "decimal" },
    { id: "miles", label: t("loads.miles"), type: "number", min: 1, step: 0.1, inputmode: "decimal" },
    { id: "deadheadMiles", label: t("loads.deadhead"), type: "number", min: 0, step: 0.1, inputmode: "decimal" },
    { id: "commodity", label: t("loads.commodity"), maxlength: 120 },
    { id: "weightLbs", label: t("loads.weight"), type: "number", min: 0, max: 200000, step: 1, inputmode: "numeric" },
    { id: "equipmentType", label: t("loads.equipment"), type: "select", options: [["", "—"], ...TRAILER_TYPES.map((s) => [s, t(`trailerType.${s}`)])] },
    { type: "section", label: t("loads.secAssign") },
    { id: "driverId", label: t("loads.driver"), type: "select", options: [["", t("assign.none")], ...drivers.map((d) => [d.id, d.fullName])] },
    { id: "truckId", label: t("fleet.truck"), type: "select", options: [["", t("assign.none")], ...trucks.map((x) => [x.id, x.unitNumber])] },
    { id: "trailerId", label: t("fleet.trailer"), type: "select", options: [["", t("assign.none")], ...trailers.map((x) => [x.id, x.unitNumber])] },
    { id: "instructions", label: t("loads.instructions"), type: "textarea", full: true, maxlength: 2000 },
  ];
}

function validate(v, id) {
  const tz = tzC();
  const pu = parseLocalInput(v.pickupAt, tz), de = parseLocalInput(v.deliveryAt, tz);
  return collect([
    ["loadNumber", V.req(v.loadNumber) || (list("loads").some((l) => l.id !== id && l.loadNumber === v.loadNumber) ? t("errors.duplicate") : "")],
    ["brokerName", V.req(v.brokerName)],
    ["pickupAddress", V.req(v.pickupAddress)], ["pickupCity", V.req(v.pickupCity)],
    ["pickupState", V.req(v.pickupState) || V.rx(v.pickupState, RX.state, "errors.state")],
    ["pickupAt", V.req(v.pickupAt) || (!Number.isFinite(pu) ? t("errors.date") : "")],
    ["deliveryAddress", V.req(v.deliveryAddress)], ["deliveryCity", V.req(v.deliveryCity)],
    ["deliveryState", V.req(v.deliveryState) || V.rx(v.deliveryState, RX.state, "errors.state")],
    ["deliveryAt", V.req(v.deliveryAt) || (!Number.isFinite(de) ? t("errors.date") : de <= pu ? t("loads.errOrder") : "")],
    ["rate", V.req(v.rate) || V.num(v.rate, { min: 0, max: 10_000_000 })],
    ["miles", V.num(v.miles, { min: 0.1, max: 20000 })],
    ["deadheadMiles", V.num(v.deadheadMiles, { min: 0, max: 20000 })],
    ["weightLbs", V.num(v.weightLbs, { min: 0, max: 200000 })],
  ]);
}

export function openLoadForm(l = null, app) {
  const tz = tzC();
  const now = Date.now();
  const values = l
    ? { ...l, pickupAt: localInputValue(l.pickupAt, tz), deliveryAt: localInputValue(l.deliveryAt, tz) }
    : { loadNumber: nextLoadNumber(), pickupAt: localInputValue(now + 24 * 60 * MIN, tz), deliveryAt: localInputValue(now + 48 * 60 * MIN, tz) };
  formDialog({
    title: l ? t("loads.edit") : t("loads.new"),
    key: `load:${l?.id || "new"}`,
    wide: true,
    fields: fields(),
    values,
    validate: (v) => validate(v, l?.id),
    onSubmit: async (v) => {
      const out = { ...(l || {}), ...v, pickupAt: parseLocalInput(v.pickupAt, tz), deliveryAt: parseLocalInput(v.deliveryAt, tz) };
      for (const k of ["rate", "miles", "deadheadMiles", "weightLbs"]) out[k] = v[k] === "" ? null : Number(v[k]);
      for (const k of ["driverId", "truckId", "trailerId"]) out[k] = v[k] || null;
      if (!l) {
        out.status = out.driverId ? "assigned" : "available";
        out.statusHistory = [{ status: "available", at: Date.now() }, ...(out.driverId ? [{ status: "assigned", at: Date.now() }] : [])];
      } else if (l.status === "available" && out.driverId) {
        out.status = "assigned";
        out.statusHistory = [...(l.statusHistory || []), { status: "assigned", at: Date.now() }];
      }
      const id = await save("loads", out);
      toast(t("common.saved"));
      if (!l) setTimeout(() => openLoadDetail(id, app), 50);
    },
  });
}

export function render(main, app, ui) {
  const loads = list("loads");
  if (ui.create) { ui.create = false; setTimeout(() => openLoadForm(null, app)); }
  if (!loads.length) {
    main.innerHTML = emptyState(t("loads.emptyTitle"), t("loads.emptyText"), `<button class="btn primary" data-new>${esc(t("loads.new"))}</button>`);
    main.querySelector("[data-new]").onclick = () => openLoadForm(null, app);
    return;
  }
  const f = ui.loadFilter || "active";
  const shown = loads.filter((l) => f === "all" || (f === "active" ? !["delivered", "cancelled"].includes(l.status) : l.status === f)).sort((a, b) => (b.pickupAt || 0) - (a.pickupAt || 0));
  const tz = tzC();
  main.innerHTML = `<div class="toolbar"><div class="tabs" role="tablist">${["active", "delivered", "cancelled", "all"].map((k) => `<button role="tab" aria-selected="${k === f}" data-f="${k}">${esc(t(`loads.f_${k}`))}</button>`).join("")}</div>${searchBox("ld-q", ui.lq, t("loads.search"))}<button class="btn primary" data-new>${esc(t("loads.new"))}</button></div>
  <div class="card"><div class="scroll"><table class="tbl stack" id="ld-table"><thead><tr><th>${esc(t("loads.number"))}</th><th>${esc(t("loads.status"))}</th><th>${esc(t("loads.route"))}</th><th>${esc(t("loads.pickup"))}</th><th>${esc(t("loads.delivery"))}</th><th>${esc(t("loads.driver"))}</th><th class="num">${esc(t("loads.rate"))}</th><th class="num">${esc(t("loads.rpm"))}</th></tr></thead><tbody>
  ${shown.map((l) => `<tr data-id="${esc(l.id)}" tabindex="0" data-search="${esc([l.loadNumber, l.brokerName, l.brokerRef, l.pickupCity, l.deliveryCity, driverName(l.driverId)].join(" ").toLowerCase())}">
    <td><b>${esc(l.loadNumber)}</b>${l.demo ? ' <span class="badge">DEMO</span>' : ""}<small class="muted block">${esc(l.brokerName || "")}</small></td><td>${badge(t(`loadStatus.${l.status}`), l.status)}</td>
    <td>${esc(`${l.pickupCity}, ${l.pickupState} → ${l.deliveryCity}, ${l.deliveryState}`)}</td><td>${esc(fdt(l.pickupAt, tz))}</td><td>${esc(fdt(l.deliveryAt, tz))}</td><td>${esc(driverName(l.driverId))}</td>
    <td class="num">${esc(money(l.rate))}</td><td class="num">${rpm(l) != null ? esc(money(rpm(l))) : "—"}</td></tr>`).join("") || `<tr><td colspan="8" class="muted">${esc(t("loads.noneFilter"))}</td></tr>`}
  </tbody></table></div></div>`;
  main.querySelector("[data-new]").onclick = () => openLoadForm(null, app);
  main.querySelectorAll("[data-f]").forEach((b) => (b.onclick = () => { ui.loadFilter = b.dataset.f; app.rerender(); }));
  const filter = () => { const s = (ui.lq || "").toLowerCase(); main.querySelectorAll("#ld-table tbody tr[data-id]").forEach((tr) => { tr.hidden = s && !tr.dataset.search.includes(s); }); };
  main.querySelector("#ld-q").oninput = (e) => { ui.lq = e.target.value; filter(); };
  filter();
  main.querySelectorAll("#ld-table tbody tr[data-id]").forEach((tr) => {
    tr.onclick = () => openLoadDetail(tr.dataset.id, app);
    tr.onkeydown = (e) => { if (e.key === "Enter") openLoadDetail(tr.dataset.id, app); };
  });
  if (ui.load && get("loads", ui.load)) { const id = ui.load; ui.load = null; setTimeout(() => openLoadDetail(id, app)); }
}

/** HOS feasibility: miles ÷ planning speed (an estimate) next to the engine's own figures. Never blocks. */
export function feasibility(l) {
  if (!l.driverId || !(Number(l.miles) > 0)) return null;
  const mph = Number(settings().planningMph) || 50;
  const needMin = Math.ceil(((Number(l.miles) + (Number(l.deadheadMiles) || 0)) / mph) * 60);
  const r = hosFor(l.driverId, Date.now(), state.version);
  let verdict;
  if (needMin <= r.clocks.availableBeforeBreakMin) verdict = "fitsNow";
  else if (needMin <= r.clocks.availableDrivingNowMin) verdict = "fitsWithBreak";
  else if (needMin <= r.clocks.cycleRemainingMin) verdict = "needsRest";
  else verdict = "exceedsCycle";
  return { needMin, mph, r, verdict };
}

export function openLoadDetail(id, app) {
  const draw = () => {
    const l = get("loads", id);
    if (!l) { closeDialog(); return; }
    const tz = tzC();
    const idx = LOAD_FLOW.indexOf(l.status);
    const next = l.status !== "cancelled" && idx >= 0 && idx < LOAD_FLOW.length - 1 ? LOAD_FLOW[idx + 1] : null;
    const fe = feasibility(l);
    const hist = [...(l.statusHistory || [])].sort((a, b) => a.at - b.at);
    const body = openDialog({
      title: `${t("loads.load")} ${l.loadNumber}`, wide: true, key: `load-detail:${id}`,
      body: `<ol class="stepper">${LOAD_FLOW.map((s, i) => `<li class="${l.status === "cancelled" ? "off" : i < idx ? "done" : i === idx ? "cur" : ""}"><span>${i + 1}</span>${esc(t(`loadStatus.${s}`))}</li>`).join("")}</ol>
      ${l.status === "cancelled" ? `<p class="warnline">${esc(t("loads.cancelledBecause", { r: l.cancelledReason || "" }))}</p>` : ""}
      <div class="row wrap">${next ? `<button class="btn primary" data-next>${esc(t("loads.advance", { s: t(`loadStatus.${next}`) }))}</button>` : ""}
        <button class="btn" data-edit>${esc(t("common.edit"))}</button>
        ${!["delivered", "cancelled"].includes(l.status) ? `<button class="btn ghost danger" data-cancel-load>${esc(t("loads.cancel"))}</button>` : ""}</div>
      <div class="cols tight">
        <dl class="kv"><dt>${esc(t("loads.broker"))}</dt><dd>${esc(l.brokerName)}${l.brokerMc ? ` · MC ${esc(l.brokerMc)}` : ""}${l.brokerRef ? ` · ${esc(l.brokerRef)}` : ""}</dd>
          <dt>${esc(t("loads.pickup"))}</dt><dd>${esc([l.pickupFacility, l.pickupAddress, `${l.pickupCity}, ${l.pickupState}`].filter(Boolean).join(", "))}<br>${esc(fdt(l.pickupAt, tz))}${l.actualPickupAt ? `<br><small>${esc(t("loads.actual", { at: fdt(l.actualPickupAt, tz) }))}</small>` : ""}</dd>
          <dt>${esc(t("loads.delivery"))}</dt><dd>${esc([l.deliveryFacility, l.deliveryAddress, `${l.deliveryCity}, ${l.deliveryState}`].filter(Boolean).join(", "))}<br>${esc(fdt(l.deliveryAt, tz))}${l.actualDeliveryAt ? `<br><small>${esc(t("loads.actual", { at: fdt(l.actualDeliveryAt, tz) }))}</small>` : ""}</dd>
          <dt>${esc(t("loads.commodity"))}</dt><dd>${esc([l.commodity, l.weightLbs ? `${num(l.weightLbs)} lb` : "", l.equipmentType ? t(`trailerType.${l.equipmentType}`) : ""].filter(Boolean).join(" · ") || "—")}</dd>
          <dt>${esc(t("loads.assigned"))}</dt><dd>${esc([driverName(l.driverId), l.truckId && `${t("fleet.truck")} ${truckName(l.truckId)}`, l.trailerId && `${t("fleet.trailer")} ${trailerName(l.trailerId)}`].filter(Boolean).join(" · "))}</dd></dl>
        <div class="money"><div class="big-figure"><span>${esc(t("loads.rate"))}</span><b>${esc(money(l.rate))}</b></div>
          <dl class="kv compact"><dt>${esc(t("loads.miles"))}</dt><dd>${l.miles ? esc(num(l.miles, 1)) + " mi" : "—"}</dd><dt>${esc(t("loads.deadhead"))}</dt><dd>${l.deadheadMiles ? esc(num(l.deadheadMiles, 1)) + " mi" : "—"}</dd>
          <dt>${esc(t("loads.rpm"))}</dt><dd>${rpm(l) != null ? esc(money(rpm(l))) : "—"}</dd><dt>${esc(t("loads.rpmAll"))}</dt><dd>${rpmAllIn(l) != null ? esc(money(rpmAllIn(l))) : "—"}</dd></dl></div>
      </div>
      ${fe ? `<div class="estimate ${esc(fe.verdict)}"><p class="tag">${esc(t("loads.feasTitle"))}</p><p><b>${esc(t(`loads.feas.${fe.verdict}`))}</b></p>
        <p class="small">${esc(t("loads.feasLine", { need: dur(fe.needMin), mph: fe.mph, now: dur(fe.r.clocks.availableBeforeBreakMin), total: dur(fe.r.clocks.availableDrivingNowMin), cycle: dur(fe.r.clocks.cycleRemainingMin), name: driverName(l.driverId) }))}</p>
        <p class="muted small">${esc(t("loads.feasNote"))}</p></div>` : `<p class="muted small">${esc(t("loads.feasMissing"))}</p>`}
      ${l.instructions ? `<h3>${esc(t("loads.instructions"))}</h3><p class="pre">${esc(l.instructions)}</p>` : ""}
      <h3>${esc(t("loads.history"))}</h3><ul class="hist">${hist.map((h) => `<li>${badge(t(`loadStatus.${h.status}`), h.status)} <span>${esc(fdt(h.at, tz))}</span>${h.note ? ` <small class="muted">${esc(h.note)}</small>` : ""}</li>`).join("")}</ul>
      <h3>${esc(t("docs.title"))}</h3>${linkedDocs("load", id)}
      ${notesPanel("load", id)}`,
    });
    body.querySelector("[data-edit]").onclick = () => openLoadForm(l, app);
    body.querySelector("[data-next]")?.addEventListener("click", () => advance(l, next, draw, app));
    body.querySelector("[data-cancel-load]")?.addEventListener("click", () => cancelLoad(l));
    bindNotes(body, draw);
  };
  draw();
}

function advance(l, next, redraw, app) {
  const tz = tzC();
  if (next === "assigned" && !l.driverId) { toast(t("loads.needDriver"), "err"); openLoadForm(l, app); return; }
  const timeField = next === "picked_up" ? "actualPickupAt" : next === "delivered" ? "actualDeliveryAt" : null;
  const fields = [
    ...(timeField ? [{ id: "at", label: t(next === "picked_up" ? "loads.actualPickup" : "loads.actualDelivery", { tz }), type: "datetime", required: true }] : []),
    { id: "note", label: t("loads.stepNote"), maxlength: 300, full: true },
  ];
  formDialog({
    title: t("loads.advance", { s: t(`loadStatus.${next}`) }),
    key: `advance:${l.id}`,
    fields,
    values: { at: localInputValue(Date.now(), tz) },
    submit: t("common.confirm"),
    validate: (v) => collect([["at", timeField ? V.req(v.at) || (!Number.isFinite(parseLocalInput(v.at, tz)) ? t("errors.date") : parseLocalInput(v.at, tz) > Date.now() + 5 * MIN ? t("hos.errFuture") : "") : ""]]),
    onSubmit: async (v) => {
      const out = { ...l, status: next, statusHistory: [...(l.statusHistory || []), { status: next, at: Date.now(), note: v.note || "" }] };
      if (timeField) out[timeField] = parseLocalInput(v.at, tz);
      if (next === "assigned" && l.driverId && !l.truckId) {
        const a = currentAssignment({ driverId: l.driverId });
        if (a) { out.truckId = a.truckId || null; out.trailerId = out.trailerId || a.trailerId || null; }
      }
      await save("loads", out);
      toast(t("common.saved"));
      setTimeout(() => openLoadDetail(l.id, app), 50);
    },
  });
}

function cancelLoad(l) {
  formDialog({
    title: t("loads.cancelTitle", { n: l.loadNumber }),
    key: `cancel:${l.id}`,
    fields: [{ id: "reason", label: t("loads.cancelReason"), required: true, type: "textarea", rows: 2, full: true, maxlength: 500 }],
    submit: t("loads.cancel"), danger: true,
    validate: (v) => collect([["reason", V.req(v.reason)]]),
    onSubmit: async (v) => {
      await save("loads", { ...l, status: "cancelled", cancelledReason: v.reason, statusHistory: [...(l.statusHistory || []), { status: "cancelled", at: Date.now(), note: v.reason }] });
      toast(t("loads.cancelled"));
    },
  });
}
