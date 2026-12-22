"use client";

import { createContext, Suspense, use, useEffect, useMemo, type ReactNode } from "react";

import { DEFAULT_LOCALE, type Locale } from "./config";
import { createFormatter, type Formatter } from "./format";
import type { Namespace } from "./messages";
import { createTranslator, type MessageKey, type MessageValues, type Translator } from "./translator";
import type { I18nPayload } from "./types";

/**
 * Client-side i18n (docs/I18N.md).
 *
 * <I18nProvider value={getI18nPayload()}> — the (app) layout passes a promise (created,
 * not awaited, so the static shell stays static); the sign-in layout passes a resolved
 * payload for its statically known locale. `useT` / `useFormatter` / `useLocale` call
 * `use()` on it, so with a promise they suspend: render them behind a <Suspense>
 * boundary (every page's loading.tsx is one), or use <Msg> for single strings in
 * static-shell UI — it carries its own boundary.
 */

const I18nContext = createContext<Promise<I18nPayload> | I18nPayload | null>(null);

export function I18nProvider({
  value,
  children,
}: {
  value: Promise<I18nPayload> | I18nPayload;
  children: ReactNode;
}) {
  return <I18nContext value={value}>{children}</I18nContext>;
}

function isPromise<T>(value: unknown): value is Promise<T> {
  return typeof (value as { then?: unknown } | null)?.then === "function";
}

export function useI18nPayload(): I18nPayload {
  const value = use(I18nContext);
  if (!value) throw new Error("useT/useLocale must be used within an <I18nProvider>");
  return isPromise<I18nPayload>(value) ? use(value) : value;
}

export function useLocale(): Locale {
  return useI18nPayload().locale;
}

export function useT<N extends Namespace>(namespace: N): Translator<N> {
  const payload = useI18nPayload();
  return useMemo(
    () => createTranslator(payload.locale, namespace, payload.messages),
    [payload, namespace],
  );
}

/**
 * Translates message tokens (`msgToken`, used by zod schemas) and passes plain strings
 * through. Safe outside a provider (returns messages unchanged), so shared primitives
 * like <FieldError> can use it.
 */
export function useMessageTranslator(): (message: string | null | undefined) => string {
  const value = use(I18nContext);
  const payload = value ? (isPromise<I18nPayload>(value) ? use(value) : value) : null;
  return useMemo(() => {
    if (!payload) return (message) => message ?? "";
    const t = createTranslator(payload.locale, "errors", payload.messages);
    return (message) => t.message(message);
  }, [payload]);
}

export function useFormatter(): Formatter {
  const { locale } = useI18nPayload();
  return useMemo(() => createFormatter(locale ?? DEFAULT_LOCALE), [locale]);
}

function MsgInner<N extends Namespace>({
  ns,
  k,
  values,
  fallback,
}: {
  ns: N;
  k: MessageKey<N>;
  values?: MessageValues;
  fallback: ReactNode;
}) {
  const value = use(I18nContext);
  const payload = value ? (isPromise<I18nPayload>(value) ? use(value) : value) : null;
  if (!payload) return <>{fallback}</>; // outside a provider (e.g. Next's default 404)
  const t = createTranslator(payload.locale, ns, payload.messages);
  return <>{t(k, values)}</>;
}

/**
 * One translated string that can sit in the static shell (page titles, sidebar
 * labels): it suspends behind its own boundary, showing `fallback` (default: nothing)
 * until the locale is known. Values must be serializable when passed from a server
 * component.
 */
export function Msg<N extends Namespace>({
  ns,
  k,
  values,
  fallback = null,
}: {
  ns: N;
  k: MessageKey<N>;
  values?: MessageValues;
  fallback?: ReactNode;
}) {
  return (
    <Suspense fallback={fallback}>
      <MsgInner ns={ns} k={k} values={values} fallback={fallback} />
    </Suspense>
  );
}

function InlineScript({ html }: { html: string }) {
  return (
    <script
      type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

function HtmlLangInner() {
  const { locale } = useI18nPayload();
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  // Runs while the HTML is parsed (full page loads), before hydration; the effect
  // covers client-side language switches. CSP allows inline scripts (next.config.ts).
  return <InlineScript html={`document.documentElement.lang=${JSON.stringify(locale)}`} />;
}

/** Makes `<html lang>` follow the resolved locale (the root layout is static, `lang="en"`). */
export function HtmlLang() {
  return (
    <Suspense fallback={null}>
      <HtmlLangInner />
    </Suspense>
  );
}
