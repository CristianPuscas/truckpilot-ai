"use client";

import { CheckCheck, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { REVIEW_OUTCOME_LABELS, REVIEW_OUTCOMES, type ReviewOutcome } from "@/lib/validation/safety";
import { markLogReviewed } from "@/server/actions/safety";

import { selectClass } from "./ui";

/** "Mark reviewed": creates a closed safety_reviews row (type log_review) for the shown period. */
export function MarkLogReviewedForm({ driverId, from, to }: { driverId: string; from: string; to: string }) {
  const router = useRouter();
  const [outcome, setOutcome] = useState<ReviewOutcome>("no_action");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    if (outcome !== "no_action" && !notes.trim()) {
      setError("Describe the findings when an action is taken");
      return;
    }
    startTransition(async () => {
      const r = await markLogReviewed({ driverId, periodStart: from, periodEnd: to, outcome, notes });
      if (!r.ok) {
        const fe = r.error.fieldErrors;
        setError(fe?.notes?.[0] ?? fe?.periodEnd?.[0] ?? r.error.message);
        toast.error(r.error.message);
        return;
      }
      setNotes("");
      setError(null);
      toast.success("Log review recorded", { description: `${from} – ${to}` });
      router.refresh();
    });
  }

  return (
    <div className="grid gap-3" data-testid="log-review-form">
      <Field>
        <FieldLabel htmlFor="log-review-outcome">Outcome</FieldLabel>
        <select
          id="log-review-outcome"
          className={selectClass}
          value={outcome}
          disabled={pending}
          onChange={(e) => {
            setOutcome(e.target.value as ReviewOutcome);
            setError(null);
          }}
        >
          {REVIEW_OUTCOMES.map((o) => (
            <option key={o} value={o}>
              {REVIEW_OUTCOME_LABELS[o]}
            </option>
          ))}
        </select>
      </Field>
      <Field data-invalid={Boolean(error)}>
        <FieldLabel htmlFor="log-review-notes">Notes</FieldLabel>
        <Textarea
          id="log-review-notes"
          rows={3}
          maxLength={5000}
          value={notes}
          disabled={pending}
          onChange={(e) => {
            setNotes(e.target.value);
            setError(null);
          }}
          placeholder="What was checked (form and manner, breaks, unassigned time…)"
        />
        <FieldDescription>
          Reviewing does not change the log. Use a correction request for any edit.
        </FieldDescription>
        {error ? <FieldError>{error}</FieldError> : null}
      </Field>
      <div>
        <Button onClick={submit} disabled={pending} data-testid="log-review-submit">
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <CheckCheck aria-hidden />}
          Mark reviewed
        </Button>
      </div>
    </div>
  );
}
