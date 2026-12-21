import { fail, type ActionError } from "./action-result";

/**
 * Maps Postgres / PostgREST / Supabase Auth errors to safe ActionErrors
 * (plan §1.2). Never pass raw DB errors to the client: only RULE errors
 * (raised deliberately by our own triggers/RPCs with P0001) surface the
 * database message. Isomorphic and pure.
 */
export type DbErrorLike = {
  code?: string | null;
  message?: string | null;
  details?: string | null;
  hint?: string | null;
  status?: number | null;
  name?: string | null;
};

export type DbErrorMessages = Partial<Record<ActionError["code"], string>>;

const DEFAULT_MESSAGES: Record<ActionError["code"], string> = {
  VALIDATION: "Some values are invalid. Check the form and try again.",
  FORBIDDEN: "You don't have permission to perform this action.",
  NOT_FOUND: "The record was not found. It may have been removed.",
  CONFLICT: "This change conflicts with existing data.",
  RULE: "This change is not allowed by a business rule.",
  UNKNOWN: "Something went wrong. Please try again.",
};

const AUTH_CONFLICT_CODES = new Set(["email_exists", "user_already_exists", "phone_exists", "identity_already_exists"]);
const AUTH_VALIDATION_CODES = new Set([
  "weak_password",
  "same_password",
  "validation_failed",
  "email_address_invalid",
  "invalid_credentials",
]);
const AUTH_FORBIDDEN_CODES = new Set([
  "user_banned",
  "not_admin",
  "no_authorization",
  "bad_jwt",
  "session_not_found",
  "session_expired",
  "reauthentication_needed",
]);

function asErrorLike(error: unknown): DbErrorLike | null {
  if (!error || typeof error !== "object") return null;
  return error as DbErrorLike;
}

export function mapDbErrorCode(error: unknown): ActionError["code"] {
  const e = asErrorLike(error);
  if (!e) return "UNKNOWN";
  const code = e.code ?? "";

  switch (code) {
    case "23505": // unique_violation
    case "23503": // foreign_key_violation
    case "23P01": // exclusion_violation
    case "40001": // serialization_failure
      return "CONFLICT";
    case "23514": // check_violation
    case "23502": // not_null_violation
    case "22P02": // invalid_text_representation
    case "22001": // string_data_right_truncation
    case "22003": // numeric_value_out_of_range
    case "22007": // invalid_datetime_format
    case "22008": // datetime_field_overflow
    case "22023": // invalid_parameter_value
      return "VALIDATION";
    case "42501": // insufficient_privilege (incl. RLS with-check failures)
    case "PGRST301": // JWT expired / invalid
    case "PGRST302":
      return "FORBIDDEN";
    case "P0001": // raise exception from our triggers / RPCs
      return "RULE";
    case "PGRST116": // .single() returned 0 (or >1) rows
      return "NOT_FOUND";
  }

  if (AUTH_CONFLICT_CODES.has(code)) return "CONFLICT";
  if (AUTH_VALIDATION_CODES.has(code)) return "VALIDATION";
  if (AUTH_FORBIDDEN_CODES.has(code)) return "FORBIDDEN";
  if (code === "user_not_found") return "NOT_FOUND";

  if (e.status === 401 || e.status === 403) return "FORBIDDEN";
  if (e.status === 404) return "NOT_FOUND";
  if (e.status === 409) return "CONFLICT";
  if (e.status === 422) return "VALIDATION";
  return "UNKNOWN";
}

function cleanRuleMessage(message: string | null | undefined): string | null {
  if (!message) return null;
  const trimmed = message.trim();
  if (!trimmed || trimmed.length > 300) return null;
  return trimmed;
}

/** Maps any Supabase/Postgres error to an ActionError with a user-safe message. */
export function mapDbError(error: unknown, messages: DbErrorMessages = {}): ActionError {
  const code = mapDbErrorCode(error);
  if (code === "RULE") {
    const ruleMessage = messages.RULE ?? cleanRuleMessage(asErrorLike(error)?.message);
    return { code, message: ruleMessage ?? DEFAULT_MESSAGES.RULE };
  }
  const e = asErrorLike(error);
  if (code === "CONFLICT" && e?.code === "23503" && !messages.CONFLICT) {
    return { code, message: "This record is in use or references a record that no longer exists." };
  }
  if (code === "CONFLICT" && e?.code === "23505" && !messages.CONFLICT) {
    return { code, message: "A record with these details already exists." };
  }
  return { code, message: messages[code] ?? DEFAULT_MESSAGES[code] };
}

/** Convenience for actions: `return dbFailure(error)`. */
export function dbFailure(error: unknown, messages?: DbErrorMessages): { ok: false; error: ActionError } {
  const mapped = mapDbError(error, messages);
  return fail(mapped.code, mapped.message);
}
