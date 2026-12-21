import { expiryState } from "@/domain/compliance/expiry";
import { formatCalendarDate, formatInTz } from "@/domain/format/datetime";
import { TRAILER_TYPE_LABELS } from "@/lib/validation/fleet";
import type { CurrentDriver, EquipmentBase, EquipmentRow, FleetContext } from "@/lib/validation/fleet";

import type { ComplianceDate, FleetTableRow, StatusChangeView } from "./types";

/**
 * Pure mappers from query rows to the serializable view models the client
 * components render. Expiry state is computed here (server) from the company
 * timezone's "today", matching v_compliance_expirations.
 */

export function toComplianceDate(date: string | null, ctx: Pick<FleetContext, "today" | "alertDays">): ComplianceDate {
  const info = expiryState(date, ctx.today, ctx.alertDays);
  if (!date || !info) return { date: null, label: null, state: null, daysRemaining: null };
  return {
    date,
    label: formatCalendarDate(date, "long"),
    state: info.state,
    daysRemaining: info.daysRemaining,
  };
}

/** Latest status reason + when (formatted in the company timezone), or null. */
export function toStatusChange(
  e: Pick<EquipmentBase, "statusReason" | "statusChangedAt">,
  timeZone: string,
): StatusChangeView | null {
  if (!e.statusReason) return null;
  let changedAtLabel: string | null = null;
  if (e.statusChangedAt) {
    try {
      changedAtLabel = formatInTz(e.statusChangedAt, timeZone, "datetime");
    } catch {
      changedAtLabel = null;
    }
  }
  return { reason: e.statusReason, changedAtLabel };
}

export function toFleetTableRow(
  row: EquipmentRow & { currentDrivers: CurrentDriver[] },
  ctx: Pick<FleetContext, "today" | "alertDays" | "timeZone">,
): FleetTableRow {
  return {
    id: row.id,
    kind: row.kind,
    unitNumber: row.unitNumber,
    vin: row.vin,
    make: row.make,
    model: row.model,
    modelYear: row.modelYear,
    licensePlate: row.licensePlate,
    plateState: row.plateState,
    annualInspectionDueOn: row.annualInspectionDueOn,
    registrationExpiresOn: row.registrationExpiresOn,
    notes: row.notes,
    status: row.status,
    statusChange: toStatusChange(row, ctx.timeZone),
    ...(row.kind === "truck"
      ? { odometerMiles: row.odometerMiles, eldDeviceSerial: row.eldDeviceSerial, typeLabel: "Tractor" }
      : { trailerType: row.trailerType, lengthFt: row.lengthFt, typeLabel: TRAILER_TYPE_LABELS[row.trailerType] }),
    currentDrivers: row.currentDrivers.map((d) => ({
      driverId: d.driverId,
      fullName: d.fullName,
      driverCode: d.driverCode,
      role: d.role,
      pairedUnit: d.pairedUnit,
      pairedId: d.pairedId,
    })),
    inspection: toComplianceDate(row.annualInspectionDueOn, ctx),
    registration: toComplianceDate(row.registrationExpiresOn, ctx),
  };
}
