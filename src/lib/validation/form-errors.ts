import type { FieldValues, Path, UseFormSetError } from "react-hook-form";

import type { ActionError } from "@/lib/utils/action-result";

/**
 * Applies server-side field errors (ActionResult VALIDATION) to a
 * react-hook-form instance. Returns true when at least one field error was set.
 */
export function applyServerFieldErrors<T extends FieldValues>(
  setError: UseFormSetError<T>,
  error: ActionError,
  knownFields: readonly Path<T>[],
): boolean {
  if (!error.fieldErrors) return false;
  let applied = false;
  for (const [key, messages] of Object.entries(error.fieldErrors)) {
    if (!messages?.length) continue;
    if ((knownFields as readonly string[]).includes(key)) {
      setError(key as Path<T>, { type: "server", message: messages[0] });
      applied = true;
    }
  }
  return applied;
}
