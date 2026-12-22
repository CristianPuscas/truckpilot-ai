import { ShieldX } from "lucide-react";
import Link from "next/link";

import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Msg } from "@/i18n/client";

export default function Forbidden() {
  return (
    <EmptyState
      variant="card"
      icon={ShieldX}
      title={<Msg ns="errors" k="forbidden.title" />}
      description={<Msg ns="errors" k="forbidden.description" />}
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
