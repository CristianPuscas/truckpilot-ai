"use client";

import { ErrorState } from "@/components/shared/error-state";

export default function LoadError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return <ErrorState variant="card" title="This load could not be loaded" digest={error.digest} onRetry={() => retry()} />;
}
