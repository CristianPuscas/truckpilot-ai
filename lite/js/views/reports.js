// Reports for a date range: driver activity (engine recap rows), miles & revenue per mile,
// on-time delivery. CSV export through the `downloads` capability.
import { esc, DAY, todayLocal, addDaysYmd, dayStartEpoch, toCsv } from "../util.js";
import { t, dur, hmm, money, num, pct, fdate, fdt } from "../i18n.js";
import { list, settings, loadDutyMonth } from "../store.js";
import { runEngine, inputFor, driverTz } from "../hos.js";
import { toast, badge } from "../ui.js";
import { driverName, byName, rpm, rpmAllIn } from "../domain.js";

const MAX_DAYS = 92;

/** Per-day recap rows from the engine for a carrier-day range (the engine is run at several `now`s). */
function recapRange(driver, from, to) {
  const s = settings();
  const tz = driverTz(driver);
  const rows = new Map();
  let evalNow = Math.min(dayStartEpoch(addDaysYmd(to, 1), s.dayStart, tz) - 1, Date.now());
  for (let guard = 0; guard < 20; guard++) {
    if (evalNow < dayStartEpoch(from, s.dayStart, tz)) break;
    const r = runEngine(inputFor(driver.id, evalNow));
    let earliest = null;
    for (const x of r.cycle.recap) {
      if (x.date >= from && x.date <= to && !rows.has(x.date)) rows.set(x.date, x);
      if (!earliest || x.date < earliest) earliest = x.date;
    }
    if (!earliest || earliest <= from) break;
    evalNow = dayStartEpoch(earliest, s.dayStart, tz) - 1;
  }
  return [...rows.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export function render(main, app, ui) {
  ui.rTo ||= todayLocal();
  ui.rFrom ||= addDaysYmd(ui.rTo, -29);
  let from = ui.rFrom, to = ui.rTo;
  let note = "";
  if (from > to) [from, to] = [to, from];
  if ((Date.parse(to) - Date.parse(from)) / DAY > MAX_DAYS - 1) { from = addDaysYmd(to, -(MAX_DAYS - 1)); note = t("reports.capped", { n: MAX_DAYS }); }
  const tzC = settings().timezone;
  const startMs = dayStartEpoch(from, "00:00", tzC), endMs = dayStartEpoch(addDaysYmd(to, 1), "00:00", tzC);
  const drivers = list("drivers").filter((d) => d.status !== "terminated" || true).sort(byName);
  for (const d of drivers) for (let m = startMs - 20 * DAY; m <= endMs; m += 25 * DAY) loadDutyMonth(d.id, new Date(m).toISOString().slice(0, 7));

  // 1. Driver activity
  const act = drivers.map((d) => {
    const rows = recapRange(d, from, to);
    const sum = (k) => rows.reduce((a, x) => a + x[k], 0);
    return { d, rows, drive: sum("driveMin"), on: sum("onDutyNotDrivingMin"), off: sum("offDutyMin"), sb: sum("sleeperMin"), pc: sum("personalConveyanceMin"), ym: sum("yardMoveMin"), days: rows.filter((x) => x.onDutyTotalMin > 0).length };
  }).filter((x) => x.rows.length);
  const maxOn = Math.max(1, ...act.map((x) => x.drive + x.on));

  // 2/3. Loads delivered in range (by actual delivery time, else appointment)
  const delivered = list("loads").filter((l) => l.status === "delivered").filter((l) => { const at = l.actualDeliveryAt || l.deliveryAt; return at >= startMs && at < endMs; });
  const byDriver = new Map();
  for (const l of delivered) {
    const k = l.driverId || "";
    const x = byDriver.get(k) || { k, loads: 0, miles: 0, dead: 0, rev: 0, onTime: 0 };
    x.loads++; x.miles += Number(l.miles) || 0; x.dead += Number(l.deadheadMiles) || 0; x.rev += Number(l.rate) || 0;
    if (l.actualDeliveryAt && l.actualDeliveryAt <= l.deliveryAt) x.onTime++;
    byDriver.set(k, x);
  }
  const money1 = [...byDriver.values()].sort((a, b) => b.rev - a.rev);
  const tot = money1.reduce((a, x) => ({ loads: a.loads + x.loads, miles: a.miles + x.miles, dead: a.dead + x.dead, rev: a.rev + x.rev, onTime: a.onTime + x.onTime }), { loads: 0, miles: 0, dead: 0, rev: 0, onTime: 0 });
  const late = delivered.filter((l) => !l.actualDeliveryAt || l.actualDeliveryAt > l.deliveryAt);
  const maxRev = Math.max(1, ...money1.map((x) => x.rev));
  const canCsv = !!app.caps.downloads;

  main.innerHTML = `<div class="toolbar">
    <label class="fld inline"><span>${esc(t("reports.from"))}</span><input type="date" id="r-from" value="${esc(ui.rFrom)}" max="${esc(todayLocal())}"></label>
    <label class="fld inline"><span>${esc(t("reports.to"))}</span><input type="date" id="r-to" value="${esc(ui.rTo)}" max="${esc(todayLocal())}"></label>
    <div class="row">${[7, 30, 90].map((n) => `<button class="btn small" data-preset="${n}">${esc(t("reports.lastDays", { count: n }))}</button>`).join("")}</div></div>
  ${note ? `<p class="warnline">${esc(note)}</p>` : ""}
  <section class="kpis">
    <div class="kpi"><span>${esc(t("reports.revenue"))}</span><b>${esc(money(tot.rev))}</b><small>${esc(t("reports.loadsN", { count: tot.loads }))}</small></div>
    <div class="kpi"><span>${esc(t("reports.loadedMiles"))}</span><b>${esc(num(tot.miles))}</b><small>${esc(t("reports.deadheadN", { n: num(tot.dead) }))}</small></div>
    <div class="kpi"><span>${esc(t("loads.rpm"))}</span><b>${tot.miles ? esc(money(tot.rev / tot.miles)) : "—"}</b><small>${esc(t("loads.rpmAll"))}: ${tot.miles + tot.dead ? esc(money(tot.rev / (tot.miles + tot.dead))) : "—"}</small></div>
    <div class="kpi ${tot.loads && tot.onTime / tot.loads < 0.9 ? "warn" : ""}"><span>${esc(t("reports.onTime"))}</span><b>${tot.loads ? esc(pct(tot.onTime / tot.loads)) : "—"}</b><small>${esc(t("reports.onTimeN", { a: tot.onTime, b: tot.loads }))}</small></div>
  </section>

  <section class="card"><div class="card-head"><h2>${esc(t("reports.activity"))}</h2>${canCsv ? `<button class="btn small" data-csv="activity">CSV</button>` : ""}</div>
    <p class="muted small">${esc(t("reports.activityNote"))}</p>
    ${act.length ? `<ul class="blist">${act.map((x) => { const dp = (x.drive / maxOn) * 100, op = (x.on / maxOn) * 100; return `<li><span class="bl-name"><b>${esc(x.d.fullName)}</b><small>${esc(t("reports.workDays", { count: x.days }))}</small></span><span class="rbar"><i class="d" style="width:${dp.toFixed(2)}%"></i><i class="on" style="width:${op.toFixed(2)}%"></i></span><span class="rnum"><b>${esc(hmm(x.drive + x.on))}</b><small>D ${esc(hmm(x.drive))} · ON ${esc(hmm(x.on))} · SB ${esc(hmm(x.sb))}</small></span></li>`; }).join("")}</ul>` : `<p class="muted pad">${esc(t("reports.noActivity"))}</p>`}
    <p class="disc-inline small">${esc(t("hos.disclaimer"))}</p>
  </section>

  <section class="card"><div class="card-head"><h2>${esc(t("reports.milesRevenue"))}</h2>${canCsv ? `<button class="btn small" data-csv="revenue">CSV</button>` : ""}</div>
    ${money1.length ? `<ul class="blist">${money1.map((x) => `<li><span class="bl-name"><b>${esc(x.k ? driverName(x.k) : t("reports.unassigned"))}</b><small>${esc(t("reports.loadsN", { count: x.loads }))} · ${esc(num(x.miles))} mi</small></span><span class="rbar"><i class="rev" style="width:${((x.rev / maxRev) * 100).toFixed(2)}%"></i></span><span class="rnum"><b>${esc(money(x.rev))}</b><small>${x.miles ? esc(money(x.rev / x.miles)) + "/mi" : "—"}</small></span></li>`).join("")}</ul>` : `<p class="muted pad">${esc(t("reports.noDelivered"))}</p>`}
  </section>

  <section class="card"><div class="card-head"><h2>${esc(t("reports.delivery"))}</h2>${canCsv ? `<button class="btn small" data-csv="delivery">CSV</button>` : ""}</div>
    ${late.length ? `<div class="scroll"><table class="tbl stack"><thead><tr><th>${esc(t("loads.number"))}</th><th>${esc(t("loads.driver"))}</th><th>${esc(t("reports.appointment"))}</th><th>${esc(t("reports.actualDel"))}</th><th>${esc(t("reports.lateBy"))}</th></tr></thead><tbody>
    ${late.map((l) => `<tr><td><b>${esc(l.loadNumber)}</b></td><td>${esc(driverName(l.driverId))}</td><td>${esc(fdt(l.deliveryAt, tzC))}</td><td>${l.actualDeliveryAt ? esc(fdt(l.actualDeliveryAt, tzC)) : badge(t("reports.noActual"), "warning")}</td><td>${l.actualDeliveryAt ? esc(dur((l.actualDeliveryAt - l.deliveryAt) / 60000)) : "—"}</td></tr>`).join("")}</tbody></table></div>` : `<p class="okline">${esc(delivered.length ? t("reports.allOnTime") : t("reports.noDelivered"))}</p>`}
  </section>`;

  main.querySelector("#r-from").onchange = (e) => { ui.rFrom = e.target.value; app.rerender(); };
  main.querySelector("#r-to").onchange = (e) => { ui.rTo = e.target.value; app.rerender(); };
  main.querySelectorAll("[data-preset]").forEach((b) => (b.onclick = () => { ui.rTo = todayLocal(); ui.rFrom = addDaysYmd(ui.rTo, -(+b.dataset.preset - 1)); app.rerender(); }));
  main.querySelectorAll("[data-csv]").forEach((b) => (b.onclick = async () => {
    let rows, name;
    if (b.dataset.csv === "activity") {
      name = `driver-activity_${from}_${to}.csv`;
      rows = [[t("csv.driver"), t("csv.date"), t("csv.drive"), t("csv.on"), t("csv.off"), t("csv.sb"), t("csv.pc"), t("csv.ym"), t("csv.onTotal"), t("csv.coverage")]];
      for (const x of act) for (const r of x.rows) rows.push([x.d.fullName, r.date, hmm(r.driveMin), hmm(r.onDutyNotDrivingMin), hmm(r.offDutyMin), hmm(r.sleeperMin), hmm(r.personalConveyanceMin), hmm(r.yardMoveMin), hmm(r.onDutyTotalMin), r.coverage]);
      rows.push([]); rows.push([t("hos.disclaimer")]);
    } else if (b.dataset.csv === "revenue") {
      name = `miles-revenue_${from}_${to}.csv`;
      rows = [[t("csv.load"), t("csv.driver"), t("csv.delivered"), t("csv.miles"), t("csv.deadhead"), t("csv.revenue"), t("csv.rpm"), t("csv.rpmAll")]];
      for (const l of delivered) rows.push([l.loadNumber, driverName(l.driverId), fdt(l.actualDeliveryAt || l.deliveryAt, tzC, true), l.miles ?? "", l.deadheadMiles ?? "", (Number(l.rate) || 0).toFixed(2), rpm(l)?.toFixed(2) ?? "", rpmAllIn(l)?.toFixed(2) ?? ""]);
    } else {
      name = `on-time-delivery_${from}_${to}.csv`;
      rows = [[t("csv.load"), t("csv.driver"), t("csv.appointment"), t("csv.actual"), t("csv.onTime")]];
      for (const l of delivered) rows.push([l.loadNumber, driverName(l.driverId), fdt(l.deliveryAt, tzC, true), l.actualDeliveryAt ? fdt(l.actualDeliveryAt, tzC, true) : "", l.actualDeliveryAt && l.actualDeliveryAt <= l.deliveryAt ? t("common.yes") : t("common.no")]);
    }
    await app.download(name, toCsv(rows));
  }));
}
