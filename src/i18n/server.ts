import "server-only";

import { cookies, headers } from "next/headers";
import { cache } from "react";

import { getCurrentStaff } from "@/lib/auth/session";

import { DEFAULT_LOCALE, LOCALE_COOKIE, resolveLocale, type Locale } from "./config";
import { createFormatter, type Formatter } from "./format";
import { MESSAGES, NAMESPACES, SERVER_ONLY_NAMESPACES, type MessageTree, type Namespace } from "./messages";
import { createTranslator, type Translator } from "./translator";
import type { I18nPayload } from "./types";

/**
 * Server-side i18n (docs/I18N.md).
 *
 * `getLocale()` reads the session and request data, so under Cache Components call it
 * (and `getT` / `getFormatter` without an explicit locale) only where the session may be
 * read: inside a <Suspense> boundary, in a request-time page, a server action or a route
 * handler. Pages that know their locale statically (the sign-in pages) pass it in.
 */

/** profiles.locale → `tp_locale` cookie → Accept-Language → "en". Cached per request. */
export const getLocale = cache(async (): Promise<Locale> => {
  const [staff, cookieStore, headerList] = await Promise.all([getCurrentStaff(), cookies(), headers()]);
  return resolveLocale({
    profile: staff?.locale ?? null,
    cookie: cookieStore.get(LOCALE_COOKIE)?.value ?? null,
    acceptLanguage: headerList.get("accept-language"),
  });
});

/** Translator for one namespace. Missing keys fall back to English, then to the key. */
export async function getT<N extends Namespace>(namespace: N, locale?: Locale): Promise<Translator<N>> {
  const resolved = locale ?? (await getLocale());
  return getTranslatorSync(namespace, resolved);
}

/** Synchronous variant when the locale is already known (static sign-in pages, emails, CSV). */
export function getTranslatorSync<N extends Namespace>(namespace: N, locale: Locale): Translator<N> {
  return createTranslator(locale, namespace, MESSAGES[locale], MESSAGES[DEFAULT_LOCALE]);
}

/** Locale-bound date/number/duration formatters. */
export async function getFormatter(locale?: Locale): Promise<Formatter> {
  return createFormatter(locale ?? (await getLocale()));
}

/**
 * Messages the browser needs for one locale: `namespaces`, or every namespace except
 * the server-only ones.
 */
export function clientMessages(
  locale: Locale,
  namespaces?: readonly Namespace[],
): Partial<Record<Namespace, MessageTree>> {
  const out: Partial<Record<Namespace, MessageTree>> = {};
  for (const ns of namespaces ?? NAMESPACES) {
    if (!namespaces && (SERVER_ONLY_NAMESPACES as readonly string[]).includes(ns)) continue;
    out[ns] = MESSAGES[locale][ns];
  }
  return out;
}

export function i18nPayload(locale: Locale, namespaces?: readonly Namespace[]): I18nPayload {
  return { locale, messages: clientMessages(locale, namespaces) };
}

/**
 * Payload for <I18nProvider>: create the promise in a layout WITHOUT awaiting it
 * (like `getCurrentStaff()` for <StaffProvider>); client components that call `useT`
 * suspend until it resolves, so they must sit behind a <Suspense> boundary.
 */
export async function getI18nPayload(): Promise<I18nPayload> {
  return i18nPayload(await getLocale());
}

/**
 * Next `generateMetadata` helper: `export const generateMetadata = metadataTitle("dashboard", "meta.title")`.
 * Reads the locale at request time (fine: every app page is request-time anyway).
 */
export function metadataTitle<N extends Namespace>(namespace: N, key: Parameters<Translator<N>>[0]) {
  return async () => {
    const t = await getT(namespace);
    return { title: t(key) };
  };
}
