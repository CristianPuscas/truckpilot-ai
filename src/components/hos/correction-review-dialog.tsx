"use client";

import { AlertTriangle, ArrowRight, Check, Loader2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";

import { StatusBadge } from "@/components/shared/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { formatDurationClock, formatInTz } from "@/domain/format";
import { HOS_DISCLAIMER } from "@/domain/hos";
import { CORRECTION_KIND_LABELS } from "@/lib/validation/corrections";
import { DUTY_STATUS_LABELS, SPECIAL_CATEGORY_LABELS } from "@/lib/validation/duty-events";
import { previewCorrection, reviewCorrection } from "@/server/actions/corrections";

import type { CorrectionEventValues, CorrectionPreview, CorrectionView, HosSummaryView } from "./correction-types";
import { DutyTimeline } from "./duty-timeline";

function fmtTime(iso: string | null | undefined, tz: string): string {
  if (!iso) return "—";
  try {
    return formatInTz(iso, tz, "datetime");
  } catch {
    return iso;
  }
}

export function eventFieldRows(
  original: CorrectionEventValues | null,
  proposed: CorrectionEventValues | null,
  tz: string,
  kind: CorrectionView["kind"],
): { label: string; original: string; proposed: string; changed: boolean }[] {
  const status = (v: CorrectionEventValues | null) => (v?.status ? DUTY_STATUS_LABELS[v.status] : "—");
  const special = (v: CorrectionEventValues | null) =>
    v ? SPECIAL_CATEGORY_LABELS[v.specialCategory ?? "none"] : "—";
  const adverse = (v: CorrectionEventValues | null) => (v ? (v.adverseDriving ? "Yes" : "No") : "—");
  const text = (s: string | null | undefined) => (s && s.trim() ? s : "—");
  const voided = kind === "void";
  const rows = [
    { label: "Status", original: status(original), proposed: voided ? "Voided" : status(proposed) },
    {
      label: "Started at",
      original: fmtTime(original?.startedAt, tz),
      proposed: voided ? "—" : fmtTime(proposed?.startedAt, tz),
    },
    { label: "Special category", original: special(original), proposed: voided ? "—" : special(proposed) },
    { label: "Adverse conditions", original: adverse(original), proposed: voided ? "—" : adverse(proposed) },
    {
      label: "Location",
      original: text(original?.locationText),
      proposed: voided ? "—" : kind === "edit" && !proposed?.locationText ? text(original?.locationText) : text(proposed?.locationText),
    },
    {
      label: "Notes",
      original: text(original?.notes),
      proposed: voided ? "—" : kind === "edit" && !proposed?.notes ? text(original?.notes) : text(proposed?.notes),
    },
  ];
  return rows.map((r) => ({ ...r, changed: r.original !== r.proposed }));
}

const ALERT_RANK = { ok: 0, warning: 1, out_of_hours: 2, violation: 3 } as const;

function ClockCell({ min }: { min: number }) {
  return <span className="font-mono tabular-nums">{formatDurationClock(min)}</span>;
}

function EngineComparison({ preview }: { preview: CorrectionPreview }) {
  const { before, after } = preview;
  const rows: { label: string; b: ReactNode; a: ReactNode; changed: boolean }[] = [
    {
      label: "Alert level",
      b: <StatusBadge domain="hosAlert" value={before.alertLevel} />,
      a: <StatusBadge domain="hosAlert" value={after.alertLevel} />,
      changed: before.alertLevel !== after.alertLevel,
    },
    {
      label: "Can drive now",
      b: before.canDrive ? "Yes" : "No",
      a: after.canDrive ? "Yes" : "No",
      changed: before.canDrive !== after.canDrive,
    },
    ...(
      [
        ["Drive left", "driveRemainingMin"],
        ["Shift left", "shiftRemainingMin"],
        ["Before break", "breakRemainingMin"],
        ["Cycle left", "cycleRemainingMin"],
      ] as const
    ).map(([label, key]) => ({
      label,
      b: <ClockCell min={before.clocks[key]} />,
      a: <ClockCell min={after.clocks[key]} />,
      changed: before.clocks[key] !== after.clocks[key],
    })),
    {
      label: "Cycle used",
      b: <ClockCell min={before.cycleUsedMin} />,
      a: <ClockCell min={after.cycleUsedMin} />,
      changed: before.cycleUsedMin !== after.cycleUsedMin,
    },
    {
      label: "Violations (8 days)",
      b: before.violations.length,
      a: after.violations.length,
      changed: before.violations.length !== after.violations.length,
    },
  ];
  const worse = ALERT_RANK[after.alertLevel] > ALERT_RANK[before.alertLevel] || after.violations.length > before.violations.length;
  const better = ALERT_RANK[after.alertLevel] < ALERT_RANK[before.alertLevel] || after.violations.length < before.violations.length;

  return (
    <section aria-label="HOS engine result before and after" data-testid="correction-engine-diff">
      <h3 className="mb-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        HOS engine — current result vs. after approval
      </h3>
      <table className="w-full text-[13px]">
        <thead>
          <tr className="border-b text-left text-xs text-muted-foreground">
            <th className="py-1.5 pr-2 font-medium" />
            <th className="py-1.5 pr-2 font-medium">Now</th>
            <th className="py-1.5 font-medium">If approved</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r) => (
            <tr key={r.label} className={r.changed ? "bg-amber-50 dark:bg-amber-950/30" : undefined}>
              <td className="py-1.5 pr-2 text-muted-foreground">{r.label}</td>
              <td className="py-1.5 pr-2">{r.b}</td>
              <td className="py-1.5 font-medium">{r.a}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ViolationDiff before={before} after={after} tz={preview.timezone} />
      <p className="mt-2 text-[13px]">
        <span className="text-muted-foreground">Now:</span> {before.headline}
        <br />
        <span className="text-muted-foreground">If approved:</span> {after.headline}
      </p>
      {worse || better ? (
        <p className={`mt-1 text-[13px] font-medium ${worse ? "text-red-600 dark:text-red-400" : "text-green-700 dark:text-green-400"}`}>
          {worse ? "Approving makes the HOS result worse." : "Approving removes alerts or violations."}
        </p>
      ) : null}
      {!preview.withinWindow ? (
        <p className="mt-1 text-xs text-muted-foreground">
          The change is older than the HOS input window (reporting days plus the cycle window), so current clocks are not affected.
        </p>
      ) : null}
      <p className="mt-2 text-[11px] text-muted-foreground">
        Dry run as of {fmtTime(preview.asOf, preview.timezone)} ({preview.timezone}), ruleset {preview.rulesetVersion}.{" "}
        {HOS_DISCLAIMER}
      </p>
    </section>
  );
}

function ViolationDiff({ before, after, tz }: { before: HosSummaryView; after: HosSummaryView; tz: string }) {
  const key = (v: HosSummaryView["violations"][number]) => `${v.dbRule}|${v.startedAt}`;
  const b = new Set(before.violations.map(key));
  const a = new Set(after.violations.map(key));
  const removed = before.violations.filter((v) => !a.has(key(v)));
  const added = after.violations.filter((v) => !b.has(key(v)));
  if (!removed.length && !added.length) return null;
  return (
    <ul className="mt-2 space-y-1 text-[13px]">
      {removed.map((v) => (
        <li key={`r-${key(v)}`} className="text-green-700 dark:text-green-400">
          − {v.label} from {fmtTime(v.startedAt, tz)} ({v.overByMin} min over) would no longer be detected
        </li>
      ))}
      {added.map((v) => (
        <li key={`a-${key(v)}`} className="text-red-600 dark:text-red-400">
          + {v.label} from {fmtTime(v.startedAt, tz)} ({v.overByMin} min over){v.provisional ? " — provisional" : ""}
        </li>
      ))}
    </ul>
  );
}

/**
 * Approve / reject a pending correction (admin and safety). Shows original vs
 * proposed and the HOS engine result before vs after (dry run on the server).
 * With independent review required, the requester cannot review their own request.
 */
export function CorrectionReviewDialog({
  correction,
  currentUserId,
  requireIndependentReview,
  trigger,
  onReviewed,
}: {
  correction: CorrectionView;
  currentUserId: string;
  requireIndependentReview: boolean;
  trigger?: ReactNode;
  onReviewed?: (status: "approved" | "rejected") => void;
}) {
  const router = useRouter();
  const [open, setOpenState] = useState(false);
  const [preview, setPreview] = useState<CorrectionPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [loading, startLoading] = useTransition();
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const ownRequest = correction.requestedBy.id === currentUserId;
  const blocked = requireIndependentReview && ownRequest;
  const tz = correction.driver.timezone;

  function setOpen(next: boolean) {
    if (pending) return;
    setOpenState(next);
    if (next) {
      setNote("");
      setNoteError(null);
      setPreview(null);
      setPreviewError(null);
      startLoading(async () => {
        const r = await previewCorrection({ correctionId: correction.id });
        if (r.ok) setPreview(r.data);
        else setPreviewError(r.error.message);
      });
    }
  }

  function decide(decision: "approved" | "rejected") {
    if (decision === "rejected" && !note.trim()) {
      setNoteError("Explain why the correction is rejected");
      return;
    }
    startTransition(async () => {
      const r = await reviewCorrection({ correctionId: correction.id, decision, note });
      if (!r.ok) {
        if (r.error.fieldErrors?.note?.[0]) setNoteError(r.error.fieldErrors.note[0]);
        toast.error(r.error.message);
        return;
      }
      toast.success(decision === "approved" ? "Correction approved" : "Correction rejected", {
        description:
          decision === "approved"
            ? r.data.hos
              ? `A correcting event was appended. HOS recalculated: ${r.data.hos.headline}`
              : "A correcting event was appended; the original is unchanged."
            : "The requester has been notified.",
      });
      setOpenState(false);
      onReviewed?.(decision);
      router.refresh();
    });
  }

  const fields = eventFieldRows(correction.original, correction.proposed, tz, correction.kind);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {trigger ?? (
          <Button size="sm" variant="outline">
            Review
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" data-testid="correction-review-dialog">
        <DialogHeader>
          <DialogTitle>
            Review correction — {correction.driver.fullName}{" "}
            <span className="font-mono text-sm text-muted-foreground">{correction.driver.driverCode}</span>
          </DialogTitle>
          <DialogDescription>
            {CORRECTION_KIND_LABELS[correction.kind]} requested by {correction.requestedBy.name} on{" "}
            {fmtTime(correction.requestedAt, tz)}. Times in {tz}.
          </DialogDescription>
        </DialogHeader>

        <section aria-label="Original vs proposed">
          <table className="w-full text-[13px]" data-testid="correction-field-diff">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="py-1.5 pr-2 font-medium" />
                <th className="py-1.5 pr-2 font-medium">Original</th>
                <th className="py-1.5 font-medium">
                  <span className="inline-flex items-center gap-1">
                    <ArrowRight className="size-3" aria-hidden /> Proposed
                  </span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {fields.map((f) => (
                <tr key={f.label} className={f.changed ? "bg-amber-50 dark:bg-amber-950/30" : undefined}>
                  <td className="py-1.5 pr-2 text-muted-foreground">{f.label}</td>
                  <td className={`py-1.5 pr-2 ${f.changed ? "line-through decoration-muted-foreground/60" : ""}`}>
                    {correction.kind === "insert" ? "—" : f.original}
                  </td>
                  <td className="py-1.5 font-medium">{f.proposed}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-2 rounded-md border bg-muted/40 px-3 py-2 text-[13px]">
            <span className="text-xs font-medium text-muted-foreground uppercase">Reason</span>
            <p className="mt-0.5 whitespace-pre-wrap">{correction.reason}</p>
          </div>
        </section>

        {loading ? (
          <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden /> Running the HOS engine on the proposed log…
          </div>
        ) : previewError ? (
          <Alert variant="destructive">
            <AlertTriangle aria-hidden />
            <AlertTitle>Engine preview unavailable</AlertTitle>
            <AlertDescription>{previewError}</AlertDescription>
          </Alert>
        ) : preview ? (
          <>
            {preview.timeline.days.length ? (
              <section aria-label="Log before and after" data-testid="correction-timeline">
                <h3 className="mb-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  Log — proposed (solid) vs. original (dashed)
                </h3>
                <DutyTimeline
                  events={preview.timeline.proposed}
                  overlay={{ events: preview.timeline.original, label: "Original" }}
                  primaryLabel="Proposed"
                  days={preview.timeline.days}
                  now={preview.timeline.now}
                  timeZone={preview.timezone}
                  initialDate={preview.timeline.focusDate ?? undefined}
                />
              </section>
            ) : null}
            <EngineComparison preview={preview} />
          </>
        ) : null}

        {correction.status !== "pending" ? (
          <Alert>
            <AlertTitle>Already {correction.status}</AlertTitle>
            <AlertDescription>This correction can no longer be reviewed.</AlertDescription>
          </Alert>
        ) : blocked ? (
          <Alert>
            <AlertTriangle aria-hidden />
            <AlertTitle>Independent review required</AlertTitle>
            <AlertDescription>
              You requested this correction, so another admin or safety reviewer must approve or reject it.
            </AlertDescription>
          </Alert>
        ) : (
          <Field data-invalid={Boolean(noteError)}>
            <FieldLabel htmlFor={`review-note-${correction.id}`}>Review note</FieldLabel>
            <Textarea
              id={`review-note-${correction.id}`}
              rows={2}
              maxLength={1000}
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                setNoteError(null);
              }}
              disabled={pending}
              placeholder="Evidence checked, e.g. fuel receipt, dispatch record"
            />
            <FieldDescription>Required to reject; optional to approve. Sent to the requester.</FieldDescription>
            {noteError ? <FieldError>{noteError}</FieldError> : null}
          </Field>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Close
          </Button>
          {correction.status === "pending" && !blocked ? (
            <>
              <Button type="button" variant="destructive" onClick={() => decide("rejected")} disabled={pending}>
                {pending ? <Loader2 className="animate-spin" aria-hidden /> : <X aria-hidden />}
                Reject
              </Button>
              <Button type="button" onClick={() => decide("approved")} disabled={pending || loading}>
                {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />}
                Approve
              </Button>
            </>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
