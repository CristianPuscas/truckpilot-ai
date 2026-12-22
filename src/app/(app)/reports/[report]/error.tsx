"use client";

import { ErrorState } from "@/components/shared/error-state";

export default function ReportError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <ErrorState variant="card" title="The report could not be loaded" digest={error.digest} onRetry={() => retry()} />
  );
}
