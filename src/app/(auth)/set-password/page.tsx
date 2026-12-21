import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { createClient } from "@/lib/supabase/server";

import { AuthHeading } from "../_components/auth-heading";
import { SetPasswordForm } from "./set-password-form";

export const metadata: Metadata = { title: "Set password" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default function SetPasswordPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<SetPasswordSkeleton />}>
      <SetPasswordContent searchParams={searchParams} />
    </Suspense>
  );
}

async function SetPasswordContent({ searchParams }: { searchParams: SearchParams }) {
  const [params, supabase] = await Promise.all([searchParams, createClient()]);
  const { data } = await supabase.auth.getClaims();
  const email = typeof data?.claims?.email === "string" ? data.claims.email : null;

  if (!data?.claims?.sub) {
    return (
      <>
        <AuthHeading
          title="Link expired"
          description="This password link is invalid or has already been used. Request a new link, or ask your administrator to send a new invitation."
        />
        <div className="space-y-3">
          <Button asChild size="lg" className="h-10 w-full">
            <Link href="/forgot-password">Request a new link</Link>
          </Button>
          <Button asChild variant="ghost" className="h-10 w-full text-muted-foreground">
            <Link href="/login">Back to sign in</Link>
          </Button>
        </div>
      </>
    );
  }

  const temporary = params.reason === "temporary";
  return (
    <>
      <AuthHeading
        title={temporary ? "Choose a new password" : "Set your password"}
        description={
          temporary
            ? "You signed in with a temporary password. Replace it with one only you know."
            : "Choose a strong password to finish setting up your account."
        }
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
