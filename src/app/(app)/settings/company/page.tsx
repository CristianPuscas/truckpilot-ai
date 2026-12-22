import { Building2 } from "lucide-react";
import { rolesForRoute } from "@/components/layout/nav-config";
import { CompanySettingsForm } from "@/components/settings/company-settings-form";
import { EmptyState } from "@/components/shared/empty-state";
import { getT, metadataTitle } from "@/i18n/server";
import { requireRole } from "@/lib/auth/session";
import { getCompanySettings, toCompanySettingsFormValues } from "@/server/queries/settings";

export const generateMetadata = metadataTitle("settings", "company.meta");

export default async function CompanySettingsPage() {
  await requireRole(rolesForRoute("/settings/company"));
  const settings = await getCompanySettings();

  if (!settings) {
    const t = await getT("settings");
    return (
      <EmptyState
        variant="card"
        icon={Building2}
        title={t("company.missingTitle")}
        description={t("company.missingDescription")}
      />
    );
  }

  return <CompanySettingsForm defaultValues={toCompanySettingsFormValues(settings)} />;
}
