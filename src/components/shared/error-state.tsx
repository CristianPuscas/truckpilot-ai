"use client";

import { AlertTriangle, RotateCw } from "lucide-react";
import { useTransition, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/utils";

type ErrorStateProps = {
  title?: ReactNode;
  description?: ReactNode;
  /** Error digest from Next (matches server logs). Shown as a support code. */
  digest?: string;
  onRetry?: () => void;
  variant?: "card" | "inline";
  className?: string;
};

export function ErrorState({
  title,
  description,
  digest,
  onRetry,
  variant = "inline",
  className,
}: ErrorStateProps) {
  const [pending, startTransition] = useTransition();
  const t = useT("common");

  return (
    <div
      role="alert"
      data-slot="error-state"
      className={cn(
        "flex flex-col items-center justify-center gap-3 text-center",
        variant === "card"
          ? "rounded-lg border border-destructive/20 bg-card px-6 py-14"
          : "px-4 py-8",
        className,
      )}
    >
      <div className="flex size-10 items-center justify-center rounded-lg bg-red-50 text-destructive ring-1 ring-red-600/15">
        <AlertTriangle className="size-5" aria-hidden />
      </div>
      <div className="max-w-md space-y-1">
        <p className="text-sm font-semibold text-foreground">{title ?? t("errorState.title")}</p>
        <p className="text-sm text-muted-foreground">{description ?? t("errorState.description")}</p>
        {digest ? (
          <p className="pt-1 font-mono text-xs text-muted-foreground">
            {t("errorState.supportCode", { digest })}
          </p>
        ) : null}
      </div>
      {onRetry ? (
        <Button
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={() => startTransition(() => onRetry())}
        >
          <RotateCw className={cn(pending && "animate-spin")} aria-hidden />
          {t("actions.tryAgain")}
        </Button>
      ) : null}
    </div>
  );
}
