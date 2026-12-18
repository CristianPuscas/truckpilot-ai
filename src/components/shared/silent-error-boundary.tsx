"use client";

import { catchError, type ErrorInfo } from "next/error";
import type { ReactNode } from "react";

function SilentFallback({ fallback }: { fallback?: ReactNode }, { error }: ErrorInfo) {
  if (process.env.NODE_ENV !== "production") {
    console.error("[shell] widget failed to render", error);
  }
  return <>{fallback ?? null}</>;
}

/**
 * Error boundary for non-critical shell widgets (bell, banner, footer): a failure
 * degrades to `fallback` instead of taking down the whole app shell.
 */
export const SilentErrorBoundary = catchError(SilentFallback);
