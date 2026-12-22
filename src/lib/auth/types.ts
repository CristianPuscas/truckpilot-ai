import type { Locale } from "@/i18n/config";

import type { AppRole } from "./roles";

/** The signed-in staff member, as exposed to server and client code. */
export type StaffSession = {
  userId: string;
  email: string;
  fullName: string;
  role: AppRole;
  /** UI language from profiles.locale (docs/I18N.md). */
  locale: Locale;
};
