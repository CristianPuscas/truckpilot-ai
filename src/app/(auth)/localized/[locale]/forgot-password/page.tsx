import type { Metadata } from "next";

import { isLocale } from "@/i18n/config";
import { getTranslatorSync } from "@/i18n/server";

import { AuthHeading } from "../../../_components/auth-heading";
import { ForgotPasswordForm } from "./forgot-password-form";

type Params = Promise<{ locale: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  const t = getTranslatorSync("auth", isLocale(locale) ? locale : "en");
  return { title: t("meta.resetPassword") };
}

export default async function ForgotPasswordPage({ params }: { params: Params }) {
  const { locale } = await params;
  const t = getTranslatorSync("auth", isLocale(locale) ? locale : "en");
  return (
    <>
      <AuthHeading title={t("forgot.title")} description={t("forgot.description")} />
      <ForgotPasswordForm />
    </>
  );
}
