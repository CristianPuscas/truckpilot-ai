import type { EmploymentStatus } from "@/lib/validation/drivers";

/** Client-safe shapes passed from server pages to driver components. */

export type DispatcherChoice = { id: string; fullName: string; isActive: boolean };

/** What the create/edit dialog needs to pre-fill. */
export type DriverFormDriver = {
  id: string;
  fullName: string;
  driverCode: string;
  phone: string | null;
  email: string | null;
  cdlNumber: string;
  cdlState: string;
  cdlClass: string | null;
  cdlExpiresOn: string;
  medicalCardExpiresOn: string | null;
  homeState: string | null;
  timezone: string;
  employmentStatus: EmploymentStatus;
  hireDate: string | null;
  terminationDate: string | null;
  dispatcherId: string | null;
  notes: string | null;
};

/** Row shown in the Drivers table. */
export type DriverTableRow = DriverFormDriver & {
  dispatcherName: string | null;
  truckId: string | null;
  truckUnit: string | null;
  trailerId: string | null;
  trailerUnit: string | null;
  coDriverName: string | null;
  assignmentRole: "primary" | "co_driver" | null;
  activityState: string;
  availability: string;
  statusSinceLabel: string | null;
  activeLoadNumber: string | null;
};

export type DriverPermissions = {
  canWrite: boolean;
  canDelete: boolean;
  canAssign: boolean;
};

export type ComplianceThresholds = {
  today: string;
  cdlAlertDays: number;
  docAlertDays: number;
};

// ---------------------------------------------------------------------------
// View models produced by src/server/queries/drivers.ts
// ---------------------------------------------------------------------------
export type DriverRow = {
  id: string;
  driverCode: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  cdlNumber: string;
  cdlState: string;
  cdlClass: string | null;
  cdlExpiresOn: string;
  medicalCardExpiresOn: string | null;
  employmentStatus: EmploymentStatus;
  hireDate: string | null;
  terminationDate: string | null;
  timezone: string;
  homeState: string | null;
  dispatcherId: string | null;
  dispatcherName: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  assignmentId: string | null;
  assignmentRole: "primary" | "co_driver" | null;
  truckId: string | null;
  truckUnit: string | null;
  trailerId: string | null;
  trailerUnit: string | null;
  coDriverId: string | null;
  coDriverName: string | null;
  currentStatus: string | null;
  statusSince: string | null;
  activityState: string;
  availability: string;
  activeLoadId: string | null;
  activeLoadNumber: string | null;
};

export type AssignmentHistoryRow = {
  id: string;
  /** Role of THIS driver on the row. */
  role: "primary" | "co_driver";
  truckId: string | null;
  truckUnit: string | null;
  trailerId: string | null;
  trailerUnit: string | null;
  partnerId: string | null;
  partnerName: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  notes: string | null;
  createdByName: string | null;
};

export type EquipmentOption = {
  id: string;
  label: string;
  detail: string | null;
  status: string;
  /** Name of the OTHER driver currently holding it (not selectable). */
  heldBy: string | null;
  /** Retired / out of service: not assignable. */
  blocked: boolean;
};

export type CoDriverOption = { id: string; label: string; detail: string; unavailableReason: string | null };

export type AssignmentOptions = {
  trucks: EquipmentOption[];
  trailers: EquipmentOption[];
  coDrivers: CoDriverOption[];
};

export type AuditEntry = {
  id: number;
  occurredAt: string;
  actorName: string | null;
  actorRole: string | null;
  action: string;
  tableName: string | null;
  changes: Array<{ field: string; from: unknown; to: unknown }>;
  context: Record<string, unknown>;
  newData: Record<string, unknown> | null;
  oldData: Record<string, unknown> | null;
};

