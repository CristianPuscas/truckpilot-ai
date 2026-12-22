"use client";

import { useEffect } from "react";

import { PageHeader } from "@/components/shared/page-header";
import { ErrorState } from "@/components/shared/error-state";
import { useT } from "@/i18n/client";

export default function DashboardError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  const t = useT("dashboard");
  useEffect(() => {
    console.error(error);
  }, [error]);

  const digest =
    error instanceof Error && "digest" in error && typeof error.digest === "string"
      ? error.digest
      : undefined;

  return (
    <>
      <PageHeader title={t("title")} />
      <ErrorState
        variant="card"
        title={t("error.title")}
        description={t("error.description")}
        digest={digest}
        onRetry={retry}
      />
    </>
  );
}
