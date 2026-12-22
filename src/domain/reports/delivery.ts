/**
 * Delivery performance (ARCHITECTURE_PLAN §7 PHASE 5): a delivery is on time when
 * `actual_delivery_at <= delivery_at + DELIVERY_GRACE_MINUTES`. The flag itself is
 * computed by the `report_delivery_performance` RPC with this grace; the summaries
 * below only count those flags. Pure.
 */

/** Grace after the delivery appointment (minutes). Configurable constant — verify with Operations. */
export const DELIVERY_GRACE_MINUTES = 15;

export type DeliveryLoad = {
  loadId: string;
  loadNumber: string;
  brokerName: string;
  driverId: string | null;
  driverLabel: string | null;
  deliveryAt: string;
  actualDeliveryAt: string;
  minutesLate: number;
  onTime: boolean;
};

export type DeliveryTally = {
  loads: number;
  onTime: number;
  late: number;
  /** Percent (0–100, one decimal); null without loads. */
  onTimePct: number | null;
};

export type DriverDeliveryTally = DeliveryTally & { driverId: string | null; driverLabel: string };

function pct(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;
}

function tally(loads: readonly DeliveryLoad[]): DeliveryTally {
  const onTime = loads.filter((l) => l.onTime).length;
  return { loads: loads.length, onTime, late: loads.length - onTime, onTimePct: pct(onTime, loads.length) };
}

export const UNASSIGNED_DRIVER_LABEL = "No driver recorded";

/** Overall and per-driver tallies (drivers by most loads, then name) and the late loads (latest first). */
export function summarizeDeliveries(loads: readonly DeliveryLoad[]): {
  overall: DeliveryTally;
  byDriver: DriverDeliveryTally[];
  late: DeliveryLoad[];
} {
  const groups = new Map<string, DeliveryLoad[]>();
  for (const l of loads) {
    const key = l.driverId ?? "";
    const list = groups.get(key);
    if (list) list.push(l);
    else groups.set(key, [l]);
  }
  const byDriver = [...groups.values()]
    .map((list) => ({
      driverId: list[0]!.driverId,
      driverLabel: list[0]!.driverLabel ?? UNASSIGNED_DRIVER_LABEL,
      ...tally(list),
    }))
    .sort((a, b) => b.loads - a.loads || a.driverLabel.localeCompare(b.driverLabel));
  const late = loads
    .filter((l) => !l.onTime)
    .sort((a, b) => b.actualDeliveryAt.localeCompare(a.actualDeliveryAt) || a.loadNumber.localeCompare(b.loadNumber));
  return { overall: tally(loads), byDriver, late };
}
