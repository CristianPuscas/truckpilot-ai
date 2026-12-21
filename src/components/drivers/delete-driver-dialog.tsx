"use client";

import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { deleteDriver } from "@/server/actions/drivers";

/**
 * Admin-only hard delete. The database refuses once the driver has any
 * history (assignments, duty events, loads, documents…): the action then
 * answers "Driver has history; deactivate instead".
 */
export function DeleteDriverDialog({
  driver,
  open,
  onOpenChange,
  redirectTo,
}: {
  driver: { id: string; fullName: string } | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where to go after deleting (e.g. back to the list from the detail page). */
  redirectTo?: string;
}) {
  const router = useRouter();

  async function confirm(): Promise<boolean> {
    if (!driver) return false;
    const result = await deleteDriver({ driverId: driver.id });
    if (!result.ok) {
      toast.error(result.error.message);
      return false;
    }
    toast.success(`${driver.fullName} was deleted`);
    if (redirectTo) router.push(redirectTo);
    return true;
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={driver ? `Delete ${driver.fullName} permanently?` : "Delete driver"}
      description="Only drivers without any history (assignments, logs, loads, documents) can be deleted. For everyone else, deactivate instead. This cannot be undone."
      confirmLabel="Delete driver"
      destructive
      onConfirm={confirm}
    />
  );
}
