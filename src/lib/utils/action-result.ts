/**
 * Return type of every server action (plan §1.2). Isomorphic.
 */
export type ActionErrorCode =
  | "VALIDATION"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "RULE"
  | "UNKNOWN";

export type ActionError = {
  code: ActionErrorCode;
  message: string;
  fieldErrors?: Record<string, string[]>;
};

export type ActionResult<T = void> =
  | { ok: true; data: T }
  | { ok: false; error: ActionError };

export function ok(): ActionResult<void>;
export function ok<T>(data: T): ActionResult<T>;
export function ok<T>(data?: T): ActionResult<T | void> {
  return { ok: true, data: data as T };
}

export function fail(
  code: ActionErrorCode,
  message: string,
  fieldErrors?: Record<string, string[]>,
): { ok: false; error: ActionError } {
  return fieldErrors
    ? { ok: false, error: { code, message, fieldErrors } }
    : { ok: false, error: { code, message } };
}

/**
 * Builds a VALIDATION failure from a zod error (`z.ZodError`), using the
 * flattened field errors. Typed structurally so this file stays zod-free.
 */
export function validationFailure(
  error: { issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }> },
  message = "Please correct the highlighted fields.",
): { ok: false; error: ActionError } {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.length ? issue.path.map(String).join(".") : "_form";
    (fieldErrors[key] ??= []).push(issue.message);
  }
  return fail("VALIDATION", message, fieldErrors);
}

export function isOk<T>(r: ActionResult<T>): r is { ok: true; data: T } {
  return r.ok;
}
