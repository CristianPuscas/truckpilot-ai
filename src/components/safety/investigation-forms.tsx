"use client";

import { FilePlus2, Loader2, MessageSquarePlus, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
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
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  INVESTIGATION_TYPES,
  REVIEW_OUTCOME_LABELS,
  REVIEW_OUTCOMES,
  REVIEW_STATUS_LABELS,
  REVIEW_STATUSES,
  REVIEW_TYPE_LABELS,
  type ReviewOutcome,
  type ReviewStatus,
} from "@/lib/validation/safety";
import { addReviewNote, createInvestigation, updateInvestigation } from "@/server/actions/safety";

import { selectClass } from "./ui";
import type { StaffOption } from "./violation-actions";

export type LinkOption = { id: string; label: string };
type Errors = Record<string, string | undefined>;

function firstErrors(fieldErrors: Record<string, string[]> | undefined): Errors {
  return Object.fromEntries(Object.entries(fieldErrors ?? {}).map(([k, v]) => [k, v[0]]));
}

/** Open an investigation (safety_reviews) linked to a driver, load and/or violation, with an optional first note. */
export function CreateInvestigationDialog({
  options,
  staff,
  defaults,
  trigger,
}: {
  options: { drivers: LinkOption[]; loads: LinkOption[]; violations: LinkOption[] };
  staff: StaffOption[];
  defaults?: { reviewType?: (typeof INVESTIGATION_TYPES)[number]; title?: string; driverId?: string; violationId?: string; loadId?: string };
  trigger?: ReactNode;
}) {
  const router = useRouter();
  const initial = () => ({
    reviewType: defaults?.reviewType ?? (defaults?.violationId ? "violation_investigation" : "driver_compliance"),
    title: defaults?.title ?? "",
    summary: "",
    driverId: defaults?.driverId ?? "",
    loadId: defaults?.loadId ?? "",
    violationId: defaults?.violationId ?? "",
    assignedTo: "",
    note: "",
  });
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState<Errors>({});
  const [pending, startTransition] = useTransition();
  const set = (k: keyof ReturnType<typeof initial>) => (e: { target: { value: string } }) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    setErrors((x) => ({ ...x, [k]: undefined }));
  };

  function submit() {
    startTransition(async () => {
      const r = await createInvestigation(form as Parameters<typeof createInvestigation>[0]);
      if (!r.ok) {
        setErrors(firstErrors(r.error.fieldErrors));
        toast.error(r.error.message);
        return;
      }
      toast.success("Investigation opened");
      setOpen(false);
      router.push(`/safety?tab=investigations&review=${r.data.id}`);
      router.refresh();
    });
  }

  const select = (id: keyof ReturnType<typeof initial>, label: string, items: LinkOption[], hint?: string) => (
    <Field data-invalid={Boolean(errors[id])}>
      <FieldLabel htmlFor={`inv-${id}`}>{label}</FieldLabel>
      <select
        id={`inv-${id}`}
        className={selectClass}
        value={form[id]}
        onChange={set(id)}
        disabled={pending}
        aria-invalid={Boolean(errors[id])}
      >
        <option value="">None</option>
        {items.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
      {hint ? <FieldDescription>{hint}</FieldDescription> : null}
      {errors[id] ? <FieldError>{errors[id]}</FieldError> : null}
    </Field>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (pending) return;
        if (o) {
          setForm(initial());
          setErrors({});
        }
        setOpen(o);
      }}
    >
      <DialogTrigger asChild>
        {trigger ?? (
          <Button size="sm" data-testid="investigation-open">
            <FilePlus2 aria-hidden />
            Open investigation
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg" data-testid="investigation-create-dialog">
        <DialogHeader>
          <DialogTitle>Open investigation</DialogTitle>
          <DialogDescription>Link the driver, load or violation it is about. Notes are append-only.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <Field data-invalid={Boolean(errors.reviewType)}>
            <FieldLabel htmlFor="inv-type">Type</FieldLabel>
            <select id="inv-type" className={selectClass} value={form.reviewType} onChange={set("reviewType")} disabled={pending}>
              {INVESTIGATION_TYPES.map((t) => (
                <option key={t} value={t}>
                  {REVIEW_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </Field>
          <Field data-invalid={Boolean(errors.title)}>
            <FieldLabel htmlFor="inv-title">Title</FieldLabel>
            <Input id="inv-title" maxLength={200} value={form.title} onChange={set("title")} disabled={pending} aria-invalid={Boolean(errors.title)} />
            {errors.title ? <FieldError>{errors.title}</FieldError> : null}
          </Field>
          {select("violationId", "Violation", options.violations, "Required for a violation investigation; sets the driver.")}
          {select("driverId", "Driver", options.drivers)}
          {select("loadId", "Load", options.loads)}
          <Field>
            <FieldLabel htmlFor="inv-assignedTo">Assigned to</FieldLabel>
            <select id="inv-assignedTo" className={selectClass} value={form.assignedTo} onChange={set("assignedTo")} disabled={pending}>
              <option value="">Unassigned</option>
              {staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.role})
                </option>
              ))}
            </select>
          </Field>
          <Field>
            <FieldLabel htmlFor="inv-summary">Summary</FieldLabel>
            <Textarea id="inv-summary" rows={2} maxLength={5000} value={form.summary} onChange={set("summary")} disabled={pending} />
          </Field>
          <Field data-invalid={Boolean(errors.note)}>
            <FieldLabel htmlFor="inv-note">First note</FieldLabel>
            <Textarea id="inv-note" rows={3} maxLength={5000} value={form.note} onChange={set("note")} disabled={pending} />
            <FieldDescription>Optional. Notes cannot be edited or deleted later.</FieldDescription>
            {errors.note ? <FieldError>{errors.note}</FieldError> : null}
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={pending} data-testid="investigation-create-submit">
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
            Open investigation
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** "Investigate" from a violation row: opens the create dialog prefilled with the violation. */
export function InvestigateViolationButton(props: {
  options: { drivers: LinkOption[]; loads: LinkOption[]; violations: LinkOption[] };
  staff: StaffOption[];
  violation: { id: string; driverId: string; label: string };
}) {
  return (
    <CreateInvestigationDialog
      options={props.options}
      staff={props.staff}
      defaults={{
        reviewType: "violation_investigation",
        violationId: props.violation.id,
        driverId: props.violation.driverId,
        title: `Investigate: ${props.violation.label}`.slice(0, 200),
      }}
      trigger={
        <Button variant="outline" size="sm" data-testid="violation-investigate">
          <Search aria-hidden />
          Investigate
        </Button>
      }
    />
  );
}

export function UpdateReviewForm({
  review,
  staff,
}: {
  review: { id: string; status: ReviewStatus; outcome: ReviewOutcome | null; assignedToId: string | null; summary: string | null };
  staff: StaffOption[];
}) {
  const router = useRouter();
  const [status, setStatus] = useState<ReviewStatus>(review.status);
  const [outcome, setOutcome] = useState<string>(review.outcome ?? "");
  const [assignedTo, setAssignedTo] = useState(review.assignedToId ?? "");
  const [summary, setSummary] = useState(review.summary ?? "");
  const [errors, setErrors] = useState<Errors>({});
  const [pending, startTransition] = useTransition();

  function save() {
    if (status === "closed" && !outcome) {
      setErrors({ outcome: "Choose an outcome to close the review" });
      return;
    }
    startTransition(async () => {
      const r = await updateInvestigation({ id: review.id, status, outcome: (outcome || null) as ReviewOutcome | null, assignedTo, summary });
      if (!r.ok) {
        setErrors(firstErrors(r.error.fieldErrors));
        toast.error(r.error.message);
        return;
      }
      setErrors({});
      toast.success(status === "closed" ? "Review closed" : "Review updated");
      router.refresh();
    });
  }

  return (
    <div className="grid gap-3 sm:grid-cols-3" data-testid="review-update-form">
      <Field>
        <FieldLabel htmlFor="review-status">Status</FieldLabel>
        <select
          id="review-status"
          className={selectClass}
          value={status}
          disabled={pending}
          onChange={(e) => setStatus(e.target.value as ReviewStatus)}
        >
          {REVIEW_STATUSES.map((s) => (
            <option key={s} value={s}>
              {REVIEW_STATUS_LABELS[s]}
            </option>
          ))}
        </select>
      </Field>
      <Field data-invalid={Boolean(errors.outcome)}>
        <FieldLabel htmlFor="review-outcome">Outcome</FieldLabel>
        <select
          id="review-outcome"
          className={selectClass}
          value={outcome}
          disabled={pending}
          aria-invalid={Boolean(errors.outcome)}
          onChange={(e) => {
            setOutcome(e.target.value);
            setErrors({});
          }}
        >
          <option value="">Not decided</option>
          {REVIEW_OUTCOMES.map((o) => (
            <option key={o} value={o}>
              {REVIEW_OUTCOME_LABELS[o]}
            </option>
          ))}
        </select>
        {errors.outcome ? <FieldError>{errors.outcome}</FieldError> : null}
      </Field>
      <Field>
        <FieldLabel htmlFor="review-assignee">Assigned to</FieldLabel>
        <select
          id="review-assignee"
          className={selectClass}
          value={assignedTo}
          disabled={pending}
          onChange={(e) => setAssignedTo(e.target.value)}
        >
          <option value="">Unassigned</option>
          {staff.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({s.role})
            </option>
          ))}
        </select>
      </Field>
      <Field className="sm:col-span-3">
        <FieldLabel htmlFor="review-summary">Summary</FieldLabel>
        <Textarea id="review-summary" rows={2} maxLength={5000} value={summary} disabled={pending} onChange={(e) => setSummary(e.target.value)} />
      </Field>
      <div className="sm:col-span-3">
        <Button size="sm" onClick={save} disabled={pending} data-testid="review-update-submit">
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
          Save review
        </Button>
      </div>
    </div>
  );
}

export function AddNoteForm({ reviewId }: { reviewId: string }) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    if (!body.trim()) {
      setError("Write a note first");
      return;
    }
    startTransition(async () => {
      const r = await addReviewNote({ reviewId, body });
      if (!r.ok) {
        setError(r.error.fieldErrors?.body?.[0] ?? r.error.message);
        toast.error(r.error.message);
        return;
      }
      setBody("");
      setError(null);
      toast.success("Note added");
      router.refresh();
    });
  }

  return (
    <Field data-invalid={Boolean(error)}>
      <FieldLabel htmlFor="review-note">Add a note</FieldLabel>
      <Textarea
        id="review-note"
        rows={3}
        maxLength={5000}
        value={body}
        disabled={pending}
        onChange={(e) => {
          setBody(e.target.value);
          setError(null);
        }}
        placeholder="Findings, calls made, documents requested…"
      />
      <FieldDescription>Notes are append-only: they cannot be edited or deleted.</FieldDescription>
      {error ? <FieldError>{error}</FieldError> : null}
      <div>
        <Button size="sm" variant="secondary" onClick={submit} disabled={pending} data-testid="review-note-submit">
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <MessageSquarePlus aria-hidden />}
          Add note
        </Button>
      </div>
    </Field>
  );
}
