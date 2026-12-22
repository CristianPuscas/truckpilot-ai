import { Languages } from "lucide-react";

import { LOCALE_LABELS, LOCALES, type Locale } from "@/i18n/config";
import { cn } from "@/lib/utils";
import { setLocaleFormAction } from "@/server/actions/locale";

/**
 * Language picker of the sign-in pages: a plain form with one submit button per
 * language, so it works without JavaScript (see setLocaleFormAction). Labels are
 * each language's own name, no flags.
 */
export function LanguagePicker({ current, label }: { current: Locale; label: string }) {
  return (
    <form action={setLocaleFormAction} className="flex items-center gap-1.5" aria-label={label}>
      <Languages className="size-3.5 text-muted-foreground" aria-hidden />
      {LOCALES.map((locale) => {
        const active = locale === current;
        return (
          <button
            key={locale}
            type="submit"
            name="locale"
            value={locale}
            lang={locale}
            aria-pressed={active}
            disabled={active}
            className={cn(
              "rounded-md px-2 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/40",
              active
                ? "bg-muted text-foreground"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {LOCALE_LABELS[locale]}
          </button>
        );
      })}
    </form>
  );
}
