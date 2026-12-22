// HOS per driver: duty status entry, ELD-style 24 h timeline, engine clocks, reasons,
// violations, append-only corrections (edit / insert / void with reason, original kept).
import { esc, DAY, MIN, dayStartEpoch, addDaysYmd, carrierDayOf, localInputValue, parseLocalInput } from "../util.js";
import { t, dur, hmm, fdt, ftime, fweekday, fdate, tzAbbr } from "../i18n.js";
import { get, list, settings, state, dutyRecords, effectiveRecords, supersededRecords, appendDuty, loadDutyMonth } from "../store.js";
import { hosFor, runEngine, inputFor, localReasons, headline, statusName, statusCode, clockName, ruleName, warningText, dqText, assumptionText, driverTz, ASSUMPTIONS } from "../hos.js";
import { formDialog, confirmDialog, toast, errMsg, V, collect, badge, emptyState } from "../ui.js";
import { activeDrivers, byName } from "../domain.js";

const STATUSES = ["off_duty", "sleeper_berth", "driving", "on_duty_not_driving"];
const ROW = { off_duty: 0, sleeper_berth: 1, driving: 2, on_duty_not_driving: 3 };

export function render(main, app, ui) {
  const drivers = list("drivers").sort(byName);
  if (!drivers.length) {
    main.innerHTML = emptyState(t("hos.emptyTitle"), t("hos.emptyText"), `<button class="btn primary" data-go>${esc(t("drivers.new"))}</button>`);
    main.querySelector("[data-go]").onclick = () => app.nav("drivers", { create: true });
    return;
  }
  if (!ui.driver || !get("drivers", ui.driver)) ui.driver = (activeDrivers()[0] || drivers[0]).id;
  const d = get("drivers", ui.driver);
  const s = settings();
  const tz = driverTz(d);
  const now = Date.now();
  const today = carrierDayOf(now, s.dayStart, tz);
  if (!ui.day || ui.day > today) ui.day = today;
  const ds = dayStartEpoch(ui.day, s.dayStart, tz);
  const de = dayStartEpoch(addDaysYmd(ui.day, 1), s.dayStart, tz);
  // Older months load on demand when navigating back.
  for (const ms of [ds - 40 * DAY, ds - 20 * DAY, ds]) loadDutyMonth(d.id, new Date(ms).toISOString().slice(0, 7));

  const r = hosFor(d.id, now, state.version);
  // The selected day's totals come from the engine's recap evaluated at the end of that day.
  const dayEval = ui.day === today ? r : runEngine(inputFor(d.id, Math.min(de - 1, now)));
  const recap = dayEval.cycle.recap.find((x) => x.date === ui.day);
  const reasons = localReasons(r);
  const recs = effectiveRecords(d.id);
  const all = dutyRecords(d.id);
  const corrections = all.filter((x) => x.correction).sort((a, b) => b.recordedAt - a.recordedAt);
  const dayRecs = recs.filter((x) => x.startedAt >= ds && x.startedAt < de);
  const superseded = supersededRecords(d.id).filter((x) => x.startedAt >= ds - DAY && x.startedAt < de);

  const gauge = (clock, remaining, limit) => {
    const p = limit > 0 ? Math.max(0, Math.min(100, (remaining / limit) * 100)) : 0;
    const low = r.warnings.some((w) => w.kind === "threshold" && w.clock === clock);
    return `<div class="gauge ${r.blockers.includes(clock) ? "zero" : low ? "low" : ""} ${r.limitingFactor === clock ? "limiting" : ""}"><span>${esc(clockName(clock))}</span><b>${esc(hmm(remaining))}</b><span class="meter"><i style="width:${p.toFixed(1)}%"></i></span><small>${esc(dur(remaining))}</small></div>`;
  };

  main.innerHTML = `
  <div class="disc-inline" role="note">${esc(t("hos.disclaimer"))}</div>
  <div class="toolbar">
    <label class="fld inline"><span>${esc(t("loads.driver"))}</span><select id="hos-driver">${drivers.map((x) => `<option value="${esc(x.id)}"${x.id === d.id ? " selected" : ""}>${esc(x.fullName)}${x.status === "terminated" ? ` (${esc(t("employ.terminated"))})` : ""}</option>`).join("")}</select></label>
    <button class="btn primary" id="hos-add">${esc(t("hos.add"))}</button>
  </div>
  <section class="card hos-head ${esc(r.alertLevel)}">
    <div class="hh-status"><span class="duty big ${esc(r.currentStatus || "none")}">${esc(statusCode(r.currentStatus))}</span>
      <div><b>${esc(statusName(r.currentStatus))}</b><small class="muted">${r.currentStatusSince ? esc(t("dash.since", { at: fdt(r.currentStatusSince, tz) })) : esc(t("hos.noEvents"))}${r.currentSpecialCategory && r.currentSpecialCategory !== "none" ? " · " + esc(t(`special.${r.currentSpecialCategory}`)) : ""}</small></div>
      ${badge(t(`alert.${r.alertLevel}`), r.alertLevel)}</div>
    <p class="hh-line">${esc(headline(r))}</p>
    <div class="drivable"><span>${esc(t("hos.drivableNow"))}</span><b>${esc(r.canDrive ? dur(r.clocks.availableBeforeBreakMin) : t("dash.cannotDrive"))}</b>
      ${r.canDrive && r.limitingFactor === "break" ? `<small>${esc(t("hos.withBreak", { d: dur(r.clocks.availableDrivingNowMin) }))}</small>` : ""}</div>
    <div class="gauges">
      ${gauge("drive", r.clocks.driveRemainingMin, r.shift.driveLimitMin)}
      ${gauge("shift", r.clocks.shiftRemainingMin, r.shift.windowLimitMin)}
      ${gauge("break", r.clocks.breakRemainingMin, 480)}
      ${gauge("cycle", r.clocks.cycleRemainingMin, r.cycle.limitMin)}
    </div>
    <dl class="kv compact">
      ${r.nextReset ? `<dt>${esc(t("hos.nextReset"))}</dt><dd>${esc(t(`hos.reset.${r.nextReset.kind}`))} · ${esc(fdt(r.nextReset.at, tz))}</dd>` : ""}
      ${r.timestamps.earliestDriveAt ? `<dt>${esc(t("hos.earliestDrive"))}</dt><dd>${esc(fdt(r.timestamps.earliestDriveAt, tz))} (${esc(t("hos.inDur", { d: dur(r.untilMin.earliestDrive) }))})</dd>` : ""}
      ${r.timestamps.shiftEndsAt ? `<dt>${esc(t("hos.shiftEnds"))}</dt><dd>${esc(fdt(r.timestamps.shiftEndsAt, tz))}</dd>` : ""}
      ${r.timestamps.breakRequiredAt ? `<dt>${esc(t("hos.breakAt"))}</dt><dd>${esc(fdt(r.timestamps.breakRequiredAt, tz))}</dd>` : ""}
      ${r.timestamps.cycleExhaustedAt ? `<dt>${esc(t("hos.cycleAt"))}</dt><dd>${esc(fdt(r.timestamps.cycleExhaustedAt, tz))}</dd>` : ""}
      <dt>${esc(t("hos.cycleUsed"))}</dt><dd>${esc(dur(r.cycle.usedMin))} / ${esc(dur(r.cycle.limitMin))} (${esc(t(r.cycle.rule === "us_60_7" ? "hos.cycle607" : "hos.cycle708"))})</dd>
    </dl>
    <p class="muted small">${esc(t("hos.tzNote", { tz, abbr: tzAbbr(now, tz), at: fdt(r.asOf, tz) }))}</p>
  </section>

  <section class="card">
    <div class="card-head daynav">
      <button class="icon-btn" id="day-prev" aria-label="${esc(t("hos.prevDay"))}">‹</button>
      <label class="sr" for="day-pick">${esc(t("hos.day"))}</label><input type="date" id="day-pick" value="${esc(ui.day)}" max="${esc(today)}">
      <button class="icon-btn" id="day-next" aria-label="${esc(t("hos.nextDay"))}" ${ui.day >= today ? "disabled" : ""}>›</button>
      <button class="btn small" id="day-today" ${ui.day === today ? "disabled" : ""}>${esc(t("hos.today"))}</button>
      <span class="muted small">${esc(fweekday(ui.day))} · ${esc(t("hos.dayFrom", { from: fdt(ds, tz), to: fdt(de, tz) }))}</span>
    </div>
    <div class="tl-wrap"><svg id="tl" role="img" aria-label="${esc(t("hos.timelineLabel", { day: fdate(ui.day) }))}"></svg></div>
    <div class="legend muted small"><span><i class="lg solid"></i>${esc(t("hos.lgEffective"))}</span><span><i class="lg dashed"></i>${esc(t("hos.lgOriginal"))}</span><span><i class="lg viol"></i>${esc(t("hos.lgViolation"))}</span>${recap && recap.coverage !== "full" ? `<span>${esc(t(`hos.coverage.${recap.coverage}`))}</span>` : ""}</div>
    <h3>${esc(t("hos.dayEvents"))}</h3>
    ${eventsTable(dayRecs, superseded.filter((x) => x.startedAt >= ds), tz)}
  </section>

  <div class="cols">
    <section class="card"><div class="card-head"><h2>${esc(t("hos.reasons"))}</h2><button class="link" id="eng-text" aria-pressed="${!!ui.engineText}">${esc(t("hos.engineText"))}</button></div>
      <ul class="reasons">${reasons.map((x) => `<li class="${esc(x.severity)}"><span>${esc(ui.engineText ? x.engineText : x.text)}</span>${x.cfr ? `<small class="cfr">${esc(x.cfr)}</small>` : ""}</li>`).join("")}</ul>
    </section>
    <section class="card"><div class="card-head"><h2>${esc(t("hos.violations"))}</h2><span class="count">${r.violations.length}</span></div>
      ${r.violations.length ? `<ul class="alist">${r.violations.map((v) => `<li class="crit"><div><b>${esc(ruleName(v.rule))}</b> ${badge(t(`severity.${v.severity}`), v.severity)}${v.provisional ? " " + badge(t("hos.provisional"), "warning") : ""}${v.ongoing ? " " + badge(t("hos.ongoing"), "violation") : ""}<span>${esc(t("hos.violationLine", { over: dur(v.overByMin), from: fdt(v.startedAt, tz), to: fdt(v.endedAt, tz) }))}</span><small class="cfr">${esc(v.cfr)}</small></div></li>`).join("")}</ul>` : `<p class="okline">${esc(t("hos.noViolations"))}</p>`}
      ${r.warnings.length || r.dataQuality.length ? `<h3>${esc(t("hos.warnings"))}</h3><ul class="alist">${r.warnings.map((w) => `<li class="warn"><div><span>${esc(warningText(w))}</span></div></li>`).join("")}${r.dataQuality.map((q) => `<li class="${q.severity === "info" ? "info" : "warn"}"><div><span>${esc(dqText(q))}</span></div></li>`).join("")}</ul>` : ""}
    </section>
  </div>

  <section class="card"><div class="card-head"><h2>${esc(t("hos.corrections"))}</h2><span class="count">${corrections.length}</span></div>
    ${corrections.length ? `<div class="scroll"><table class="tbl stack"><thead><tr><th>${esc(t("hos.cType"))}</th><th>${esc(t("hos.cWhen"))}</th><th>${esc(t("hos.cOriginal"))}</th><th>${esc(t("hos.cNew"))}</th><th>${esc(t("hos.reason"))}</th></tr></thead><tbody>
    ${corrections.map((c) => { const orig = c.supersedes ? all.find((x) => x.id === c.supersedes) : null; return `<tr><td>${badge(t(`hos.corr.${c.correction}`), c.correction === "void" ? "expired" : "")}</td><td>${esc(fdt(c.recordedAt, tz))}</td><td>${orig ? `<s>${esc(evLine(orig, tz))}</s>` : "—"}</td><td>${c.kind === "void" ? "—" : esc(evLine(c, tz))}</td><td>${esc(c.reason || "")}</td></tr>`; }).join("")}
    </tbody></table></div>` : `<p class="muted pad">${esc(t("hos.noCorrections"))}</p>`}
  </section>

  <details class="card assumptions" open><summary><h2>${esc(t("hos.assumptions"))}</h2></summary>
    <p class="muted small">${esc(t("hos.assumptionsIntro", { v: r.rulesetVersion }))}</p>
    <ul>${ASSUMPTIONS.map((a) => `<li><b>${esc(a.code)}</b>${a.requiresVerification ? " " + badge(t("hos.verify"), "warning") : ""}<span>${esc(assumptionText(a))}</span></li>`).join("")}</ul>
    ${r.notApplied.length ? `<p class="warnline">${esc(t("hos.notAppliedLine", { list: r.notApplied.map((n) => t(`hos.notApplied.${n}`)).join(", ") }))}</p>` : ""}
  </details>`;

  // ---- events ----
  main.querySelector("#hos-driver").onchange = (e) => { ui.driver = e.target.value; app.rerender(); };
  main.querySelector("#hos-add").onclick = () => openDutyForm(d, null, "add");
  main.querySelector("#day-prev").onclick = () => { ui.day = addDaysYmd(ui.day, -1); app.rerender(); };
  main.querySelector("#day-next").onclick = () => { ui.day = addDaysYmd(ui.day, 1); app.rerender(); };
  main.querySelector("#day-today").onclick = () => { ui.day = today; app.rerender(); };
  main.querySelector("#day-pick").onchange = (e) => { if (e.target.value) { ui.day = e.target.value; app.rerender(); } };
  main.querySelector("#eng-text").onclick = () => { ui.engineText = !ui.engineText; app.rerender(); };
  main.querySelectorAll("[data-edit-ev]").forEach((b) => (b.onclick = () => openDutyForm(d, recs.find((x) => x.id === b.dataset.editEv), "edit")));
  main.querySelectorAll("[data-void-ev]").forEach((b) => (b.onclick = () => voidEvent(d, recs.find((x) => x.id === b.dataset.voidEv))));
  main.querySelectorAll("[data-insert]").forEach((b) => (b.onclick = () => openDutyForm(d, null, "insert", Number(b.dataset.insert))));

  // ---- timeline ----
  const svg = main.querySelector("#tl");
  const draw = () => drawTimeline(svg, { recs, all, ds, de, now, tz, violations: dayEval.violations, recap });
  draw();
  ui._ro?.disconnect();
  ui._ro = new ResizeObserver(draw);
  ui._ro.observe(svg.parentElement);
}

function evLine(e, tz) {
  const flags = [e.special && e.special !== "none" ? t(`special.${e.special}`) : "", e.adverse ? t("hos.adverse") : ""].filter(Boolean).join(", ");
  return `${statusCode(e.status)} · ${fdt(e.startedAt, tz)}${flags ? ` · ${flags}` : ""}`;
}

function eventsTable(dayRecs, superseded, tz) {
  const rows = [
    ...dayRecs.map((e) => ({ e, eff: true })),
    ...superseded.map((e) => ({ e, eff: false })),
  ].sort((a, b) => a.e.startedAt - b.e.startedAt || (a.eff ? 1 : -1));
  if (!rows.length) return `<p class="muted pad">${esc(t("hos.noDayEvents"))}</p><div class="row"><button class="btn small" data-insert="0">${esc(t("hos.insert"))}</button></div>`;
  return `<div class="scroll"><table class="tbl stack evt"><thead><tr><th>${esc(t("hos.time"))}</th><th>${esc(t("hos.status"))}</th><th>${esc(t("hos.flags"))}</th><th>${esc(t("hos.noteCol"))}</th><th>${esc(t("hos.origin"))}</th><th></th></tr></thead><tbody>
  ${rows.map(({ e, eff }) => `<tr class="${eff ? "" : "superseded"}"><td>${esc(ftime(e.startedAt, tz))}</td><td><span class="duty ${esc(e.status)}">${esc(statusCode(e.status))}</span> ${esc(statusName(e.status))}</td>
    <td>${esc([e.special && e.special !== "none" ? t(`special.${e.special}`) : "", e.adverse ? t("hos.adverse") : ""].filter(Boolean).join(", ") || "—")}</td>
    <td>${esc(e.note || "")}${e.reason ? `<small class="muted"> ${esc(t("hos.reason"))}: ${esc(e.reason)}</small>` : ""}</td>
    <td>${eff ? esc(t(`hos.originV.${e.correction || e.origin || "manual"}`)) : badge(e.by?.kind === "void" ? t("hos.voided") : t("hos.replaced"), "expired")}</td>
    <td class="acts">${eff ? `<button class="btn small" data-edit-ev="${esc(e.id)}">${esc(t("common.edit"))}</button><button class="btn small ghost" data-void-ev="${esc(e.id)}">${esc(t("hos.void"))}</button>` : ""}</td></tr>`).join("")}
  </tbody></table></div><div class="row"><button class="btn small" data-insert="${dayRecs[0]?.startedAt || 0}">${esc(t("hos.insert"))}</button></div>`;
}

function drawTimeline(svg, { recs, all, ds, de, now, tz, violations, recap }) {
  const W = Math.max(300, svg.parentElement.clientWidth);
  const left = 44, right = 64, top = 22, rowH = 28, H = top + rowH * 4 + 22;
  const span = de - ds;
  const x = (ms) => left + ((Math.min(Math.max(ms, ds), de) - ds) / span) * (W - left - right);
  const y = (st) => top + ROW[st] * rowH + rowH / 2;
  const end = Math.min(de, now);
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("width", W);
  svg.setAttribute("height", H);
  let g = "";
  // grid rows + labels + engine totals
  const totals = recap ? { off_duty: recap.offDutyMin, sleeper_berth: recap.sleeperMin, driving: recap.driveMin, on_duty_not_driving: recap.onDutyNotDrivingMin } : null;
  for (const st of STATUSES) {
    const yy = top + ROW[st] * rowH;
    g += `<rect x="${left}" y="${yy}" width="${W - left - right}" height="${rowH}" class="tl-row ${ROW[st] % 2 ? "odd" : ""}"/>`;
    g += `<text x="${left - 8}" y="${yy + rowH / 2 + 4}" text-anchor="end" class="tl-lab">${esc(statusCode(st))}</text>`;
    if (totals) g += `<text x="${W - right + 8}" y="${yy + rowH / 2 + 4}" class="tl-tot">${esc(hmm(totals[st]))}</text>`;
  }
  // hour ticks (local wall hours)
  const step = W < 520 ? 3 : W < 800 ? 2 : 1;
  const hf = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" });
  for (let ms = ds; ms <= de; ms += 3_600_000) {
    const lh = +hf.format(new Date(ms)) % 24;
    const xx = x(ms);
    g += `<line x1="${xx}" x2="${xx}" y1="${top}" y2="${top + rowH * 4}" class="tl-grid ${lh % 6 === 0 ? "major" : ""}"/>`;
    if (lh % step === 0) g += `<text x="${xx}" y="${top - 7}" text-anchor="middle" class="tl-hr">${lh === 0 ? "M" : lh === 12 ? "N" : lh}</text>`;
  }
  // violation bands
  for (const v of violations || []) {
    const a = Date.parse(v.startedAt), b = Date.parse(v.endedAt);
    if (b <= ds || a >= de) continue;
    g += `<rect x="${x(a)}" y="${top + ROW.driving * rowH}" width="${Math.max(2, x(b) - x(a))}" height="${rowH}" class="tl-viol"><title>${esc(ruleName(v.rule))}</title></rect>`;
  }
  // superseded originals (dashed), span to the next record of the log as it was
  const raw = all.filter((e) => e.kind === "status").sort((a, b) => a.startedAt - b.startedAt);
  const effIds = new Set(recs.map((e) => e.id));
  raw.forEach((e, i) => {
    if (effIds.has(e.id)) return;
    const a = e.startedAt, b = raw[i + 1]?.startedAt ?? now;
    if (b <= ds || a >= end) return;
    g += `<line x1="${x(a)}" x2="${x(Math.min(b, end))}" y1="${y(e.status) - 6}" y2="${y(e.status) - 6}" class="tl-orig ${esc(e.status)}"/>`;
  });
  // effective path
  const idx = recs.findIndex((e) => e.startedAt >= ds);
  const from = idx === -1 ? recs.length - 1 : Math.max(0, idx - 1);
  let path = "";
  let prevY = null;
  for (let i = Math.max(0, from); i < recs.length; i++) {
    const e = recs[i];
    const a = Math.max(e.startedAt, ds), b = Math.min(recs[i + 1]?.startedAt ?? now, end);
    if (b <= ds) continue;
    if (a >= end) break;
    const yy = y(e.status);
    path += prevY === null ? `M${x(a)},${yy}` : `L${x(a)},${prevY}L${x(a)},${yy}`;
    path += `L${x(b)},${yy}`;
    g += `<line x1="${x(a)}" x2="${x(b)}" y1="${yy}" y2="${yy}" class="tl-seg ${esc(e.status)}${e.special && e.special !== "none" ? " special" : ""}"><title>${esc(statusName(e.status))} ${esc(ftime(a, tz))}–${esc(ftime(b, tz))}</title></line>`;
    prevY = yy;
  }
  if (path) g += `<path d="${path}" class="tl-path"/>`;
  if (now > ds && now < de) g += `<line x1="${x(now)}" x2="${x(now)}" y1="${top - 4}" y2="${top + rowH * 4 + 4}" class="tl-now"/>`;
  g += `<text x="${W - right + 8}" y="${top - 7}" class="tl-hr">${esc(t("hos.total"))}</text>`;
  svg.innerHTML = g;
}

// ---------- entry / corrections ----------
function dutyFields(d, mode) {
  const s = settings();
  return [
    { id: "status", label: t("hos.status"), type: "select", required: true, options: STATUSES.map((x) => [x, statusName(x)]) },
    { id: "at", label: t("hos.localTime", { tz: driverTz(d) }), type: "datetime", required: true, step: 60 },
    { id: "special", label: t("hos.special"), type: "select", options: [["none", t("special.none")], ["personal_conveyance", t("special.personal_conveyance")], ["yard_move", t("special.yard_move")]] },
    { id: "adverse", label: t("hos.adverseFlag") + (s.adverse ? "" : ` (${t("hos.adverseOff")})`), type: "checkbox" },
    { id: "note", label: t("hos.note"), maxlength: 200, full: true, placeholder: t("hos.notePh") },
    ...(mode === "add" ? [] : [{ id: "reason", label: t("hos.reason"), required: true, maxlength: 500, full: true, type: "textarea", rows: 2 }]),
    ...(mode === "add" ? [{ id: "reason", label: t("hos.reasonIfPast"), maxlength: 500, full: true, type: "textarea", rows: 2 }] : []),
  ];
}

function openDutyForm(d, orig, mode, atHint = 0) {
  const tz = driverTz(d);
  const recs = effectiveRecords(d.id);
  const latest = recs[recs.length - 1];
  const base = orig ? { status: orig.status, at: localInputValue(orig.startedAt, tz), special: orig.special || "none", adverse: !!orig.adverse, note: orig.note || "" }
    : { status: "off_duty", at: localInputValue(atHint || Date.now(), tz), special: "none", adverse: false, note: "" };
  formDialog({
    title: mode === "edit" ? t("hos.editTitle") : mode === "insert" ? t("hos.insertTitle") : t("hos.add"),
    key: `duty:${d.id}:${mode}:${orig?.id || ""}`,
    intro: mode === "edit" ? `<p class="muted small">${esc(t("hos.editIntro"))}</p>` : mode === "insert" ? `<p class="muted small">${esc(t("hos.insertIntro"))}</p>` : "",
    fields: dutyFields(d, mode),
    values: base,
    validate: (v) => {
      const ms = parseLocalInput(v.at, tz);
      const past = latest && ms < latest.startedAt && mode === "add";
      return collect([
        ["at", V.req(v.at) || (!Number.isFinite(ms) ? t("errors.date") : ms > Date.now() + MIN ? t("hos.errFuture") : "")],
        ["special", v.special === "personal_conveyance" && v.status !== "off_duty" ? t("hos.errPc") : v.special === "yard_move" && v.status !== "on_duty_not_driving" ? t("hos.errYm") : ""],
        ["adverse", v.adverse && v.status !== "driving" ? t("hos.errAdverse") : ""],
        ["reason", (mode !== "add" || past) && !v.reason ? t("hos.errReason") : V.max(v.reason, 500)],
      ]);
    },
    onSubmit: async (v) => {
      const ms = parseLocalInput(v.at, tz);
      const isInsert = mode === "insert" || (mode === "add" && latest && ms < latest.startedAt);
      await appendDuty(d.id, {
        kind: "status", status: v.status, startedAt: ms, special: v.special || "none", adverse: v.status === "driving" && !!v.adverse,
        note: v.note || "", origin: mode === "add" && !isInsert ? "manual" : "correction",
        correction: mode === "edit" ? "edit" : isInsert ? "insert" : null, supersedes: mode === "edit" ? orig.id : null, reason: v.reason || "",
      }, { demo: !!d.demo });
      toast(t("hos.saved"));
    },
  });
}

async function voidEvent(d, e) {
  if (!e) return;
  const tz = driverTz(d);
  formDialog({
    title: t("hos.voidTitle"),
    key: `void:${e.id}`,
    intro: `<p class="muted">${esc(t("hos.voidIntro", { ev: evLine(e, tz) }))}</p>`,
    fields: [{ id: "reason", label: t("hos.reason"), required: true, type: "textarea", rows: 2, full: true, maxlength: 500 }],
    submit: t("hos.void"),
    danger: true,
    validate: (v) => collect([["reason", V.req(v.reason) || V.max(v.reason, 500)]]),
    onSubmit: async (v) => {
      await appendDuty(d.id, { kind: "void", status: null, startedAt: e.startedAt, origin: "correction", correction: "void", supersedes: e.id, reason: v.reason }, { demo: !!d.demo });
      toast(t("hos.voidedToast"));
    },
  });
}
