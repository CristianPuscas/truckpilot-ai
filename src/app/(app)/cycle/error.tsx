"use client";

import { ErrorState } from "@/components/shared/error-state";

export default function CycleError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <ErrorState
      variant="card"
      title="The cycle calculator could not be loaded"
      digest={error.digest}
      onRetry={() => retry()}
    />
  );
}
