import "server-only";

import { cookies } from "next/headers";

import { isLocale, LOCALE_COOKIE, LOCALE_COOKIE_MAX_AGE_S } from "./config";

/**
 * Remembers the UI language in the `tp_locale` cookie (server actions / route handlers
 * only — cookies can't be set while rendering). Used by the language switcher and by
 * sign-in / sign-out so the sign-in pages speak the user's language.
 */
export async function writeLocaleCookie(locale: string): Promise<void> {
  if (!isLocale(locale)) return;
  const store = await cookies();
  store.set(LOCALE_COOKIE, locale, {
    path: "/",
    sameSite: "lax",
    httpOnly: true,
    secure: (process.env.APP_URL ?? "").startsWith("https://"),
    maxAge: LOCALE_COOKIE_MAX_AGE_S,
  });
}
