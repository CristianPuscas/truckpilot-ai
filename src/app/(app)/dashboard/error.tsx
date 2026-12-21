"use client";

import { useEffect } from "react";

import { PageHeader } from "@/components/shared/page-header";
import { ErrorState } from "@/components/shared/error-state";

export default function DashboardError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  const digest =
    error instanceof Error && "digest" in error && typeof error.digest === "string"
      ? error.digest
      : undefined;

  return (
    <>
      <PageHeader title="Dashboard" />
      <ErrorState
        variant="card"
        title="The dashboard couldn't load"
        description="Something went wrong while loading fleet data. Try again; if it keeps failing, share the support code with your administrator."
        digest={digest}
        onRetry={retry}
      />
    </>
  );
}
