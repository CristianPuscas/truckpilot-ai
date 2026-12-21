import { Building2 } from "lucide-react";
import type { Metadata } from "next";

import { rolesForRoute } from "@/components/layout/nav-config";
import { CompanySettingsForm } from "@/components/settings/company-settings-form";
import { EmptyState } from "@/components/shared/empty-state";
import { requireRole } from "@/lib/auth/session";
import { getCompanySettings, toCompanySettingsFormValues } from "@/server/queries/settings";

export const metadata: Metadata = { title: "Company · Settings" };

export default async function CompanySettingsPage() {
  await requireRole(rolesForRoute("/settings/company"));
  const settings = await getCompanySettings();

  if (!settings) {
    return (
      <EmptyState
        variant="card"
        icon={Building2}
        title="Company settings are missing"
        description="The company_settings row was not found. Apply the database migrations, then reload this page."
      />
    );
  }

  return <CompanySettingsForm defaultValues={toCompanySettingsFormValues(settings)} />;
}
