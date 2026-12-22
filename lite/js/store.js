// Data layer over the artifact `db` capability.
// One document per item (drivers, trucks, trailers, assignments, loads, documents, notes).
// Duty-status records are APPEND-ONLY and grouped per driver and UTC month in `duty/<driverId>_<YYYY-MM>`
// (an `events` array that only ever grows), because the database holds at most 25,000 documents:
// one document per duty event would fill it in about a year for 8 drivers.
import { newId, sleep, DAY } from "./util.js";

export const COLLECTIONS = ["settings", "drivers", "trucks", "trailers", "assignments", "duty", "loads", "documents", "notes"];
export const DUTY_LIVE_DAYS = 120; // months subscribed live; older months load on demand

export const DEFAULT_SETTINGS = Object.freeze({
  name: "",
  usdot: "",
  mc: "",
  timezone: "America/Chicago",
  cycle: "us_70_8",
  dayStart: "00:00",
  splitSleeper: true,
  restart34: true,
  adverse: false,
  shortHaul: false,
  bigDay: false,
  warnDrive: 60,
  warnShift: 60,
  warnBreak: 30,
  warnCycle: 120,
  planningMph: 50,
  expiryDays: 30,
});

export const state = {
  db: null,
  dbStatus: "connecting", // connecting | ready | slow | offline | error | readonly
  loaded: Object.fromEntries(COLLECTIONS.map((c) => [c, false])),
  settingsDoc: null,
  data: Object.fromEntries(COLLECTIONS.filter((c) => c !== "settings").map((c) => [c, new Map()])),
  olderDuty: new Map(), // docId -> data (months fetched on demand)
  version: 0,
  error: null,
};

const listeners = new Set();
export const onChange = (fn) => listeners.add(fn);
let notifyQueued = false;
function notify() {
  state.version++;
  if (notifyQueued) return;
  notifyQueued = true;
  queueMicrotask(() => { notifyQueued = false; listeners.forEach((fn) => fn()); });
}

export const allLoaded = () => COLLECTIONS.every((c) => state.loaded[c]);
export const settings = () => ({ ...DEFAULT_SETTINGS, ...(state.settingsDoc || {}) });
export const list = (c) => [...state.data[c].values()];
export const get = (c, id) => (id ? state.data[c].get(id) : undefined);

const utcMonth = (ms) => new Date(ms).toISOString().slice(0, 7);

let timer = null;
export function connect(db) {
  state.db = db;
  if (!db) { state.dbStatus = "offline"; notify(); return; }
  timer = setTimeout(() => {
    if (!allLoaded() && state.dbStatus === "connecting") { state.dbStatus = "slow"; notify(); }
  }, 10_000);
  const done = (c) => {
    if (state.loaded[c]) return;
    state.loaded[c] = true;
    if (allLoaded()) { clearTimeout(timer); if (state.dbStatus !== "error") state.dbStatus = "ready"; }
  };
  const fail = (c) => (e) => {
    state.error = e;
    state.loaded[c] = true;
    clearTimeout(timer);
    state.dbStatus = e?.code === "revoked" ? "offline" : "error";
    notify();
  };
  for (const c of COLLECTIONS) {
    let q = db.collection(c);
    if (c === "duty") q = q.where("month", ">=", utcMonth(Date.now() - DUTY_LIVE_DAYS * DAY));
    q.onSnapshot((snap) => {
      if (c === "settings") {
        const d = snap.docs.find((x) => x.id === "company");
        state.settingsDoc = d ? d.data() : null;
      } else {
        const m = state.data[c];
        for (const ch of snap.docChanges()) {
          if (ch.type === "removed") m.delete(ch.doc.id);
          else m.set(ch.doc.id, { ...ch.doc.data(), id: ch.doc.id });
        }
      }
      if (!snap.metadata.fromCache) done(c);
      notify();
    }, fail(c));
  }
}

// ---------- writes ----------
function needDb() {
  if (!state.db) throw Object.assign(new Error("db unavailable"), { code: "unavailable" });
  return state.db;
}
async function retry(fn) {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) {
      const code = e?.code;
      if (i < 1 && code === "unavailable") { await sleep(400 + Math.random() * 600); continue; }
      if (i < 3 && code === "resource_exhausted") { await sleep(2000 * (i + 1)); continue; }
      throw e;
    }
  }
}
const clean = (o) => {
  const out = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined && k !== "id") out[k] = v;
  return out;
};

export async function save(c, data) {
  const db = needDb();
  const id = data.id || newId(c.slice(0, 2));
  const now = Date.now();
  const prev = state.data[c]?.get(id);
  const body = clean({ ...data, createdAt: prev?.createdAt ?? data.createdAt ?? now, updatedAt: now });
  await retry(() => db.collection(c).doc(id).set(body));
  return id;
}
export async function remove(c, id) {
  const db = needDb();
  await retry(() => db.collection(c).doc(id).delete());
}
export async function saveSettings(patch) {
  const db = needDb();
  const body = clean({ ...settings(), ...patch, updatedAt: Date.now() });
  await retry(() => db.collection("settings").doc("company").set(body));
}

// ---------- duty records (append-only) ----------
/**
 * Record shape: {id, kind: "status"|"void", status, startedAt (epoch ms), special: "none"|"personal_conveyance"|"yard_move",
 * adverse, note, origin: "manual"|"correction", correction: null|"edit"|"insert"|"void", supersedes: null|id, reason, recordedAt}
 */
export function dutyDocs(driverId) {
  const out = [];
  for (const d of state.data.duty.values()) if (d.driverId === driverId) out.push(d);
  for (const [id, d] of state.olderDuty) if (d.driverId === driverId && !state.data.duty.has(id)) out.push(d);
  return out;
}
export function dutyRecords(driverId) {
  const recs = [];
  for (const d of dutyDocs(driverId)) for (const r of d.events || []) recs.push(r);
  recs.sort((a, b) => (a.recordedAt || 0) - (b.recordedAt || 0));
  return recs;
}
/** Effective view: status records not superseded by a later edit or void. */
export function effectiveRecords(driverId) {
  const recs = dutyRecords(driverId);
  const superseded = new Set(recs.filter((r) => r.supersedes).map((r) => r.supersedes));
  return recs.filter((r) => r.kind === "status" && !superseded.has(r.id)).sort((a, b) => a.startedAt - b.startedAt || a.recordedAt - b.recordedAt);
}
export function supersededRecords(driverId) {
  const recs = dutyRecords(driverId);
  const by = new Map(recs.filter((r) => r.supersedes).map((r) => [r.supersedes, r]));
  return recs.filter((r) => r.kind === "status" && by.has(r.id)).map((r) => ({ ...r, by: by.get(r.id) }));
}

export async function appendDuty(driverId, record, { demo = false } = {}) {
  const db = needDb();
  const month = utcMonth(record.startedAt);
  const docId = `${driverId}_${month}`;
  const ref = db.collection("duty").doc(docId);
  const rec = clean({ ...record, id: undefined });
  rec.id = record.id || newId("ev");
  rec.recordedAt = record.recordedAt ?? Date.now();
  await retry(async () => {
    const snap = await ref.get(); // fresh read: never append onto a stale copy
    const cur = snap.exists ? snap.data() : null;
    const events = [...(cur?.events || []), rec];
    const body = { driverId, month, demo: cur ? !!cur.demo : demo, events, updatedAt: Date.now() };
    if (JSON.stringify(body).length > 240_000) throw Object.assign(new Error("month document full"), { code: "quota_exceeded" });
    await ref.set(body);
  });
  return rec.id;
}
/** Write a document exactly as given (restore). */
export async function setDoc(c, id, body) {
  const db = needDb();
  await retry(() => db.collection(c).doc(id).set(body));
}
/** Write many records of one driver-month at once (demo data, restore). */
export async function writeDutyDoc(docId, body) {
  const db = needDb();
  await retry(() => db.collection("duty").doc(docId).set(body));
}

/** Fetch duty months that are not subscribed (history older than DUTY_LIVE_DAYS). */
export async function loadDutyMonth(driverId, month) {
  if (!state.db) return;
  const id = `${driverId}_${month}`;
  if (state.data.duty.has(id) || state.olderDuty.has(id)) return;
  try {
    const snap = await state.db.collection("duty").doc(id).get();
    state.olderDuty.set(id, snap.exists ? { ...snap.data(), id } : { driverId, month, events: [] });
    notify();
  } catch { /* shown as missing history */ }
}

/** Fresh read of whole collections (backup, restore checks). */
export async function readAll() {
  const db = needDb();
  const out = {};
  for (const c of COLLECTIONS) {
    const snap = await retry(() => db.collection(c).get());
    out[c] = snap.docs.map((d) => ({ id: d.id, data: d.data() }));
  }
  return out;
}
