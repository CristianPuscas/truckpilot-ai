import "server-only";

/** Formats an ISO timestamp for settings tables, in the company timezone and `locale` (BCP 47). */
export function formatTimestamp(iso: string | null, timeZone: string, locale = "en-US"): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone,
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 16).replace("T", " ");
  }
}

export function formatDate(iso: string, timeZone: string, locale = "en-US"): string {
  const date = new Date(iso);
  try {
    return new Intl.DateTimeFormat(locale, { timeZone, month: "short", day: "numeric", year: "numeric" }).format(date);
  } catch {
    return iso.slice(0, 10);
  }
}
