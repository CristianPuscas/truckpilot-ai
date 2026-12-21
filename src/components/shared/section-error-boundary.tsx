"use client";

import { catchError, type ErrorInfo } from "next/error";

import { ErrorState } from "./error-state";

type SectionErrorProps = {
  /** What failed, e.g. "fleet activity". */
  section: string;
  className?: string;
};

function SectionErrorFallback(
  { section, className }: SectionErrorProps,
  { error, retry }: ErrorInfo,
) {
  const digest =
    error instanceof Error && "digest" in error && typeof error.digest === "string"
      ? error.digest
      : undefined;
  return (
    <ErrorState
      variant="card"
      className={className ?? "h-full"}
      title={`Couldn't load ${section}`}
      description="The rest of the page is unaffected. Try again in a moment."
      digest={digest}
      onRetry={retry}
    />
  );
}

/**
 * Section-level error boundary: a failing dashboard widget shows its own error
 * state while the rest of the page keeps rendering. Redirect/notFound/forbidden
 * interrupts pass through untouched.
 */
export const SectionErrorBoundary = catchError(SectionErrorFallback);
