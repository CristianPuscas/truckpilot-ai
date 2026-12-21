"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Link2, Loader2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  assignEquipmentSchema,
  type AssignEquipmentInput,
  type AssignEquipmentValues,
} from "@/lib/validation/assignments";
import { applyServerFieldErrors } from "@/lib/validation/form-errors";
import { assignEquipment } from "@/server/actions/assignments";

export type EquipmentChoice = {
  id: string;
  label: string;
  detail: string | null;
  status: string;
  heldBy: string | null;
  blocked: boolean;
};
export type CoDriverChoice = { id: string; label: string; detail: string; unavailableReason: string | null };

type Current = { truckId: string | null; trailerId: string | null; coDriverId: string | null };

const NONE = "none";

/**
 * Assign truck / trailer / co-driver. Saving closes the driver's current
 * assignment and opens a new one in one transaction (assign_driver_equipment).
 */
export function AssignEquipmentDialog({
  driverId,
  driverName,
  current,
  trucks,
  trailers,
  coDrivers,
  trigger,
}: {
  driverId: string;
  driverName: string;
  current: Current;
  trucks: EquipmentChoice[];
  trailers: EquipmentChoice[];
  coDrivers: CoDriverChoice[];
  trigger?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const defaults: AssignEquipmentInput = {
    driverId,
    truckId: current.truckId ?? NONE,
    trailerId: current.trailerId ?? NONE,
    coDriverId: current.coDriverId ?? NONE,
    notes: "",
  };
  const form = useForm<AssignEquipmentInput, unknown, AssignEquipmentValues>({
    resolver: zodResolver(assignEquipmentSchema),
    defaultValues: defaults,
  });

  const { truckId: curTruck, trailerId: curTrailer, coDriverId: curCo } = current;
  useEffect(() => {
    if (open) {
      form.reset({
        driverId,
        truckId: curTruck ?? NONE,
        trailerId: curTrailer ?? NONE,
        coDriverId: curCo ?? NONE,
        notes: "",
      });
    }
  }, [open, driverId, curTruck, curTrailer, curCo, form]);

  const submitting = form.formState.isSubmitting;
  const isChange = Boolean(current.truckId || current.trailerId || current.coDriverId);

  async function onSubmit() {
    const values = form.getValues();
    const result = await assignEquipment(values);
    if (!result.ok) {
      if (!applyServerFieldErrors(form.setError, result.error, ["truckId", "trailerId", "coDriverId", "notes"])) {
        toast.error(result.error.message);
      }
      return;
    }
    toast.success(isChange ? `Assignment updated for ${driverName}` : `Equipment assigned to ${driverName}`);
    setOpen(false);
  }

  function equipmentItems(list: EquipmentChoice[], selected: string | null) {
    return list.map((e) => {
      const isCurrent = e.id === selected;
      const disabled = !isCurrent && (Boolean(e.heldBy) || e.blocked);
      const note = e.heldBy
        ? `with ${e.heldBy}`
        : e.status !== "active"
          ? e.status.replace(/_/g, " ")
          : e.detail;
      return (
        <SelectItem key={e.id} value={e.id} disabled={disabled}>
          <span className="font-mono">{e.label}</span>
          {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
        </SelectItem>
      );
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!submitting) setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        {trigger ?? (
          <Button size="sm">
            <Link2 aria-hidden />
            {isChange ? "Change assignment" : "Assign equipment"}
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{isChange ? "Change assignment" : "Assign equipment"}</DialogTitle>
          <DialogDescription>
            {driverName}&apos;s current assignment (if any) is closed now and the new one starts at the same moment.
            Equipment held by another driver can&apos;t be picked until that assignment ends.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-5" aria-label="Assign equipment">
          <FieldGroup className="gap-4">
            <Controller
              name="truckId"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="assign-truck">Truck</FieldLabel>
                  <Select value={field.value || NONE} onValueChange={field.onChange}>
                    <SelectTrigger id="assign-truck" className="w-full" aria-invalid={fieldState.invalid}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      <SelectItem value={NONE}>No truck</SelectItem>
                      {equipmentItems(trucks, current.truckId)}
                    </SelectContent>
                  </Select>
                  {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
                </Field>
              )}
            />
            <Controller
              name="trailerId"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="assign-trailer">Trailer</FieldLabel>
                  <Select value={field.value || NONE} onValueChange={field.onChange}>
                    <SelectTrigger id="assign-trailer" className="w-full" aria-invalid={fieldState.invalid}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      <SelectItem value={NONE}>No trailer</SelectItem>
                      {equipmentItems(trailers, current.trailerId)}
                    </SelectContent>
                  </Select>
                  {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
                </Field>
              )}
            />
            <Controller
              name="coDriverId"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="assign-codriver">Co-driver (team)</FieldLabel>
                  <Select value={field.value || NONE} onValueChange={field.onChange}>
                    <SelectTrigger id="assign-codriver" className="w-full" aria-invalid={fieldState.invalid}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      <SelectItem value={NONE}>No co-driver</SelectItem>
                      {coDrivers.map((d) => {
                        const isCurrent = d.id === current.coDriverId;
                        return (
                          <SelectItem key={d.id} value={d.id} disabled={!isCurrent && Boolean(d.unavailableReason)}>
                            {d.label}
                            <span className="font-mono text-xs text-muted-foreground">
                              {d.detail}
                              {!isCurrent && d.unavailableReason ? ` · ${d.unavailableReason}` : ""}
                            </span>
                          </SelectItem>
                        );
                      })}
                    </SelectContent>
                  </Select>
                  <FieldDescription>Only active drivers without their own assignment can join a team.</FieldDescription>
                  {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
                </Field>
              )}
            />
            <Controller
              name="notes"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="assign-notes">Notes (optional)</FieldLabel>
                  <Textarea {...field} id="assign-notes" rows={2} maxLength={500} aria-invalid={fieldState.invalid} />
                  {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
                </Field>
              )}
            />
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={submitting} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
              Save assignment
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
