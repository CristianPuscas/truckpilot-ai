import type { Metadata } from "next";

import { ChangePasswordForm } from "@/components/settings/change-password-form";
import { ProfileForm } from "@/components/settings/profile-form";
import { SettingsSection } from "@/components/settings/section-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { ROLE_DESCRIPTIONS } from "@/lib/auth/roles";
import { getMyProfile } from "@/server/queries/users";

export const metadata: Metadata = { title: "Profile · Settings" };

export default async function ProfileSettingsPage() {
  const profile = await getMyProfile();

  return (
    <div className="space-y-10">
      <SettingsSection title="Your profile" description="How colleagues see you across TruckPilot AI.">
        <div className="mb-6 flex items-center justify-between gap-4 rounded-lg bg-muted/60 px-4 py-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">Role</p>
            <p className="text-xs text-muted-foreground">{ROLE_DESCRIPTIONS[profile.role]}</p>
          </div>
          <StatusBadge domain="role" value={profile.role} />
        </div>
        <ProfileForm
          email={profile.email}
          defaultValues={{ fullName: profile.fullName, phone: profile.phone ?? "" }}
        />
      </SettingsSection>

      <SettingsSection
        title="Password"
        description="Use at least 12 characters. You'll stay signed in on this device after changing it."
      >
        <ChangePasswordForm />
      </SettingsSection>
    </div>
  );
}
