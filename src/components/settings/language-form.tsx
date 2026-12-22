"use client";

import { Check, Loader2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { useLocale, useT } from "@/i18n/client";
import { LOCALE_LABELS, LOCALES, type Locale } from "@/i18n/config";
import { cn } from "@/lib/utils";
import { setLocale } from "@/server/actions/locale";

/**
 * Settings → Profile → Language. Saves to profiles.locale + the tp_locale cookie;
 * the page re-renders in the new language right away (same action as the user menu).
 */
export function LanguageForm() {
  const t = useT("settings");
  const active = useLocale();
  const [pendingLocale, setPendingLocale] = useState<Locale | null>(null);
  const [pending, startTransition] = useTransition();
  const selected = pending && pendingLocale ? pendingLocale : active;

  function choose(locale: Locale) {
    if (locale === active) return;
    setPendingLocale(locale);
    startTransition(async () => {
      const result = await setLocale(locale);
      if (result.ok) toast.success(t("language.saved", { language: LOCALE_LABELS[locale] }));
      else toast.error(result.error.message);
    });
  }

  return (
    <div className="space-y-3">
      <div role="radiogroup" aria-label={t("language.title")} className="grid gap-2 sm:grid-cols-3">
        {LOCALES.map((locale) => {
          const isSelected = selected === locale;
          return (
            <button
              key={locale}
              type="button"
              role="radio"
              lang={locale}
              aria-checked={isSelected}
              disabled={pending}
              data-locale={locale}
              onClick={() => choose(locale)}
              className={cn(
                "flex items-center justify-between gap-2 rounded-lg border p-3 text-left text-sm font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-70",
                isSelected ? "border-primary/40 bg-accent/60 text-foreground" : "hover:bg-muted",
              )}
            >
              <span>{LOCALE_LABELS[locale]}</span>
              {pending && pendingLocale === locale ? (
                <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />
              ) : isSelected ? (
                <Check className="size-4 text-primary" aria-hidden />
              ) : null}
            </button>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        {t("language.help")}
      </p>
    </div>
  );
}
