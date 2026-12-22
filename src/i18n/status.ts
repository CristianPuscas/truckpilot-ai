import { getStatusStyle, type StatusDomain } from "@/lib/utils/status-styles";

import type { Translator } from "./translator";

/**
 * Translated status label (docs/I18N.md §"Statuses"): common `status.<domain>.<value>`,
 * falling back to the English label of src/lib/utils/status-styles.ts for unknown values.
 * Colours/tones still come from status-styles; only the text is localized.
 *
 *   const t = useT("common");           // or: await getT("common")
 *   statusLabel(t, "load", row.status)  // "In transit" / "În tranzit" / "В пути"
 */
export function statusLabel(t: Translator<"common">, domain: StatusDomain, value: string): string {
  return t.dynamic(`status.${domain}.${value}`, undefined, getStatusStyle(domain, value).label);
}
