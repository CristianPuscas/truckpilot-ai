import { Clock, Route, ShieldCheck } from "lucide-react";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { HtmlLang, I18nProvider } from "@/i18n/client";
import { isLocale, LOCALES } from "@/i18n/config";
import { getTranslatorSync, i18nPayload } from "@/i18n/server";

import { LanguagePicker } from "../../_components/language-picker";
import { LogoMark, Wordmark } from "../../_components/logo-mark";

const HIGHLIGHTS = [
  { icon: Clock, key: "hos" },
  { icon: Route, key: "dispatch" },
  { icon: ShieldCheck, key: "audit" },
] as const;

/**
 * Sign-in pages, prerendered once per language (docs/I18N.md §"Sign-in pages"): the Proxy
 * rewrites /login → /localized/<locale>/login, so the form and every label are in the
 * static HTML and work without JavaScript. The locale comes from the route param, never
 * from request data.
 */
export function generateStaticParams() {
  return LOCALES.map((locale) => ({ locale }));
}

export default async function AuthLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = getTranslatorSync("auth", locale);

  return (
    <I18nProvider value={i18nPayload(locale, ["common", "auth", "errors"])}>
      <HtmlLang />
      <div className="grid min-h-svh lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      {/* Brand panel */}
      <aside className="relative hidden overflow-hidden bg-sidebar text-sidebar-foreground lg:flex lg:flex-col">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              "linear-gradient(to right, #ffffff 1px, transparent 1px), linear-gradient(to bottom, #ffffff 1px, transparent 1px)",
            backgroundSize: "44px 44px",
            maskImage: "radial-gradient(ellipse 80% 70% at 30% 40%, #000 30%, transparent 100%)",
          }}
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -top-40 -left-32 size-[560px] rounded-full bg-blue-600/25 blur-3xl"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -right-40 -bottom-48 size-[520px] rounded-full bg-sky-500/10 blur-3xl"
        />
        <svg
          aria-hidden
          viewBox="0 0 600 400"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[42%] w-full opacity-40"
        >
          <defs>
            <linearGradient id="auth-road" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#3B82F6" stopOpacity="0" />
              <stop offset="1" stopColor="#3B82F6" stopOpacity="0.55" />
            </linearGradient>
          </defs>
          <path d="M270 0 L120 400 M330 0 L480 400" stroke="url(#auth-road)" strokeWidth="2" fill="none" />
          <path d="M300 40 V400" stroke="url(#auth-road)" strokeWidth="2" strokeDasharray="14 18" fill="none" />
        </svg>

        <div className="relative z-10 flex flex-1 flex-col justify-between p-10 xl:p-14">
          <Wordmark tone="light" tagline={t("brand.tagline")} />

          <div className="max-w-lg space-y-10">
            <div className="space-y-4">
              <p className="text-xs font-medium tracking-[0.18em] text-blue-300/90 uppercase">
                {t("brand.eyebrow")}
              </p>
              <h2 className="text-3xl leading-tight font-semibold tracking-tight text-white xl:text-[2.1rem]">
                {t("brand.headline")}
              </h2>
              <p className="text-sm leading-relaxed text-sidebar-muted">{t("brand.lead")}</p>
            </div>

            <ul className="space-y-5">
              {HIGHLIGHTS.map(({ icon: Icon, key }) => (
                <li key={key} className="flex gap-4">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] ring-1 ring-white/10">
                    <Icon className="size-[18px] text-blue-300" aria-hidden />
                  </span>
                  <div className="space-y-0.5">
                    <p className="text-sm font-medium text-white">{t(`brand.highlights.${key}.title`)}</p>
                    <p className="text-[13px] leading-relaxed text-sidebar-muted">
                      {t(`brand.highlights.${key}.body`)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <p className="text-xs text-sidebar-muted">{t("brand.footer")}</p>
        </div>
      </aside>

      {/* Form panel */}
      <main className="flex min-h-svh flex-col bg-background">
        <div className="flex items-center justify-between gap-4 px-6 pt-6 sm:px-10">
          <div className="flex items-center gap-2.5 lg:invisible">
            <LogoMark className="size-8" />
            <span className="text-sm font-semibold tracking-tight">
              TruckPilot <span className="text-primary">AI</span>
            </span>
          </div>
          <LanguagePicker current={locale} label={t("language.label")} />
        </div>
        <div className="flex flex-1 items-center justify-center px-6 py-12 sm:px-10">
          <div className="w-full max-w-[400px]">{children}</div>
        </div>
        <footer className="px-6 pb-6 text-center text-xs text-muted-foreground sm:px-10 lg:text-left">
          {t("needAccess")}
        </footer>
      </main>
      </div>
    </I18nProvider>
  );
}
