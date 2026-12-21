"use client";

import { ErrorState } from "@/components/shared/error-state";

export default function DriverHosError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <ErrorState
      variant="card"
      title="This driver's HOS could not be loaded"
      digest={error.digest}
      onRetry={() => retry()}
    />
  );
}
