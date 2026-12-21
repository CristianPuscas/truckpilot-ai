"use client";

import { ErrorState } from "@/components/shared/error-state";

export default function DriversError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <ErrorState
      variant="card"
      title="Drivers could not be loaded"
      digest={error.digest}
      onRetry={() => retry()}
    />
  );
}
