"use client";

import { MoreHorizontal, Pencil, Trash2, UserMinus } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { DeactivateDriverDialog } from "./deactivate-driver-dialog";
import { DeleteDriverDialog } from "./delete-driver-dialog";
import { DriverFormDialog } from "./driver-form-dialog";
import type { DispatcherChoice, DriverFormDriver } from "./types";

/** Header actions on the driver page; only rendered for roles that may use them. */
export function DriverDetailActions({
  driver,
  dispatchers,
  canWrite,
  canDelete,
  today,
  hasAssignment,
}: {
  driver: DriverFormDriver;
  dispatchers: DispatcherChoice[];
  canWrite: boolean;
  canDelete: boolean;
  today: string;
  hasAssignment: boolean;
}) {
  const [editOpen, setEditOpen] = useState(false);
  const [deactivateOpen, setDeactivateOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const canDeactivate = canWrite && (driver.employmentStatus === "active" || driver.employmentStatus === "on_leave");

  if (!canWrite && !canDelete) return null;

  return (
    <>
      {canWrite ? (
        <Button variant="outline" size="sm" onClick={() => setEditOpen(true)}>
          <Pencil aria-hidden />
          Edit
        </Button>
      ) : null}
      {canDeactivate || canDelete ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon-sm" aria-label="More driver actions">
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            {canDeactivate ? (
              <DropdownMenuItem onSelect={() => setDeactivateOpen(true)}>
                <UserMinus aria-hidden />
                Deactivate
              </DropdownMenuItem>
            ) : null}
            {canDelete ? (
              <DropdownMenuItem variant="destructive" onSelect={() => setDeleteOpen(true)}>
                <Trash2 aria-hidden />
                Delete permanently
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}

      {canWrite ? (
        <>
          <DriverFormDialog
            driver={driver}
            open={editOpen}
            onOpenChange={setEditOpen}
            dispatchers={dispatchers}
            defaultTimezone={driver.timezone}
          />
          <DeactivateDriverDialog
            driver={{ id: driver.id, fullName: driver.fullName, hasAssignment }}
            today={today}
            open={deactivateOpen}
            onOpenChange={setDeactivateOpen}
          />
        </>
      ) : null}
      {canDelete ? (
        <DeleteDriverDialog
          driver={{ id: driver.id, fullName: driver.fullName }}
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
          redirectTo="/drivers"
        />
      ) : null}
    </>
  );
}
