import type { FeasibilityResult } from "@/domain/loads/feasibility";
import type { LoadStatus } from "@/domain/loads/status";

/** Shared, serializable shapes passed from the loads pages to client components. */

export type LoadRow = {
  id: string;
  loadNumber: string;
  status: LoadStatus;
  brokerName: string;
  brokerMc: string | null;
  brokerReference: string | null;
  pickupFacility: string | null;
  pickupAddress: string;
  pickupCity: string;
  pickupState: string;
  pickupPostalCode: string | null;
  pickupAt: string;
  pickupTimezone: string;
  deliveryFacility: string | null;
  deliveryAddress: string;
  deliveryCity: string;
  deliveryState: string;
  deliveryPostalCode: string | null;
  deliveryAt: string;
  deliveryTimezone: string;
  actualPickupAt: string | null;
  actualDeliveryAt: string | null;
  rateCents: number;
  miles: number | null;
  deadheadMiles: number | null;
  commodity: string | null;
  weightLbs: number | null;
  equipmentType: string | null;
  specialInstructions: string | null;
  cancelledReason: string | null;
  createdAt: string;
  updatedAt: string;
  assignmentId: string | null;
  driverId: string | null;
  driverName: string | null;
  driverCode: string | null;
  driverDispatcherId: string | null;
  coDriverId: string | null;
  coDriverName: string | null;
  truckId: string | null;
  truckUnit: string | null;
  trailerId: string | null;
  trailerUnit: string | null;
  assignedAt: string | null;
  ratePerMile: number | null;
  isOverdue: boolean;
};

export type LoadPermissions = {
  canWrite: boolean;
  canReopen: boolean;
};

export type LoadDriverChoice = {
  id: string;
  label: string;
  code: string;
  /** Current equipment from the driver's active driver_assignments row. */
  truckId: string | null;
  truckUnit: string | null;
  trailerId: string | null;
  trailerUnit: string | null;
  /** Co-driver when this driver is the primary of a team assignment. */
  coDriverId: string | null;
  availability: string;
  activeLoadNumber: string | null;
  isMine: boolean;
};

export type LoadEquipmentChoice = {
  id: string;
  label: string;
  detail: string | null;
  status: string;
  blocked: boolean;
};

export type LoadAssignOptions = {
  drivers: LoadDriverChoice[];
  trucks: LoadEquipmentChoice[];
  trailers: LoadEquipmentChoice[];
};

export type LoadHistoryEntry = {
  id: number;
  fromStatus: LoadStatus | null;
  toStatus: LoadStatus;
  changedAt: string;
  changedByName: string | null;
  note: string | null;
};

export type LoadAssignmentEntry = {
  id: string;
  driverId: string;
  driverName: string;
  coDriverName: string | null;
  truckUnit: string | null;
  trailerUnit: string | null;
  assignedAt: string;
  assignedByName: string | null;
  unassignedAt: string | null;
  unassignedByName: string | null;
  note: string | null;
};

export type LoadNote = {
  id: number;
  body: string;
  authorName: string | null;
  createdAt: string;
};

/** Feasibility as sent to the client: the domain result plus the HOS context it used. */
export type LoadFeasibility = {
  driverId: string;
  driverName: string;
  timeZone: string;
  result: FeasibilityResult;
  /** Engine headline for the driver (e.g. "Can drive 6h 10m"). */
  hosHeadline: string | null;
  asOf: string;
};

/** A row of the driver detail "Loads" tab. */
export type DriverLoadRow = {
  assignmentId: string;
  loadId: string;
  loadNumber: string;
  status: LoadStatus;
  role: "primary" | "co_driver";
  pickupCity: string;
  pickupState: string;
  pickupAt: string;
  pickupTimezone: string;
  deliveryCity: string;
  deliveryState: string;
  deliveryAt: string;
  deliveryTimezone: string;
  rateCents: number;
  miles: number | null;
  truckUnit: string | null;
  trailerUnit: string | null;
  assignedAt: string;
  unassignedAt: string | null;
  /** The assignment ended while the load went on (reassigned / unassigned / cancelled). */
  current: boolean;
};
