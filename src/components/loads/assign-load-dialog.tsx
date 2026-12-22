"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Check, ChevronsUpDown, Loader2, UserRound } from "lucide-react";
import { useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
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
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { applyServerFieldErrors } from "@/lib/validation/form-errors";
import { assignLoadSchema, type AssignLoadInput, type AssignLoadValues } from "@/lib/validation/loads";
import { assignLoad, estimateLoadFeasibility } from "@/server/actions/loads";

import { FeasibilityPanel } from "./feasibility-panel";
import type { LoadAssignOptions, LoadDriverChoice, LoadEquipmentChoice, LoadFeasibility } from "./types";

const NONE = "none";

const AVAILABILITY_TEXT: Record<string, string> = {
  available: "Available",
  on_load: "On a load",
  unavailable: "Out of hours / driving",
  inactive: "Inactive",
};

type Current = { driverId: string | null; truckId: string | null; trailerId: string | null; coDriverId: string | null };

/**
 * Assign / reassign a load. Truck, trailer and co-driver default from the
 * chosen driver's current equipment assignment. The HOS feasibility estimate
 * for that driver is fetched as soon as a driver is picked; it only warns.
 */
export function AssignLoadDialog({
  loadId,
  loadNumber,
  miles,
  current,
  options,
  trigger,
}: {
  loadId: string;
  loadNumber: string;
  miles: number | null;
  current: Current;
  options: LoadAssignOptions;
  trigger: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [feasibility, setFeasibility] = useState<LoadFeasibility | null>(null);
  const [feasibilityError, setFeasibilityError] = useState<string | null>(null);
  const [estimating, startEstimate] = useTransition();
  const requestRef = useRef(0);
  const isReassign = Boolean(current.driverId);

  const defaults: AssignLoadInput = {
    loadId,
    driverId: current.driverId ?? "",
    truckId: current.truckId ?? NONE,
    trailerId: current.trailerId ?? NONE,
    coDriverId: current.coDriverId ?? NONE,
    note: "",
  };
  const form = useForm<AssignLoadInput, unknown, AssignLoadValues>({
    resolver: zodResolver(assignLoadSchema),
    defaultValues: defaults,
  });

  const drivers = useMemo(
    () => [...options.drivers].sort((a, b) => Number(b.isMine) - Number(a.isMine) || a.label.localeCompare(b.label)),
    [options.drivers],
  );
  const driverId = useWatch({ control: form.control, name: "driverId" });
  const selected = drivers.find((d) => d.id === driverId) ?? null;

  function estimate(id: string) {
    const ticket = ++requestRef.current;
    setFeasibilityError(null);
    startEstimate(async () => {
      const r = await estimateLoadFeasibility({ loadId, driverId: id });
      if (ticket !== requestRef.current) return;
      if (r.ok) setFeasibility(r.data);
      else {
        setFeasibility(null);
        setFeasibilityError(r.error.message);
      }
    });
  }

  const submitting = form.formState.isSubmitting;

  function handleOpenChange(next: boolean) {
    if (submitting) return;
    if (next) {
      form.reset(defaults);
      setFeasibility(null);
      setFeasibilityError(null);
      if (current.driverId) estimate(current.driverId);
    }
    setOpen(next);
  }

  function chooseDriver(d: LoadDriverChoice) {
    form.setValue("driverId", d.id, { shouldValidate: true });
    // Equipment defaults from the driver's current assignment.
    form.setValue("truckId", d.truckId ?? NONE);
    form.setValue("trailerId", d.trailerId ?? NONE);
    form.setValue("coDriverId", d.coDriverId ?? NONE);
    setPickerOpen(false);
    estimate(d.id);
  }

  async function onSubmit() {
    const result = await assignLoad(form.getValues());
    if (!result.ok) {
      if (!applyServerFieldErrors(form.setError, result.error, ["driverId", "truckId", "trailerId", "coDriverId", "note"])) {
        toast.error(result.error.message);
      }
      return;
    }
    toast.success(`${loadNumber} ${isReassign ? "reassigned to" : "assigned to"} ${selected?.label ?? "the driver"}`);
    setOpen(false);
  }

  function equipmentItems(list: LoadEquipmentChoice[], keep: string | null) {
    return list.map((e) => (
      <SelectItem key={e.id} value={e.id} disabled={e.blocked && e.id !== keep}>
        <span className="font-mono">{e.label}</span>
        <span className="text-xs text-muted-foreground">
          {e.status !== "active" ? e.status.replace(/_/g, " ") : e.detail}
        </span>
      </SelectItem>
    ));
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-xl" data-testid="assign-load-dialog">
        <DialogHeader>
          <DialogTitle>{isReassign ? `Reassign ${loadNumber}` : `Assign ${loadNumber}`}</DialogTitle>
          <DialogDescription>
            Truck, trailer and co-driver default from the driver&apos;s current equipment.
            {isReassign ? " The current assignment is closed and kept in the load's history." : ""}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-5" aria-label="Assign load">
          <FieldGroup className="gap-4">
            <Controller
              name="driverId"
              control={form.control}
              render={({ fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="assign-load-driver">Driver</FieldLabel>
                  <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
                    <PopoverTrigger asChild>
                      <Button
                        id="assign-load-driver"
                        type="button"
                        variant="outline"
                        role="combobox"
                        aria-expanded={pickerOpen}
                        aria-invalid={fieldState.invalid}
                        className="w-full justify-between font-normal"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <UserRound className="text-muted-foreground" aria-hidden />
                          {selected ? (
                            <span className="truncate">
                              {selected.label} <span className="font-mono text-xs text-muted-foreground">{selected.code}</span>
                            </span>
                          ) : (
                            <span className="text-muted-foreground">Choose a driver</span>
                          )}
                        </span>
                        <ChevronsUpDown className="text-muted-foreground" aria-hidden />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-(--radix-popover-trigger-width) min-w-80 p-0" align="start">
                      <Command>
                        <CommandInput placeholder="Search drivers…" />
                        <CommandList className="max-h-72">
                          <CommandEmpty>No active driver found.</CommandEmpty>
                          <CommandGroup>
                            {drivers.map((d) => (
                              <CommandItem key={d.id} value={`${d.label} ${d.code}`} onSelect={() => chooseDriver(d)}>
                                <Check className={cn(d.id === driverId ? "opacity-100" : "opacity-0")} aria-hidden />
                                <span className="flex min-w-0 flex-1 flex-col">
                                  <span className="truncate">
                                    {d.label} <span className="font-mono text-xs text-muted-foreground">{d.code}</span>
                                    {d.isMine ? <span className="ml-1 text-xs text-primary">· my driver</span> : null}
                                  </span>
                                  <span className="text-xs text-muted-foreground">
                                    {d.availability === "on_load" && d.activeLoadNumber
                                      ? `On load ${d.activeLoadNumber}`
                                      : (AVAILABILITY_TEXT[d.availability] ?? d.availability)}
                                    {d.truckUnit ? ` · ${d.truckUnit}` : ""}
                                    {d.trailerUnit ? ` / ${d.trailerUnit}` : ""}
                                  </span>
                                </span>
                              </CommandItem>
                            ))}
                          </CommandGroup>
                        </CommandList>
                      </Command>
                    </PopoverContent>
                  </Popover>
                  {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
                </Field>
              )}
            />

            <div aria-live="polite">
              {estimating && !feasibility ? (
                <Skeleton className="h-24 w-full" />
              ) : feasibility && feasibility.driverId === driverId ? (
                <FeasibilityPanel feasibility={feasibility} miles={miles} compact className={cn(estimating && "opacity-60")} />
              ) : feasibilityError ? (
                <p className="text-xs text-muted-foreground">HOS estimate unavailable: {feasibilityError}</p>
              ) : null}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Controller
                name="truckId"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor="assign-load-truck">Truck</FieldLabel>
                    <Select value={field.value || NONE} onValueChange={field.onChange}>
                      <SelectTrigger id="assign-load-truck" className="w-full" aria-invalid={fieldState.invalid}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="max-h-72">
                        <SelectItem value={NONE}>No truck</SelectItem>
                        {equipmentItems(options.trucks, current.truckId)}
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
                    <FieldLabel htmlFor="assign-load-trailer">Trailer</FieldLabel>
                    <Select value={field.value || NONE} onValueChange={field.onChange}>
                      <SelectTrigger id="assign-load-trailer" className="w-full" aria-invalid={fieldState.invalid}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="max-h-72">
                        <SelectItem value={NONE}>No trailer</SelectItem>
                        {equipmentItems(options.trailers, current.trailerId)}
                      </SelectContent>
                    </Select>
                    {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
                  </Field>
                )}
              />
            </div>
            <Controller
              name="coDriverId"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="assign-load-codriver">Co-driver (team)</FieldLabel>
                  <Select value={field.value || NONE} onValueChange={field.onChange}>
                    <SelectTrigger id="assign-load-codriver" className="w-full" aria-invalid={fieldState.invalid}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      <SelectItem value={NONE}>No co-driver</SelectItem>
                      {drivers
                        .filter((d) => d.id !== driverId)
                        .map((d) => (
                          <SelectItem key={d.id} value={d.id}>
                            {d.label}
                            <span className="font-mono text-xs text-muted-foreground">{d.code}</span>
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                  {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
                </Field>
              )}
            />
            <Controller
              name="note"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="assign-load-note">Note (optional)</FieldLabel>
                  <Textarea {...field} value={field.value ?? ""} id="assign-load-note" rows={2} maxLength={500} aria-invalid={fieldState.invalid} />
                  <FieldDescription>Saved with the assignment (and in the status history when the status changes).</FieldDescription>
                  {fieldState.invalid ? <FieldError errors={[fieldState.error]} /> : null}
                </Field>
              )}
            />
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={submitting} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting || !driverId}>
              {submitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {isReassign ? "Save reassignment" : "Assign load"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
