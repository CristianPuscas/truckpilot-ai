import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { isLocale, type Locale } from "@/i18n/config";
import { getTranslatorSync } from "@/i18n/server";
import { createClient } from "@/lib/supabase/server";

import { AuthHeading } from "../../../_components/auth-heading";
import { SetPasswordForm } from "./set-password-form";

type Params = Promise<{ locale: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  const t = getTranslatorSync("auth", isLocale(locale) ? locale : "en");
  return { title: t("meta.setPassword") };
}

export default async function SetPasswordPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const { locale } = await params;
  return (
    <Suspense fallback={<SetPasswordSkeleton />}>
      <SetPasswordContent searchParams={searchParams} locale={isLocale(locale) ? locale : "en"} />
    </Suspense>
  );
}

async function SetPasswordContent({ searchParams, locale }: { searchParams: SearchParams; locale: Locale }) {
  const t = getTranslatorSync("auth", locale);
  const [params, supabase] = await Promise.all([searchParams, createClient()]);
  const { data } = await supabase.auth.getClaims();
  const email = typeof data?.claims?.email === "string" ? data.claims.email : null;

  if (!data?.claims?.sub) {
    return (
      <>
        <AuthHeading title={t("setPassword.expiredTitle")} description={t("setPassword.expiredDescription")} />
        <div className="space-y-3">
          <Button asChild size="lg" className="h-10 w-full">
            <Link href="/forgot-password">{t("setPassword.requestNew")}</Link>
          </Button>
          <Button asChild variant="ghost" className="h-10 w-full text-muted-foreground">
            <Link href="/login">{t("backToSignIn")}</Link>
          </Button>
        </div>
      </>
    );
  }

  const temporary = params.reason === "temporary";
  return (
    <>
      <AuthHeading
        title={temporary ? t("setPassword.temporaryTitle") : t("setPassword.title")}
        description={temporary ? t("setPassword.temporaryDescription") : t("setPassword.description")}
      />
      <SetPasswordForm email={email} />
    </>
  );
}

function SetPasswordSkeleton() {
  return (
    <div className="space-y-6" aria-hidden>
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-10 w-full" />
    </div>
  );
}
