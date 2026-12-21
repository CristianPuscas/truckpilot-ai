import { formatCalendarDate } from "@/domain/format/datetime";
import { daysBetween, expiryState, TRAILER_TYPE_LABELS } from "@/lib/validation/fleet";
import type { CurrentDriver, EquipmentRow, FleetContext } from "@/lib/validation/fleet";

import type { ComplianceDate, FleetTableRow } from "./types";

/**
 * Pure mappers from query rows to the serializable view models the client
 * components render. Expiry state is computed here (server) from the company
 * timezone's "today", matching v_compliance_expirations.
 */

export function toComplianceDate(date: string | null, ctx: Pick<FleetContext, "today" | "alertDays">): ComplianceDate {
  if (!date) return { date: null, label: null, state: null, daysRemaining: null };
  return {
    date,
    label: formatCalendarDate(date, "long"),
    state: expiryState(date, ctx.today, ctx.alertDays),
    daysRemaining: daysBetween(ctx.today, date),
  };
}

export function toFleetTableRow(
  row: EquipmentRow & { currentDrivers: CurrentDriver[] },
  ctx: Pick<FleetContext, "today" | "alertDays">,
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
