import { ChangePasswordForm } from "@/components/settings/change-password-form";
import { LanguageForm } from "@/components/settings/language-form";
import { ProfileForm } from "@/components/settings/profile-form";
import { SettingsSection } from "@/components/settings/section-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { getT, metadataTitle } from "@/i18n/server";
import { getMyProfile } from "@/server/queries/users";

export const generateMetadata = metadataTitle("settings", "profile.meta");

export default async function ProfileSettingsPage() {
  const [profile, t, common] = await Promise.all([
    getMyProfile(),
    getT("settings"),
    getT("common"),
  ]);

  return (
    <div className="space-y-10">
      <SettingsSection title={t("profile.title")} description={t("profile.description")}>
        <div className="mb-6 flex items-center justify-between gap-4 rounded-lg bg-muted/60 px-4 py-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">{t("profile.role")}</p>
            <p className="text-xs text-muted-foreground">{common.dynamic(`roles.${profile.role}.description`)}</p>
          </div>
          <StatusBadge domain="role" value={profile.role} />
        </div>
        <ProfileForm
          email={profile.email}
          defaultValues={{ fullName: profile.fullName, phone: profile.phone ?? "" }}
        />
      </SettingsSection>

      <SettingsSection title={t("language.title")} description={t("language.description")}>
        <LanguageForm />
      </SettingsSection>

      <SettingsSection title={t("password.title")} description={t("password.description")}>
        <ChangePasswordForm />
      </SettingsSection>
    </div>
  );
}
