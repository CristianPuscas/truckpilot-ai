"use client";

import { catchError, type ErrorInfo } from "next/error";

import { useT } from "@/i18n/client";

import { ErrorState } from "./error-state";

type SectionErrorProps = {
  /**
   * What failed: a translated string, or a message token so a static parent needn't know
   * the locale: `msgToken("dashboard", "sections.fleetActivity")`.
   */
  section: string;
  className?: string;
};

function SectionErrorState({
  section,
  className,
  digest,
  retry,
}: SectionErrorProps & { digest?: string; retry: () => void }) {
  const t = useT("common");
  return (
    <ErrorState
      variant="card"
      className={className ?? "h-full"}
      title={t("errorState.sectionTitle", { section: t.message(section) })}
      description={t("errorState.sectionDescription")}
      digest={digest}
      onRetry={retry}
    />
  );
}

function SectionErrorFallback(
  { section, className }: SectionErrorProps,
  { error, retry }: ErrorInfo,
) {
  const digest =
    error instanceof Error && "digest" in error && typeof error.digest === "string"
      ? error.digest
      : undefined;
  return <SectionErrorState section={section} className={className} digest={digest} retry={retry} />;
}

/**
 * Section-level error boundary: a failing dashboard widget shows its own error
 * state while the rest of the page keeps rendering. Redirect/notFound/forbidden
 * interrupts pass through untouched.
 */
export const SectionErrorBoundary = catchError(SectionErrorFallback);
