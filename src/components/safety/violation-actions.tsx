"use client";

import { ClipboardCheck, Loader2, UserPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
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
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import {
  CLOSED_VIOLATION_STATUSES,
  VIOLATION_STATUS_LABELS,
  VIOLATION_STATUSES,
  type ViolationStatus,
} from "@/lib/validation/safety";
import { assignViolation, changeViolationStatus } from "@/server/actions/safety";

import { selectClass } from "./ui";

export type ViolationActionTarget = {
  id: string;
  label: string;
  status: ViolationStatus;
  autoResolved: boolean;
  assignedToId: string | null;
};

export type StaffOption = { id: string; name: string; role: string };

export function AssignViolationDialog({ violation, staff }: { violation: ViolationActionTarget; staff: StaffOption[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [assignee, setAssignee] = useState(violation.assignedToId ?? "");
  const [pending, startTransition] = useTransition();

  function save() {
    startTransition(async () => {
      const r = await assignViolation({ id: violation.id, assigneeId: assignee || null });
      if (!r.ok) {
        toast.error(r.error.message);
        return;
      }
      toast.success(assignee ? "Violation assigned" : "Assignment cleared");
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (pending) return;
        if (o) setAssignee(violation.assignedToId ?? "");
        setOpen(o);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" data-testid="violation-assign">
          <UserPlus aria-hidden />
          Assign
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md" data-testid="violation-assign-dialog">
        <DialogHeader>
          <DialogTitle>Assign violation</DialogTitle>
          <DialogDescription>{violation.label}</DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor={`assignee-${violation.id}`}>Safety owner</FieldLabel>
          <select
            id={`assignee-${violation.id}`}
            className={selectClass}
            value={assignee}
            disabled={pending}
            onChange={(e) => setAssignee(e.target.value)}
          >
            <option value="">Unassigned</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.role})
              </option>
            ))}
          </select>
          <FieldDescription>Only active admin and safety users can own a violation.</FieldDescription>
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={save} disabled={pending}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ViolationStatusDialog({ violation }: { violation: ViolationActionTarget }) {
  const router = useRouter();
  const options = VIOLATION_STATUSES.filter(
    (s) => s !== violation.status && !(violation.autoResolved && (s === "open" || s === "under_review")),
  );
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<ViolationStatus | "">("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<{ status?: string; note?: string }>({});
  const [pending, startTransition] = useTransition();

  function submit() {
    const next: typeof errors = {};
    if (!status) next.status = "Choose a status";
    if (!note.trim()) next.note = "A resolution note is required";
    setErrors(next);
    if (next.status || next.note || !status) return;
    startTransition(async () => {
      const r = await changeViolationStatus({ id: violation.id, status, note });
      if (!r.ok) {
        setErrors({ status: r.error.fieldErrors?.status?.[0], note: r.error.fieldErrors?.note?.[0] });
        toast.error(r.error.message);
        return;
      }
      toast.success(`Violation ${VIOLATION_STATUS_LABELS[status].toLowerCase()}`);
      setOpen(false);
      router.refresh();
    });
  }

  if (options.length === 0) return null;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (pending) return;
        if (o) {
          setStatus("");
          setNote("");
          setErrors({});
        }
        setOpen(o);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" data-testid="violation-status">
          <ClipboardCheck aria-hidden />
          Status
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md" data-testid="violation-status-dialog">
        <DialogHeader>
          <DialogTitle>Change violation status</DialogTitle>
          <DialogDescription>
            {violation.label} · currently {VIOLATION_STATUS_LABELS[violation.status].toLowerCase()}
          </DialogDescription>
        </DialogHeader>
        <Field data-invalid={Boolean(errors.status)}>
          <FieldLabel htmlFor={`status-${violation.id}`}>New status</FieldLabel>
          <select
            id={`status-${violation.id}`}
            className={selectClass}
            value={status}
            disabled={pending}
            aria-invalid={Boolean(errors.status)}
            onChange={(e) => {
              setStatus(e.target.value as ViolationStatus);
              setErrors((x) => ({ ...x, status: undefined }));
            }}
          >
            <option value="">Choose…</option>
            {options.map((s) => (
              <option key={s} value={s}>
                {VIOLATION_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
          {errors.status ? <FieldError>{errors.status}</FieldError> : null}
        </Field>
        <Field data-invalid={Boolean(errors.note)}>
          <FieldLabel htmlFor={`note-${violation.id}`}>Resolution note</FieldLabel>
          <Textarea
            id={`note-${violation.id}`}
            rows={4}
            maxLength={2000}
            value={note}
            disabled={pending}
            aria-invalid={Boolean(errors.note)}
            onChange={(e) => {
              setNote(e.target.value);
              setErrors((x) => ({ ...x, note: undefined }));
            }}
            placeholder="What was found and what was done"
          />
          <FieldDescription>
            Required for every status change.{" "}
            {status && (CLOSED_VIOLATION_STATUSES as readonly string[]).includes(status)
              ? "It is kept on the violation as its resolution."
              : "It is recorded in the audit trail."}
          </FieldDescription>
          {errors.note ? <FieldError>{errors.note}</FieldError> : null}
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={pending} data-testid="violation-status-submit">
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
            Save status
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
