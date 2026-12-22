import { AlertCircle, Info } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";

import { AuthHeading } from "../_components/auth-heading";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const NOTICES: Record<string, { tone: "error" | "info"; text: string }> = {
  inactive: {
    tone: "error",
    text: "Your account is deactivated or has no access. Contact your administrator.",
  },
  expired: { tone: "info", text: "Your session has ended. Sign in again to continue." },
  idle: { tone: "info", text: "You were signed out after a period of inactivity. Sign in again to continue." },
  link_invalid: {
    tone: "error",
    text: "That link is invalid or has expired. Request a new one or ask your administrator.",
  },
  password_updated: { tone: "info", text: "Your password was updated. Sign in with your new password." },
};

export default function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <>
      <AuthHeading title="Sign in" description="Use your company email and password." />
      {/*
        The form itself is in the static shell so it renders (and POSTs to its
        server action) even without JavaScript. Only the URL-dependent bits
        (`next`, notice) stream in; without JS the server action falls back to
        the Referer for `next`.
      */}
      <LoginForm
        params={
          <Suspense fallback={null}>
            <LoginParams searchParams={searchParams} />
          </Suspense>
        }
      />
    </>
  );
}

async function LoginParams({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const next = typeof params.next === "string" ? params.next : undefined;
  const errorKey = typeof params.error === "string" ? params.error : undefined;
  const notice = errorKey ? NOTICES[errorKey] : undefined;
  return (
    <>
      {next ? <input type="hidden" name="next" value={next} /> : null}
      {notice ? (
        <Alert
          variant={notice.tone === "error" ? "destructive" : "default"}
          className="group-data-[error]/login:hidden"
        >
          {notice.tone === "error" ? <AlertCircle aria-hidden /> : <Info aria-hidden />}
          <AlertDescription>{notice.text}</AlertDescription>
        </Alert>
      ) : null}
    </>
  );
}
