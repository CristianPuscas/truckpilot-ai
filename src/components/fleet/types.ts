import type { ExpiryState } from "@/domain/compliance/expiry";
import type { EquipmentStatus, TrailerType } from "@/lib/validation/fleet";

/** Values a create/edit dialog starts from (edit: the current row). Serializable. */
export type EquipmentFormDefaults = {
  unitNumber: string;
  vin: string | null;
  make: string | null;
  model: string | null;
  modelYear: number | null;
  licensePlate: string | null;
  plateState: string | null;
  annualInspectionDueOn: string | null;
  registrationExpiresOn: string | null;
  notes: string | null;
  odometerMiles?: number | null;
  eldDeviceSerial?: string | null;
  trailerType?: TrailerType;
  lengthFt?: number | null;
  status?: EquipmentStatus;
};

/** One compliance date, pre-computed on the server (company timezone). */
export type ComplianceDate = {
  date: string | null;
  label: string | null;
  state: ExpiryState | null;
  daysRemaining: number | null;
};

export type CurrentDriverView = {
  driverId: string;
  fullName: string;
  driverCode: string;
  role: "primary" | "co_driver";
  pairedUnit: string | null;
  pairedId: string | null;
};

/** Latest status change reason, pre-formatted on the server (company timezone). */
export type StatusChangeView = {
  reason: string;
  /** e.g. "Dec 21, 2026, 9:05 AM"; null when the time is unknown. */
  changedAtLabel: string | null;
};

/** Row shape the fleet tables render (serializable; built in the page). */
export type FleetTableRow = EquipmentFormDefaults & {
  id: string;
  kind: "truck" | "trailer";
  status: EquipmentStatus;
  statusChange: StatusChangeView | null;
  typeLabel: string;
  currentDrivers: CurrentDriverView[];
  inspection: ComplianceDate;
  registration: ComplianceDate;
};
