"use client";

import { ErrorState } from "@/components/shared/error-state";

export default function SettingsError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <ErrorState
      variant="card"
      title="Settings could not be loaded"
      digest={error.digest}
      onRetry={() => retry()}
    />
  );
}
