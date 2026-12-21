"use client";

import { Unlink } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { endAssignment } from "@/server/actions/assignments";

/** Ends one active assignment (both team drivers become unassigned). */
export function EndAssignmentButton({
  assignmentId,
  summary,
  size = "sm",
}: {
  assignmentId: string;
  /** e.g. "Truck T-101 · Trailer TR-201 · with Jane Doe" */
  summary: string;
  size?: "sm" | "default";
}) {
  const [open, setOpen] = useState(false);
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button variant="outline" size={size}>
          <Unlink aria-hidden />
          End assignment
        </Button>
      }
      title="End this assignment?"
      description={`${summary}. The assignment is closed now and stays in the history; the equipment becomes available.`}
      confirmLabel="End assignment"
      destructive
      onConfirm={async () => {
        const result = await endAssignment({ assignmentId, notes: "" });
        if (!result.ok) {
          toast.error(result.error.message);
          return false;
        }
        toast.success("Assignment ended");
        return true;
      }}
    />
  );
}
