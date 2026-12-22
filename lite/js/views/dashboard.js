import { esc } from "../util.js";
import { t, dur, fdt, fdate, money } from "../i18n.js";
import { list, settings, state } from "../store.js";
import { hosFor, headline, statusName, statusCode, warningText, dqText, ruleName } from "../hos.js";
import { activeDrivers, expirations, activeLoads, currentAssignment, truckName, driverName } from "../domain.js";
import { badge, emptyState } from "../ui.js";

export function render(main, app) {
  const s = settings();
  const drivers = activeDrivers();
  const now = Date.now();
  const tz = s.timezone;

  if (!drivers.length && !list("trucks").length && !list("loads").length) {
    main.innerHTML = `<section class="welcome card">
      <h2>${esc(t("dash.welcomeTitle"))}</h2>
      <p class="muted">${esc(t("dash.welcomeText"))}</p>
      <ol class="steps">
        <li><button class="btn primary" data-go="company">${esc(t("dash.step1"))}</button></li>
        <li><button class="btn" data-go="drivers" data-new>${esc(t("dash.step2"))}</button></li>
        <li><button class="btn" data-go="fleet" data-new>${esc(t("dash.step3"))}</button></li>
      </ol>
      <p class="muted small">${esc(t("dash.demoHint"))}</p>
      <button class="btn ghost" data-demo>${esc(t("demo.load"))}</button>
    </section>`;
    main.querySelectorAll("[data-go]").forEach((b) => (b.onclick = () => app.nav(b.dataset.go, b.hasAttribute("data-new") ? { create: true } : {})));
    main.querySelector("[data-demo]").onclick = () => app.loadDemo();
    return;
  }

  const rows = drivers.map((d) => {
    const r = hosFor(d.id, now, state.version);
    return { d, r, a: currentAssignment({ driverId: d.id }) };
  });
  const alerts = [];
  for (const { d, r } of rows) {
    for (const v of r.violations) alerts.push({ sev: "crit", d, text: `${ruleName(v.rule)} · ${t("dash.overBy", { d: dur(v.overByMin) })}${v.provisional ? " · " + t("hos.provisional") : ""}`, at: v.startedAt, tz: r.timezone });
    if (!r.canDrive && r.currentStatus) alerts.push({ sev: "warn", d, text: headline(r) });
    for (const w of r.warnings.filter((w) => w.kind === "threshold")) alerts.push({ sev: "warn", d, text: warningText(w) });
    for (const q of r.dataQuality.filter((q) => q.severity !== "info")) alerts.push({ sev: "info", d, text: dqText(q) });
  }
  const exp = expirations();
  const loads = activeLoads().sort((a, b) => (a.pickupAt || 0) - (b.pickupAt || 0));
  const counts = {
    violation: rows.filter((x) => x.r.alertLevel === "violation").length,
    out: rows.filter((x) => x.r.alertLevel === "out_of_hours").length,
    warn: rows.filter((x) => x.r.alertLevel === "warning").length,
  };
  const trucksActive = list("trucks").filter((x) => x.status === "active").length;

  const kpi = (label, value, sub, kind = "") => `<div class="kpi ${kind}"><span>${esc(label)}</span><b>${esc(value)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</div>`;
  const driverRow = ({ d, r, a }) => {
    const pctDrive = Math.max(0, Math.min(100, (r.clocks.availableBeforeBreakMin / 660) * 100));
    return `<button class="drow" data-driver="${esc(d.id)}">
      <span class="dname"><b>${esc(d.fullName)}</b><small>${esc(a?.truckId ? `${t("fleet.truck")} ${truckName(a.truckId)}` : t("dash.noTruck"))}${d.demo ? " · DEMO" : ""}</small></span>
      <span class="duty ${esc(r.currentStatus || "none")}">${esc(statusCode(r.currentStatus))}</span>
      <span class="dsince"><small>${esc(statusName(r.currentStatus))}</small><small>${r.currentStatusSince ? esc(t("dash.since", { at: fdt(r.currentStatusSince, r.timezone) })) : ""}</small></span>
      <span class="dnow"><span class="meter"><i style="width:${pctDrive.toFixed(1)}%"></i></span><b>${esc(r.canDrive ? dur(r.clocks.availableBeforeBreakMin) : t("dash.cannotDrive"))}</b></span>
      <span>${badge(t(`alert.${r.alertLevel}`), r.alertLevel)}</span>
    </button>`;
  };

  main.innerHTML = `
  <section class="kpis">
    ${kpi(t("dash.kDrivers"), drivers.length, t("dash.kTrucks", { n: trucksActive }))}
    ${kpi(t("dash.kLoads"), loads.length, money(loads.reduce((s, l) => s + (Number(l.rate) || 0), 0)))}
    ${kpi(t("dash.kHos"), counts.violation + counts.out + counts.warn, t("dash.kHosSub", { v: counts.violation, o: counts.out, w: counts.warn }), counts.violation ? "crit" : counts.out || counts.warn ? "warn" : "")}
    ${kpi(t("dash.kExpiring"), exp.length, t("dash.kExpiringSub", { n: exp.filter((x) => x.state === "expired").length }), exp.some((x) => x.state === "expired") ? "crit" : exp.length ? "warn" : "")}
  </section>
  <section class="card board">
    <div class="card-head"><h2>${esc(t("dash.now"))}</h2><small class="muted">${esc(t("dash.asOf", { at: fdt(now, tz) }))}</small></div>
    <div class="drows">${rows.length ? rows.map(driverRow).join("") : `<p class="muted pad">${esc(t("dash.noDrivers"))}</p>`}</div>
    <p class="muted small pad">${esc(t("dash.drivableNote"))}</p>
  </section>
  <div class="cols">
    <section class="card">
      <div class="card-head"><h2>${esc(t("dash.alerts"))}</h2><span class="count">${alerts.length}</span></div>
      <ul class="alist">${alerts.length ? alerts.slice(0, 30).map((x) => `<li class="${x.sev}"><button data-driver="${esc(x.d.id)}"><b>${esc(x.d.fullName)}</b><span>${esc(x.text)}</span>${x.at ? `<small>${esc(fdt(x.at, x.tz))}</small>` : ""}</button></li>`).join("") : `<li class="okline">${esc(t("dash.noAlerts"))}</li>`}</ul>
    </section>
    <section class="card">
      <div class="card-head"><h2>${esc(t("dash.expiring"))}</h2><span class="count">${exp.length}</span></div>
      <ul class="alist">${exp.length ? exp.slice(0, 30).map((x) => `<li class="${x.state === "expired" ? "crit" : "warn"}"><button data-route="${esc(x.route)}"><b>${esc(x.owner)}</b><span>${esc(x.label)}</span><small>${esc(fdate(x.ymd))} · ${esc(x.days < 0 ? t("exp.expiredAgo", { count: -x.days }) : t("exp.inDays", { count: x.days }))}</small></button></li>`).join("") : `<li class="okline">${esc(t("dash.noExpiring", { n: s.expiryDays }))}</li>`}</ul>
    </section>
  </div>
  <section class="card">
    <div class="card-head"><h2>${esc(t("dash.activeLoads"))}</h2><button class="btn small" data-route="loads">${esc(t("dash.allLoads"))}</button></div>
    ${loads.length ? `<div class="scroll"><table class="tbl stack"><thead><tr><th>${esc(t("loads.number"))}</th><th>${esc(t("loads.status"))}</th><th>${esc(t("loads.route"))}</th><th>${esc(t("loads.pickup"))}</th><th>${esc(t("loads.driver"))}</th><th class="num">${esc(t("loads.rate"))}</th></tr></thead><tbody>
      ${loads.slice(0, 12).map((l) => `<tr data-load="${esc(l.id)}"><td><b>${esc(l.loadNumber)}</b>${l.demo ? ' <span class="badge">DEMO</span>' : ""}</td><td>${badge(t(`loadStatus.${l.status}`), l.status)}</td><td>${esc(`${l.pickupCity || ""}, ${l.pickupState || ""} → ${l.deliveryCity || ""}, ${l.deliveryState || ""}`)}</td><td>${esc(fdt(l.pickupAt, tz))}</td><td>${esc(driverName(l.driverId))}</td><td class="num">${esc(money(l.rate))}</td></tr>`).join("")}
    </tbody></table></div>` : `<p class="muted pad">${esc(t("dash.noLoads"))}</p>`}
  </section>`;

  main.querySelectorAll("[data-driver]").forEach((b) => (b.onclick = () => app.nav("hos", { driver: b.dataset.driver })));
  main.querySelectorAll("[data-route]").forEach((b) => (b.onclick = () => app.nav(b.dataset.route)));
  main.querySelectorAll("tr[data-load]").forEach((r) => (r.onclick = () => app.nav("loads", { load: r.dataset.load })));
}
