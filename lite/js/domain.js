// Domain helpers shared by views: expirations, assignments, loads, names.
import { list, get, settings } from "./store.js";
import { daysUntil } from "./util.js";
import { t } from "./i18n.js";

export const LOAD_FLOW = ["available", "assigned", "dispatched", "picked_up", "in_transit", "delivered"];
export const DOC_TYPES = ["bol", "pod", "rate_confirmation", "cdl", "medical_card", "insurance", "inspection_report", "registration", "other"];
export const TRAILER_TYPES = ["dry_van", "reefer", "flatbed", "step_deck", "tanker", "container", "other"];
export const EQUIP_STATUS = ["active", "in_shop", "out_of_service", "retired"];
export const EMPLOY_STATUS = ["active", "on_leave", "inactive", "terminated"];
export const DOC_MIME = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export const driverName = (id) => get("drivers", id)?.fullName || (id ? t("common.unknown") : "—");
export const truckName = (id) => get("trucks", id)?.unitNumber || (id ? t("common.unknown") : "—");
export const trailerName = (id) => get("trailers", id)?.unitNumber || (id ? t("common.unknown") : "—");

export const activeDrivers = () => list("drivers").filter((d) => d.status !== "terminated").sort(byName);
export const byName = (a, b) => (a.fullName || "").localeCompare(b.fullName || "");
export const byUnit = (a, b) => (a.unitNumber || "").localeCompare(b.unitNumber || "", undefined, { numeric: true });

/** Current assignment (no end date) for a driver, truck or trailer. */
export function currentAssignment({ driverId, truckId, trailerId }) {
  return list("assignments").find((a) => !a.endedAt && ((driverId && a.driverId === driverId) || (truckId && a.truckId === truckId) || (trailerId && a.trailerId === trailerId)));
}

export function expiryState(ymd) {
  const d = daysUntil(ymd);
  if (d === null) return null;
  if (d < 0) return "expired";
  if (d <= settings().expiryDays) return "expiring";
  return "valid";
}

/** Every dated item that is expired or expiring soon, soonest first. */
export function expirations() {
  const out = [];
  const push = (kind, label, ymd, owner, route) => {
    const st = expiryState(ymd);
    if (st === "expired" || st === "expiring") out.push({ kind, label, ymd, owner, state: st, days: daysUntil(ymd), route });
  };
  for (const d of list("drivers")) {
    if (d.status === "terminated") continue;
    push("cdl", t("exp.cdl"), d.cdlExpiresOn, d.fullName, "drivers");
    push("medical", t("exp.medical"), d.medicalExpiresOn, d.fullName, "drivers");
  }
  for (const v of [...list("trucks").map((x) => ({ ...x, k: "truck" })), ...list("trailers").map((x) => ({ ...x, k: "trailer" }))]) {
    if (v.status === "retired") continue;
    const who = `${t(`fleet.${v.k}`)} ${v.unitNumber}`;
    push("registration", t("exp.registration"), v.registrationExpiresOn, who, "fleet");
    push("inspection", t("exp.inspection"), v.inspectionDueOn, who, "fleet");
  }
  for (const doc of list("documents")) push("document", `${t(`docs.type.${doc.type}`)}: ${doc.title || ""}`, doc.expiresOn, linkedLabel(doc.linkedType, doc.linkedId), "documents");
  return out.sort((a, b) => a.days - b.days);
}

export function linkedLabel(type, id) {
  if (!type || !id) return "—";
  if (type === "driver") return driverName(id);
  if (type === "truck") return `${t("fleet.truck")} ${truckName(id)}`;
  if (type === "trailer") return `${t("fleet.trailer")} ${trailerName(id)}`;
  if (type === "load") return `${t("loads.load")} ${get("loads", id)?.loadNumber || "?"}`;
  return "—";
}

export function nextLoadNumber() {
  let max = 0;
  for (const l of list("loads")) {
    const m = /(\d+)$/.exec(l.loadNumber || "");
    if (m) max = Math.max(max, +m[1]);
  }
  return `TP-${String(max + 1).padStart(6, "0")}`;
}

export const activeLoads = () => list("loads").filter((l) => !["delivered", "cancelled"].includes(l.status));
export const loadMiles = (l) => (Number(l.miles) || 0);
export const rpm = (l) => (loadMiles(l) > 0 ? (Number(l.rate) || 0) / loadMiles(l) : null);
export const rpmAllIn = (l) => { const m = loadMiles(l) + (Number(l.deadheadMiles) || 0); return m > 0 ? (Number(l.rate) || 0) / m : null; };
