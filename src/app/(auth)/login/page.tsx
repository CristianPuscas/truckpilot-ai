import type { Metadata } from "next";
import { Suspense } from "react";

import { Skeleton } from "@/components/ui/skeleton";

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
      <Suspense fallback={<LoginFormSkeleton />}>
        <LoginFormFromParams searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function LoginFormFromParams({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const next = typeof params.next === "string" ? params.next : undefined;
  const errorKey = typeof params.error === "string" ? params.error : undefined;
  const notice = errorKey ? NOTICES[errorKey] : undefined;
  return <LoginForm next={next} notice={notice} />;
}

function LoginFormSkeleton() {
  return (
    <div className="space-y-6" aria-hidden>
      <div className="space-y-2">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-9 w-full" />
      </div>
      <div className="space-y-2">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-9 w-full" />
      </div>
      <Skeleton className="h-10 w-full" />
    </div>
  );
}
