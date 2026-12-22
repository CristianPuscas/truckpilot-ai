/**
 * Locale configuration (docs/I18N.md). Isomorphic: no I/O, safe in the Proxy,
 * server components, client components and tests.
 *
 * Resolution order (server): profiles.locale → `tp_locale` cookie →
 * Accept-Language → DEFAULT_LOCALE. Locales never appear in the URL.
 */

export const LOCALES = ["en", "ro", "ru"] as const;
export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "en";

/** Cookie that remembers the language (also on the sign-in pages, before a session exists). */
export const LOCALE_COOKIE = "tp_locale";
export const LOCALE_COOKIE_MAX_AGE_S = 60 * 60 * 24 * 365;

/** Shown in the language switchers, always in their own language (no flags). */
export const LOCALE_LABELS: Record<Locale, string> = {
  en: "English",
  ro: "Română",
  ru: "Русский",
};

/** BCP 47 tag handed to `Intl` (numbers, dates, plural rules). US company → US English. */
export const INTL_LOCALE: Record<Locale, string> = {
  en: "en-US",
  ro: "ro-RO",
  ru: "ru-RU",
};

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

/** Primary language subtags that map onto a supported locale. */
const LANGUAGE_ALIASES: Record<string, Locale> = {
  en: "en",
  ro: "ro",
  mo: "ro", // legacy "Moldavian" tag
  ru: "ru",
};

/**
 * Picks the best supported locale from an `Accept-Language` header
 * (`"ro-RO,ro;q=0.9,en;q=0.8"` → `"ro"`). `null` when nothing matches.
 */
export function negotiateLocale(acceptLanguage: string | null | undefined): Locale | null {
  if (!acceptLanguage) return null;
  const ranked = acceptLanguage
    .split(",")
    .map((part, index) => {
      const [tag = "", ...params] = part.trim().split(";");
      const qParam = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
      const q = qParam ? Number(qParam.slice(2)) : 1;
      return { tag: tag.trim().toLowerCase(), q: Number.isFinite(q) ? q : 0, index };
    })
    .filter((entry) => entry.tag && entry.tag !== "*" && entry.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index);
  for (const { tag } of ranked) {
    const primary = tag.split("-")[0] ?? "";
    const hit = LANGUAGE_ALIASES[primary];
    if (hit) return hit;
  }
  return null;
}

/** The resolution chain, in one pure function (server + Proxy use it). */
export function resolveLocale(sources: {
  profile?: string | null;
  cookie?: string | null;
  acceptLanguage?: string | null;
}): Locale {
  if (isLocale(sources.profile)) return sources.profile;
  if (isLocale(sources.cookie)) return sources.cookie;
  return negotiateLocale(sources.acceptLanguage) ?? DEFAULT_LOCALE;
}
