"use client";

import { Pencil } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import type { LoadFormInput } from "@/lib/validation/loads";

import { LoadFormDialog } from "./load-form-dialog";

/** Header actions on the load page: Edit (admin, dispatcher; not for cancelled loads). */
export function LoadDetailActions({
  load,
  homeTimezone,
  planningSpeedMph,
}: {
  load: { id: string; loadNumber: string; values: LoadFormInput };
  homeTimezone: string;
  planningSpeedMph: number;
}) {
  const [open, setOpen] = useState(false);
  return (
    <LoadFormDialog
      load={load}
      homeTimezone={homeTimezone}
      planningSpeedMph={planningSpeedMph}
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button size="sm" variant="outline">
          <Pencil aria-hidden />
          Edit load
        </Button>
      }
    />
  );
}
