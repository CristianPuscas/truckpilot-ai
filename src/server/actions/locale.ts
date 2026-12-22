"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { isLocale, type Locale } from "@/i18n/config";
import { writeLocaleCookie } from "@/i18n/cookie";
import { getT } from "@/i18n/server";
import { getCurrentStaff } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { fail, ok, type ActionResult } from "@/lib/utils/action-result";

/**
 * Switches the UI language (docs/I18N.md): remembers it in the `tp_locale` cookie and,
 * when signed in, in the user's own `profiles.locale` (self-service; RLS + the
 * profile guard allow only the user to change it). Setting a cookie in a server action
 * makes Next re-render the current route, so the UI switches without a reload.
 */
export async function setLocale(locale: string): Promise<ActionResult<{ locale: Locale }>> {
  if (!isLocale(locale)) {
    const t = await getT("errors");
    return fail("VALIDATION", t("locale.unsupported"));
  }

  const staff = await getCurrentStaff();
  if (staff && staff.locale !== locale) {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("profiles")
      .update({ locale })
      .eq("id", staff.userId)
      .select("id");
    if (error || !data?.length) {
      const t = await getT("errors", locale);
      console.warn(`[i18n] saving profiles.locale failed: ${error?.code ?? "no row"}`);
      // Still switch this browser; the profile keeps the previous language.
      await writeLocaleCookie(locale);
      return fail("UNKNOWN", t("locale.saveFailed"));
    }
  }

  await writeLocaleCookie(locale);
  return ok({ locale });
}

/** Sign-in pages the picker may return to (the Proxy serves them per language). */
const PICKER_PAGES = ["/login", "/forgot-password", "/set-password"];

/**
 * The sign-in pages' language picker (`<form action>`, one submit button per language;
 * works without JavaScript). The Proxy picked this page's language before the cookie
 * changed, so it redirects back to the same public URL (path + query from the Referer,
 * allow-listed) to be served again in the new language.
 */
export async function setLocaleFormAction(formData: FormData): Promise<void> {
  const value = formData.get("locale");
  if (typeof value === "string") await setLocale(value);

  let target = "/login";
  const referer = (await headers()).get("referer");
  if (referer) {
    try {
      const url = new URL(referer);
      if (PICKER_PAGES.includes(url.pathname)) target = `${url.pathname}${url.search}`;
    } catch {
      // keep /login
    }
  }
  redirect(target);
}
