// Cycle calculator: the engine's daily recap (ACTUAL) and projection (PROJECTED) rows, and a what-if
// that re-runs the engine on hypothetical events (never saved).
import { esc, HOUR, localInputValue, parseLocalInput } from "../util.js";
import { t, dur, hmm, fdt, fweekday, tzAbbr } from "../i18n.js";
import { get, list, state } from "../store.js";
import { hosFor, runEngine, inputFor, driverTz, statusName, statusCode, clockName, ruleName, headline } from "../hos.js";
import { badge, emptyState } from "../ui.js";
import { activeDrivers, byName } from "../domain.js";

const STATUSES = ["driving", "on_duty_not_driving", "off_duty", "sleeper_berth"];

export function render(main, app, ui) {
  const drivers = list("drivers").sort(byName);
  if (!drivers.length) {
    main.innerHTML = emptyState(t("hos.emptyTitle"), t("hos.emptyText"));
    return;
  }
  if (!ui.driver || !get("drivers", ui.driver)) ui.driver = (activeDrivers()[0] || drivers[0]).id;
  const d = get("drivers", ui.driver);
  const tz = driverTz(d);
  const now = Date.now();
  const r = hosFor(d.id, now, state.version);
  const limit = r.cycle.limitMin;
  ui.whatIf ??= [];

  const recapRow = (x) => {
    const dp = (x.driveMin / x.dayLengthMin) * 100, op = (x.onDutyNotDrivingMin / x.dayLengthMin) * 100;
    return `<li class="rrow actual${x.isToday ? " today" : ""}${x.isBeforeRestart ? " before" : ""}">
      <span class="rdate"><b>${esc(fweekday(x.date))}</b>${x.isToday ? `<small>${esc(t("cycle.today"))}</small>` : ""}${x.isBeforeRestart ? `<small>${esc(t("cycle.beforeRestart"))}</small>` : ""}${x.coverage !== "full" ? `<small>${esc(t(`hos.coverage.${x.coverage}`))}</small>` : ""}</span>
      <span class="rbar" title="${esc(`${statusCode("driving")} ${hmm(x.driveMin)} · ${statusCode("on_duty_not_driving")} ${hmm(x.onDutyNotDrivingMin)}`)}"><i class="d" style="width:${dp.toFixed(2)}%"></i><i class="on" style="width:${op.toFixed(2)}%"></i></span>
      <span class="rnum"><b>${esc(hmm(x.onDutyTotalMin))}</b><small>${esc(t("cycle.counted", { v: hmm(x.countedOnDutyMin) }))}</small></span>
    </li>`;
  };
  const projRow = (p) => {
    const ap = limit ? (p.availableAtDayStartMin / limit) * 100 : 0;
    return `<li class="rrow projected">
      <span class="rdate"><b>${esc(fweekday(p.date))}</b><small>${esc(fdt(p.dayStartsAt, tz))}</small></span>
      <span class="rbar"><i class="avail" style="width:${ap.toFixed(2)}%"></i></span>
      <span class="rnum"><b>${esc(hmm(p.availableAtDayStartMin))}</b><small>${esc(t("cycle.regained", { v: hmm(p.hoursRegainedAtDayStartMin) }))}${p.restartCompleteByDayStart ? " · " + esc(t("cycle.withRestart", { v: hmm(p.availableWithRestartMin) })) : ""}</small></span>
    </li>`;
  };

  main.innerHTML = `
  <div class="disc-inline" role="note">${esc(t("hos.disclaimer"))}</div>
  <div class="toolbar"><label class="fld inline"><span>${esc(t("loads.driver"))}</span><select id="cy-driver">${drivers.map((x) => `<option value="${esc(x.id)}"${x.id === d.id ? " selected" : ""}>${esc(x.fullName)}</option>`).join("")}</select></label></div>
  <section class="card cycle-sum">
    <div class="big-figure"><span>${esc(t("cycle.remaining", { rule: t(r.cycle.rule === "us_60_7" ? "hos.cycle607" : "hos.cycle708") }))}</span><b>${esc(dur(r.cycle.remainingMin))}</b><small>${esc(t("cycle.used", { used: dur(r.cycle.usedMin), limit: dur(limit) }))}</small></div>
    <dl class="kv compact">
      <dt>${esc(t("cycle.windowStart"))}</dt><dd>${esc(fdt(r.cycle.windowStart, tz))}</dd>
      <dt>${esc(t("cycle.lastRestart"))}</dt><dd>${r.cycle.lastRestartEndedAt ? esc(fdt(r.cycle.lastRestartEndedAt, tz)) : "—"}</dd>
      ${r.restart34.resting ? `<dt>${esc(t("cycle.restingFor"))}</dt><dd>${esc(dur(r.restart34.restElapsedMin))}${r.restart34.restart34At ? ` · ${esc(t("cycle.restartAt", { at: fdt(r.restart34.restart34At, tz) }))}` : ""}</dd>` : ""}
      ${r.timestamps.cycleExhaustedAt ? `<dt>${esc(t("hos.cycleAt"))}</dt><dd>${esc(fdt(r.timestamps.cycleExhaustedAt, tz))}</dd>` : ""}
    </dl>
    ${r.warnings.some((w) => w.code === "CYCLE_UNVERIFIED") ? `<p class="warnline">${esc(t("hos.warn.CYCLE_UNVERIFIED"))}</p>` : ""}
    <p class="muted small">${esc(t("hos.tzNote", { tz, abbr: tzAbbr(now, tz), at: fdt(r.asOf, tz) }))}</p>
  </section>
  <div class="cols">
    <section class="card"><div class="card-head"><h2>${esc(t("cycle.actual"))}</h2>${badge(t("cycle.actualTag"), "ok")}</div>
      <div class="legend small muted"><span><i class="lg d"></i>${esc(statusName("driving"))}</span><span><i class="lg on"></i>${esc(statusName("on_duty_not_driving"))}</span><span>${esc(t("cycle.totalOnDuty"))}</span></div>
      <ul class="rlist">${r.cycle.recap.map(recapRow).join("")}</ul></section>
    <section class="card"><div class="card-head"><h2>${esc(t("cycle.projected"))}</h2>${badge(t("cycle.projectedTag"), "warning")}</div>
      <p class="muted small">${esc(t("cycle.projectedNote"))}</p>
      <ul class="rlist">${r.cycle.projection.map(projRow).join("")}</ul></section>
  </div>
  <section class="card whatif">
    <div class="card-head"><h2>${esc(t("cycle.whatIf"))}</h2>${badge(t("cycle.notSaved"), "warning")}</div>
    <p class="muted small">${esc(t("cycle.whatIfIntro", { tz }))}</p>
    <div id="wi-rows">${ui.whatIf.map((w, i) => `<div class="wi-row">
      <label class="fld"><span>${esc(t("hos.status"))}</span><select id="wi-st-${i}" data-i="${i}" data-k="status">${STATUSES.map((s) => `<option value="${s}"${s === w.status ? " selected" : ""}>${esc(statusName(s))}</option>`).join("")}</select></label>
      <label class="fld"><span>${esc(t("cycle.start"))}</span><input id="wi-at-${i}" type="datetime-local" data-i="${i}" data-k="at" value="${esc(w.at)}"></label>
      <label class="fld"><span>${esc(t("cycle.hours"))}</span><input id="wi-h-${i}" type="number" min="0.25" max="48" step="0.25" inputmode="decimal" data-i="${i}" data-k="hours" value="${esc(w.hours)}"></label>
      <button class="icon-btn" data-rm="${i}" aria-label="${esc(t("common.delete"))}">✕</button></div>`).join("")}</div>
    <div class="row wrap"><button class="btn" id="wi-add">${esc(t("cycle.addSeg"))}</button>${ui.whatIf.length ? `<button class="btn primary" id="wi-run">${esc(t("cycle.run"))}</button><button class="btn ghost" id="wi-clear">${esc(t("common.clear"))}</button>` : ""}</div>
    <div id="wi-out"></div>
  </section>`;

  main.querySelector("#cy-driver").onchange = (e) => { ui.driver = e.target.value; ui.whatIf = []; app.rerender(); };
  main.querySelectorAll("#wi-rows [data-k]").forEach((el) => (el.oninput = el.onchange = () => { ui.whatIf[+el.dataset.i][el.dataset.k] = el.value; }));
  main.querySelectorAll("[data-rm]").forEach((b) => (b.onclick = () => { ui.whatIf.splice(+b.dataset.rm, 1); app.rerender(); }));
  main.querySelector("#wi-add").onclick = () => {
    const last = ui.whatIf[ui.whatIf.length - 1];
    let start = now;
    if (last) { const ms = parseLocalInput(last.at, tz); if (Number.isFinite(ms)) start = ms + (Number(last.hours) || 0) * HOUR; }
    ui.whatIf.push({ status: last ? (last.status === "driving" ? "off_duty" : "driving") : "driving", at: localInputValue(start, tz), hours: last ? "0.5" : "4" });
    app.rerender();
  };
  main.querySelector("#wi-clear")?.addEventListener("click", () => { ui.whatIf = []; app.rerender(); });
  main.querySelector("#wi-run")?.addEventListener("click", () => runWhatIf(main.querySelector("#wi-out"), d, ui, tz));
  if (ui.whatIf.length && ui.whatIfRan) runWhatIf(main.querySelector("#wi-out"), d, ui, tz);
}

function runWhatIf(out, d, ui, tz) {
  const segs = ui.whatIf.map((w) => ({ ...w, ms: parseLocalInput(w.at, tz), h: Number(w.hours) }));
  const bad = segs.findIndex((s) => !Number.isFinite(s.ms) || !(s.h > 0) || s.h > 48);
  if (bad !== -1) { out.innerHTML = `<p class="err">${esc(t("cycle.badSeg", { n: bad + 1 }))}</p>`; return; }
  const extra = segs.map((s, i) => ({ id: `whatif-${i}`, status: s.status, startedAt: s.ms, specialCategory: "none", adverseDriving: false }));
  const end = Math.max(...segs.map((s) => s.ms + s.h * HOUR));
  // The last hypothetical segment ends with an off-duty event at its end.
  const lastSeg = segs.reduce((a, b) => (b.ms > a.ms ? b : a));
  if (lastSeg.status !== "off_duty") extra.push({ id: "whatif-end", status: "off_duty", startedAt: end, specialCategory: "none", adverseDriving: false });
  const base = inputFor(d.id, end);
  base.events = base.events.filter((e) => e.startedAt < Math.min(...segs.map((s) => s.ms)));
  const r = runEngine({ ...base, events: [...base.events, ...extra] });
  ui.whatIfRan = true;
  out.innerHTML = `<div class="projected-box"><p class="tag">${esc(t("cycle.whatIfResult", { at: fdt(end, tz) }))}</p>
    <p><b>${esc(headline(r))}</b></p>
    <dl class="kv compact">${["drive", "shift", "break", "cycle"].map((c) => `<dt>${esc(clockName(c))}</dt><dd>${esc(dur(r.clocks[{ drive: "driveRemainingMin", shift: "shiftRemainingMin", break: "breakRemainingMin", cycle: "cycleRemainingMin" }[c]]))}</dd>`).join("")}</dl>
    ${r.violations.length ? `<ul class="alist">${r.violations.map((v) => `<li class="crit"><div><b>${esc(ruleName(v.rule))}</b><span>${esc(t("hos.violationLine", { over: dur(v.overByMin), from: fdt(v.startedAt, tz), to: fdt(v.endedAt, tz) }))}</span></div></li>`).join("")}</ul>` : `<p class="okline">${esc(t("cycle.noViolationsWhatIf"))}</p>`}
    <p class="muted small">${esc(t("cycle.whatIfNote"))}</p></div>`;
}
