"use client";

import { ErrorState } from "@/components/shared/error-state";

export default function HosError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <ErrorState
      variant="card"
      title="Hours of Service could not be loaded"
      digest={error.digest}
      onRetry={() => retry()}
    />
  );
}
