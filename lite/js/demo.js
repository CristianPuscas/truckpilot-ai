// DEMO data: fictitious names (Demo Driver Alpha…), 555 phone numbers. Loaded only when the owner
// presses "Load demo data"; every record carries demo:true so "Delete demo data" removes exactly these.
import { save, remove, writeDutyDoc, readAll, list, settings } from "./store.js";
import { newId, HOUR, MIN, DAY, addDaysYmd, todayLocal, zonedToEpoch, partsIn, sleep } from "./util.js";

const S = { OFF: "off_duty", SB: "sleeper_berth", D: "driving", ON: "on_duty_not_driving", PC: "off_duty", YM: "on_duty_not_driving" };

function buildLog(endAt, items) {
  // items: [code, hours]; the last item is ongoing at `endAt` (its hours = how long so far)
  const total = items.reduce((a, [, h]) => a + h, 0);
  let t0 = endAt - total * HOUR;
  t0 = Math.floor(t0 / MIN) * MIN;
  const out = [];
  let tt = t0;
  for (const [code, h] of items) {
    out.push({ status: S[code], startedAt: tt, special: code === "PC" ? "personal_conveyance" : code === "YM" ? "yard_move" : "none" });
    tt += Math.round(h * 60) * MIN;
  }
  return out;
}

const day = (driveA, driveB, extra = []) => [["ON", 0.5], ["D", driveA], ["OFF", 0.5], ["D", driveB], ["ON", 0.75], ...extra];

export async function loadDemo(progress) {
  const now = Date.now();
  const tz = settings().timezone || "America/Chicago";
  const ymd = todayLocal();
  const plusDays = (n) => addDaysYmd(ymd, n);
  const ids = { a: newId("dr"), b: newId("dr"), c: newId("dr"), t1: newId("tr"), t2: newId("tr"), t3: newId("tr"), r1: newId("tl"), r2: newId("tl") };
  const demo = { demo: true };
  const jobs = [];
  jobs.push(() => save("drivers", { id: ids.a, ...demo, fullName: "Demo Driver Alpha", driverCode: "DEMO-A", phone: "(555) 010-1001", email: "", status: "active", hireDate: plusDays(-700), cdlNumber: "D0000001", cdlState: "TX", cdlClass: "A", cdlExpiresOn: plusDays(400), medicalExpiresOn: plusDays(21), timezone: tz, notes: "" }));
  jobs.push(() => save("drivers", { id: ids.b, ...demo, fullName: "Demo Driver Bravo", driverCode: "DEMO-B", phone: "(555) 010-1002", email: "", status: "active", hireDate: plusDays(-300), cdlNumber: "D0000002", cdlState: "OK", cdlClass: "A", cdlExpiresOn: plusDays(-3), medicalExpiresOn: plusDays(200), timezone: tz, notes: "" }));
  jobs.push(() => save("drivers", { id: ids.c, ...demo, fullName: "Demo Driver Charlie", driverCode: "DEMO-C", phone: "(555) 010-1003", email: "", status: "active", hireDate: plusDays(-90), cdlNumber: "D0000003", cdlState: "AR", cdlClass: "A", cdlExpiresOn: plusDays(900), medicalExpiresOn: plusDays(500), timezone: tz, notes: "" }));
  jobs.push(() => save("trucks", { id: ids.t1, ...demo, unitNumber: "DEMO-101", status: "active", vin: "", make: "Freightliner", model: "Cascadia", year: 2022, plate: "DEMO101", plateState: "TX", odometer: 312400, registrationExpiresOn: plusDays(120), inspectionDueOn: plusDays(12), notes: "" }));
  jobs.push(() => save("trucks", { id: ids.t2, ...demo, unitNumber: "DEMO-102", status: "active", vin: "", make: "Volvo", model: "VNL 760", year: 2021, plate: "DEMO102", plateState: "TX", odometer: 401250, registrationExpiresOn: plusDays(260), inspectionDueOn: plusDays(180), notes: "" }));
  jobs.push(() => save("trucks", { id: ids.t3, ...demo, unitNumber: "DEMO-103", status: "in_shop", vin: "", make: "Kenworth", model: "T680", year: 2020, plate: "DEMO103", plateState: "OK", odometer: 520900, registrationExpiresOn: plusDays(-5), inspectionDueOn: plusDays(60), notes: "" }));
  jobs.push(() => save("trailers", { id: ids.r1, ...demo, unitNumber: "DEMO-T1", status: "active", trailerType: "dry_van", lengthFt: 53, vin: "", make: "Wabash", model: "DuraPlate", year: 2021, plate: "DEMOT1", plateState: "TX", registrationExpiresOn: plusDays(300), inspectionDueOn: plusDays(25), notes: "" }));
  jobs.push(() => save("trailers", { id: ids.r2, ...demo, unitNumber: "DEMO-T2", status: "active", trailerType: "reefer", lengthFt: 53, vin: "", make: "Utility", model: "3000R", year: 2022, plate: "DEMOT2", plateState: "TX", registrationExpiresOn: plusDays(200), inspectionDueOn: plusDays(140), notes: "" }));
  jobs.push(() => save("assignments", { ...demo, driverId: ids.a, truckId: ids.t1, trailerId: ids.r1, startedOn: plusDays(-60), endedAt: null, note: "" }));
  jobs.push(() => save("assignments", { ...demo, driverId: ids.b, truckId: ids.t2, trailerId: ids.r2, startedOn: plusDays(-30), endedAt: null, note: "" }));

  // Duty logs: ~10 days each, ending now.
  const rest = (h) => [["OFF", h]];
  const alpha = buildLog(now, [
    ["OFF", 36], ...day(5, 4.5), ...rest(13.25), ...day(5.5, 4), ...rest(12.75), ...day(4.5, 5), ...rest(13), ["YM", 0.25], ...day(5, 3.5), ...rest(13.5),
    ...day(5, 4.5), ...rest(12.5), ...day(4, 4), ...rest(14), ["ON", 0.5], ["D", 3.25],
  ]);
  const bravo = buildLog(now, [
    ["OFF", 30], ...day(5, 4), ...rest(13), ["ON", 0.5], ["D", 6], ["OFF", 0.5], ["D", 5.5], ["ON", 0.5], ["OFF", 11], ...day(5, 4.5), ["SB", 8], ["D", 2], ["OFF", 2.5],
    ...day(4.5, 4), ["PC", 0.5], ...rest(12), ...day(5, 4), ["OFF", 6.5],
  ]);
  const charlie = buildLog(now, [
    ["OFF", 40], ...day(5.5, 5), ...rest(10.5), ...day(5.5, 5), ...rest(10.25), ...day(5.5, 5), ...rest(10.5), ...day(5, 5), ...rest(10.25),
    ...day(5.5, 5), ...rest(10.5), ...day(5.5, 4.5), ...rest(10.25), ["ON", 1], ["D", 4.5], ["ON", 0.75],
  ]);
  const logs = [[ids.a, alpha], [ids.b, bravo], [ids.c, charlie]];
  for (const [driverId, events] of logs) {
    const byMonth = new Map();
    let rec = now - 30 * DAY;
    for (const e of events) {
      const month = new Date(e.startedAt).toISOString().slice(0, 7);
      const r = { id: newId("ev"), kind: "status", status: e.status, startedAt: e.startedAt, special: e.special, adverse: false, note: "", origin: "manual", correction: null, supersedes: null, reason: "", recordedAt: (rec += MIN) };
      if (!byMonth.has(month)) byMonth.set(month, []);
      byMonth.get(month).push(r);
    }
    // one demo correction on Alpha: an edited event (original kept, shown dashed)
    if (driverId === ids.a) {
      const all = [...byMonth.values()].flat();
      const target = all[all.length - 6];
      if (target) {
        const m = new Date(target.startedAt).toISOString().slice(0, 7);
        byMonth.get(m).push({ ...target, id: newId("ev"), startedAt: target.startedAt + 15 * MIN, origin: "correction", correction: "edit", supersedes: target.id, reason: "DEMO: start time entered 15 minutes early", recordedAt: (rec += MIN) });
      }
    }
    for (const [month, evs] of byMonth) jobs.push(() => writeDutyDoc(`${driverId}_${month}`, { driverId, month, demo: true, events: evs, updatedAt: Date.now() }));
  }

  // Loads
  const at = (dOff, h) => { const p = partsIn(now + dOff * DAY, tz); return zonedToEpoch(p.y, p.mo, p.d, h, 0, tz); };
  const hist = (...st) => st.map(([s, d]) => ({ status: s, at: now + d * DAY, note: "" }));
  const n = nextNum();
  jobs.push(() => save("loads", { ...demo, loadNumber: n(), status: "in_transit", brokerName: "Demo Logistics LLC", brokerMc: "000000", brokerRef: "DEMO-7781", pickupFacility: "Demo Warehouse", pickupAddress: "100 Demo St", pickupCity: "Dallas", pickupState: "TX", pickupAt: at(-1, 8), deliveryFacility: "Demo DC", deliveryAddress: "200 Sample Ave", deliveryCity: "Memphis", deliveryState: "TN", deliveryAt: at(1, 9), actualPickupAt: at(-1, 8) + 20 * MIN, rate: 1850, miles: 452, deadheadMiles: 35, commodity: "Paper goods", weightLbs: 38000, equipmentType: "dry_van", driverId: ids.a, truckId: ids.t1, trailerId: ids.r1, instructions: "DEMO load", statusHistory: hist(["available", -3], ["assigned", -2.5], ["dispatched", -2], ["picked_up", -1], ["in_transit", -0.9]) }));
  jobs.push(() => save("loads", { ...demo, loadNumber: n(), status: "assigned", brokerName: "Sample Freight Co", brokerMc: "000001", brokerRef: "", pickupFacility: "", pickupAddress: "5 Example Rd", pickupCity: "Oklahoma City", pickupState: "OK", pickupAt: at(1, 7), deliveryFacility: "", deliveryAddress: "9 Placeholder Blvd", deliveryCity: "Denver", deliveryState: "CO", deliveryAt: at(2, 15), rate: 2300, miles: 680, deadheadMiles: 20, commodity: "Produce", weightLbs: 41000, equipmentType: "reefer", driverId: ids.b, truckId: ids.t2, trailerId: ids.r2, instructions: "", statusHistory: hist(["available", -1], ["assigned", -0.5]) }));
  jobs.push(() => save("loads", { ...demo, loadNumber: n(), status: "available", brokerName: "Demo Logistics LLC", brokerMc: "000000", brokerRef: "", pickupAddress: "1 Test Ln", pickupCity: "Little Rock", pickupState: "AR", pickupAt: at(2, 10), deliveryAddress: "2 Trial Way", deliveryCity: "Atlanta", deliveryState: "GA", deliveryAt: at(3, 16), rate: 1600, miles: 525, deadheadMiles: 0, commodity: "Building materials", weightLbs: 42000, equipmentType: "flatbed", driverId: null, truckId: null, trailerId: null, instructions: "", statusHistory: hist(["available", -0.2]) }));
  for (let i = 0; i < 6; i++) {
    const dOff = -3 - i * 3;
    const late = i === 2;
    jobs.push(() => save("loads", { ...demo, loadNumber: n(), status: "delivered", brokerName: i % 2 ? "Sample Freight Co" : "Demo Logistics LLC", brokerMc: "", brokerRef: "", pickupAddress: "Demo pickup", pickupCity: ["Houston", "Tulsa", "Austin", "Shreveport", "Wichita", "El Paso"][i], pickupState: ["TX", "OK", "TX", "LA", "KS", "TX"][i], pickupAt: at(dOff - 1, 8), deliveryAddress: "Demo delivery", deliveryCity: ["Nashville", "Kansas City", "Phoenix", "Birmingham", "Omaha", "Albuquerque"][i], deliveryState: ["TN", "MO", "AZ", "AL", "NE", "NM"][i], deliveryAt: at(dOff, 14), actualPickupAt: at(dOff - 1, 8) + 10 * MIN, actualDeliveryAt: at(dOff, 14) + (late ? 95 : -40) * MIN, rate: [2100, 1450, 2650, 1300, 1150, 1700][i], miles: [785, 250, 1010, 420, 300, 265][i], deadheadMiles: [40, 15, 60, 30, 0, 25][i], commodity: "DEMO freight", weightLbs: 35000, equipmentType: "dry_van", driverId: [ids.a, ids.b, ids.c][i % 3], truckId: [ids.t1, ids.t2, ids.t3][i % 3], trailerId: ids.r1, instructions: "", statusHistory: hist(["available", dOff - 2], ["assigned", dOff - 2], ["picked_up", dOff - 1], ["delivered", dOff]) }));
  }
  // Document metadata only (no file) so expiry badges show; real files are uploaded by the owner.
  jobs.push(() => save("documents", { ...demo, type: "medical_card", title: "DEMO medical card (no file)", fileName: "", assetId: null, contentType: null, sizeBytes: 0, linkedType: "driver", linkedId: ids.a, expiresOn: plusDays(21), notes: "" }));
  jobs.push(() => save("documents", { ...demo, type: "insurance", title: "DEMO insurance certificate (no file)", fileName: "", assetId: null, contentType: null, sizeBytes: 0, linkedType: "truck", linkedId: ids.t1, expiresOn: plusDays(9), notes: "" }));
  jobs.push(() => save("notes", { ...demo, linkedType: "driver", linkedId: ids.b, text: "DEMO note: CDL renewal appointment pending." }));

  let i = 0;
  for (const job of jobs) { await job(); progress?.(++i, jobs.length); await sleep(60); }
}

function nextNum() {
  let max = 0;
  for (const l of list("loads")) { const m = /(\d+)$/.exec(l.loadNumber || ""); if (m) max = Math.max(max, +m[1]); }
  return () => `TP-${String(++max).padStart(6, "0")}`;
}

export async function deleteDemo(progress) {
  const all = await readAll();
  const targets = [];
  for (const [c, docs] of Object.entries(all)) for (const d of docs) if (d.data?.demo === true) targets.push([c, d.id]);
  let i = 0;
  for (const [c, id] of targets) { await remove(c, id); progress?.(++i, targets.length); await sleep(40); }
  return targets.length;
}
