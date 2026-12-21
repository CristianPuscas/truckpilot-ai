import { z } from "zod";

import { optionalText, uuidSchema } from "./common";
import { optionalUuidSchema } from "./drivers";

/**
 * Driver ↔ truck/trailer/co-driver assignment input (assign_driver_equipment RPC).
 * Form values are strings; "" / "none" means "no truck / trailer / co-driver".
 */
export const assignEquipmentSchema = z
  .object({
    driverId: uuidSchema,
    truckId: optionalUuidSchema,
    trailerId: optionalUuidSchema,
    coDriverId: optionalUuidSchema,
    notes: optionalText(500, "Notes"),
  })
  .superRefine((v, ctx) => {
    if (!v.truckId && !v.trailerId && !v.coDriverId) {
      ctx.addIssue({
        code: "custom",
        path: ["truckId"],
        message: "Choose a truck, a trailer or a co-driver (use “End assignment” to unassign)",
      });
    }
    if (v.coDriverId && v.coDriverId === v.driverId) {
      ctx.addIssue({ code: "custom", path: ["coDriverId"], message: "A driver cannot be their own co-driver" });
    }
  });

export type AssignEquipmentInput = z.input<typeof assignEquipmentSchema>;
export type AssignEquipmentValues = z.output<typeof assignEquipmentSchema>;

export const endAssignmentSchema = z.object({
  assignmentId: uuidSchema,
  notes: optionalText(500, "Notes"),
});
export type EndAssignmentInput = z.input<typeof endAssignmentSchema>;
