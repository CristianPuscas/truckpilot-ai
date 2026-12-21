"use client";

import { Ban, FilePen, MoreHorizontal } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { CorrectionRequestDialog } from "./correction-request-dialog";
import type { CorrectableEvent, HosDriverRef } from "./correction-types";

/**
 * Row action for an effective duty event: request an edit or a void. Opens
 * HOS-DATA's CorrectionRequestDialog; nothing changes until a reviewer approves.
 */
export function EventCorrectionMenu({ driver, event }: { driver: HosDriverRef; event: CorrectableEvent }) {
  const [mode, setMode] = useState<"edit" | "void" | null>(null);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label="Event actions">
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem onSelect={() => setMode("edit")}>
            <FilePen aria-hidden />
            Request edit
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setMode("void")}>
            <Ban aria-hidden />
            Request void
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {mode ? (
        <CorrectionRequestDialog
          driver={driver}
          mode={mode}
          event={event}
          trigger={null}
          open
          onOpenChange={(o) => {
            if (!o) setMode(null);
          }}
        />
      ) : null}
    </>
  );
}
