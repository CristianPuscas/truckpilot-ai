import { AlertCircle, Info } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { isLocale, type Locale } from "@/i18n/config";
import { getTranslatorSync } from "@/i18n/server";

import { AuthHeading } from "../../../_components/auth-heading";
import { LoginForm } from "./login-form";

type Params = Promise<{ locale: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const NOTICES = {
  inactive: "error",
  expired: "info",
  idle: "info",
  link_invalid: "error",
  password_updated: "info",
} as const satisfies Record<string, "error" | "info">;

function localeOf(value: string): Locale {
  return isLocale(value) ? value : "en";
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const t = getTranslatorSync("auth", localeOf((await params).locale));
  return { title: t("meta.signIn") };
}

export default async function LoginPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const locale = localeOf((await params).locale);
  const t = getTranslatorSync("auth", locale);
  return (
    <>
      <AuthHeading title={t("login.title")} description={t("login.description")} />
      {/*
        The form itself is in the static shell so it renders (and POSTs to its
        server action) even without JavaScript. Only the URL-dependent bits
        (`next`, notice) stream in; without JS the server action falls back to
        the Referer for `next`.
      */}
      <LoginForm
        params={
          <Suspense fallback={null}>
            <LoginParams searchParams={searchParams} locale={locale} />
          </Suspense>
        }
      />
    </>
  );
}

async function LoginParams({ searchParams, locale }: { searchParams: SearchParams; locale: Locale }) {
  const params = await searchParams;
  const next = typeof params.next === "string" ? params.next : undefined;
  const errorKey = typeof params.error === "string" ? params.error : undefined;
  const tone = errorKey && errorKey in NOTICES ? NOTICES[errorKey as keyof typeof NOTICES] : undefined;
  const t = getTranslatorSync("auth", locale);
  return (
    <>
      {next ? <input type="hidden" name="next" value={next} /> : null}
      {tone && errorKey ? (
        <Alert variant={tone === "error" ? "destructive" : "default"} className="group-data-[error]/login:hidden">
          {tone === "error" ? <AlertCircle aria-hidden /> : <Info aria-hidden />}
          <AlertDescription>{t.dynamic(`login.notices.${errorKey}`)}</AlertDescription>
        </Alert>
      ) : null}
    </>
  );
}
