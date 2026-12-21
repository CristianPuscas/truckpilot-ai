"use client";

import { Archive, MoreHorizontal, Pencil, RefreshCcw, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { EquipmentKind, EquipmentStatus } from "@/lib/validation/fleet";
import { deleteTrailer, deleteTruck } from "@/server/actions/fleet";

import { EquipmentFormDialog } from "./equipment-form-dialog";
import { StatusChangeDialog } from "./status-change-dialog";
import type { EquipmentFormDefaults } from "./types";

type Props = {
  kind: EquipmentKind;
  equipment: EquipmentFormDefaults & { id: string; status: EquipmentStatus };
  hasActiveAssignment: boolean;
  /** Assignments, loads or documents reference this unit → retire, never delete. */
  hasHistory: boolean;
  canDelete: boolean;
};

export function EquipmentDetailActions({ kind, equipment, hasActiveAssignment, hasHistory, canDelete }: Props) {
  const router = useRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [statusTarget, setStatusTarget] = useState<{ status?: EquipmentStatus } | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const noun = kind === "truck" ? "truck" : "trailer";
  const isRetired = equipment.status === "retired";

  async function runDelete() {
    const action = kind === "truck" ? deleteTruck : deleteTrailer;
    const result = await action({ id: equipment.id });
    if (!result.ok) {
      toast.error(result.error.message);
      return false;
    }
    toast.success(`${equipment.unitNumber} was deleted`);
    router.replace(kind === "truck" ? "/trucks" : "/trucks?tab=trailers");
    return true;
  }

  return (
    <>
      <Button variant="outline" onClick={() => setEditOpen(true)}>
        <Pencil aria-hidden />
        Edit
      </Button>
      <Button onClick={() => setStatusTarget({})}>
        <RefreshCcw aria-hidden />
        Change status
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" aria-label={`More actions for ${equipment.unitNumber}`}>
            <MoreHorizontal aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuLabel className="font-mono">{equipment.unitNumber}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={isRetired} onSelect={() => setStatusTarget({ status: "retired" })}>
            <Archive aria-hidden />
            Retire {noun}
          </DropdownMenuItem>
          {canDelete ? (
            <DropdownMenuItem variant="destructive" disabled={hasHistory} onSelect={() => setDeleteOpen(true)}>
              <Trash2 aria-hidden />
              Delete permanently
            </DropdownMenuItem>
          ) : null}
          {canDelete && hasHistory ? (
            <p className="px-2 py-1.5 text-xs text-muted-foreground">
              Units with assignments, loads or documents can&apos;t be deleted. Retire them instead.
            </p>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      <EquipmentFormDialog kind={kind} equipment={equipment} open={editOpen} onOpenChange={setEditOpen} />
      <StatusChangeDialog
        kind={kind}
        equipment={
          statusTarget
            ? { id: equipment.id, unitNumber: equipment.unitNumber, status: equipment.status, hasActiveAssignment }
            : null
        }
        initialStatus={statusTarget?.status}
        onOpenChange={(open) => {
          if (!open) setStatusTarget(null);
        }}
      />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        destructive
        title={`Delete ${equipment.unitNumber} permanently?`}
        description={`This ${noun} has no assignments, loads or documents, so it can be removed. The deletion is recorded in the audit log. This can't be undone.`}
        confirmLabel="Delete"
        onConfirm={runDelete}
      />
    </>
  );
}
