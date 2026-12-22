import { Compass } from "lucide-react";
import Link from "next/link";

import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Msg } from "@/i18n/client";

export default function NotFound() {
  return (
    <EmptyState
      variant="card"
      icon={Compass}
      title={<Msg ns="errors" k="notFound.title" />}
      description={<Msg ns="errors" k="notFound.description" />}
      action={
        <Button asChild variant="outline" size="sm">
          <Link href="/dashboard">
            <Msg ns="errors" k="backToDashboard" />
          </Link>
        </Button>
      }
      className="mt-6"
    />
  );
}
