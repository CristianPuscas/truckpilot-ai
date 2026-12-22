"use client";

import { ErrorState } from "@/components/shared/error-state";
import { useT } from "@/i18n/client";

export default function SettingsError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const t = useT("settings");
  return (
    <ErrorState
      variant="card"
      title={t("error")}
      digest={error.digest}
      onRetry={() => retry()}
    />
  );
}
