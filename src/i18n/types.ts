import type { Locale } from "./config";
import type { MessageTree, Namespace } from "./messages";

/** What the server hands to <I18nProvider>: one locale and its client namespaces. */
export type I18nPayload = {
  locale: Locale;
  messages: Partial<Record<Namespace, MessageTree>>;
};
