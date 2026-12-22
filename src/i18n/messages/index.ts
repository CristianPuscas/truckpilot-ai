/**
 * Message registry: every locale × namespace JSON, imported statically (docs/I18N.md).
 * Server-side only in practice (the client receives the messages of ONE locale through
 * <I18nProvider>); importing this from a client component would bundle all locales.
 * Generated layout — to add a namespace, add the three JSON files and one line per locale here.
 */

import enCommon from "./en/common.json";
import enNav from "./en/nav.json";
import enAuth from "./en/auth.json";
import enDashboard from "./en/dashboard.json";
import enSettings from "./en/settings.json";
import enErrors from "./en/errors.json";
import enDrivers from "./en/drivers.json";
import enFleet from "./en/fleet.json";
import enHos from "./en/hos.json";
import enCycle from "./en/cycle.json";
import enLoads from "./en/loads.json";
import enDocuments from "./en/documents.json";
import enSafety from "./en/safety.json";
import enReports from "./en/reports.json";
import enAssistant from "./en/assistant.json";
import enEmails from "./en/emails.json";
import enCsv from "./en/csv.json";
import roCommon from "./ro/common.json";
import roNav from "./ro/nav.json";
import roAuth from "./ro/auth.json";
import roDashboard from "./ro/dashboard.json";
import roSettings from "./ro/settings.json";
import roErrors from "./ro/errors.json";
import roDrivers from "./ro/drivers.json";
import roFleet from "./ro/fleet.json";
import roHos from "./ro/hos.json";
import roCycle from "./ro/cycle.json";
import roLoads from "./ro/loads.json";
import roDocuments from "./ro/documents.json";
import roSafety from "./ro/safety.json";
import roReports from "./ro/reports.json";
import roAssistant from "./ro/assistant.json";
import roEmails from "./ro/emails.json";
import roCsv from "./ro/csv.json";
import ruCommon from "./ru/common.json";
import ruNav from "./ru/nav.json";
import ruAuth from "./ru/auth.json";
import ruDashboard from "./ru/dashboard.json";
import ruSettings from "./ru/settings.json";
import ruErrors from "./ru/errors.json";
import ruDrivers from "./ru/drivers.json";
import ruFleet from "./ru/fleet.json";
import ruHos from "./ru/hos.json";
import ruCycle from "./ru/cycle.json";
import ruLoads from "./ru/loads.json";
import ruDocuments from "./ru/documents.json";
import ruSafety from "./ru/safety.json";
import ruReports from "./ru/reports.json";
import ruAssistant from "./ru/assistant.json";
import ruEmails from "./ru/emails.json";
import ruCsv from "./ru/csv.json";

export const NAMESPACES = [
  "common",
  "nav",
  "auth",
  "dashboard",
  "settings",
  "errors",
  "drivers",
  "fleet",
  "hos",
  "cycle",
  "loads",
  "documents",
  "safety",
  "reports",
  "assistant",
  "emails",
  "csv",
] as const;
export type Namespace = (typeof NAMESPACES)[number];

/** Namespaces only used on the server (emails, CSV headers): never sent to the browser. */
export const SERVER_ONLY_NAMESPACES = ["emails", "csv"] as const satisfies readonly Namespace[];

/** English is the source of truth for keys and their types. */
const en = {
  common: enCommon,
  nav: enNav,
  auth: enAuth,
  dashboard: enDashboard,
  settings: enSettings,
  errors: enErrors,
  drivers: enDrivers,
  fleet: enFleet,
  hos: enHos,
  cycle: enCycle,
  loads: enLoads,
  documents: enDocuments,
  safety: enSafety,
  reports: enReports,
  assistant: enAssistant,
  emails: enEmails,
  csv: enCsv,
};
export type MessagesSchema = typeof en;

/** A JSON message tree: nested objects whose leaves are ICU message strings. */
export type MessageTree = { [key: string]: string | MessageTree };

export const MESSAGES: Record<"en" | "ro" | "ru", Record<Namespace, MessageTree>> = {
  en,
  ro: {
    common: roCommon,
    nav: roNav,
    auth: roAuth,
    dashboard: roDashboard,
    settings: roSettings,
    errors: roErrors,
    drivers: roDrivers,
    fleet: roFleet,
    hos: roHos,
    cycle: roCycle,
    loads: roLoads,
    documents: roDocuments,
    safety: roSafety,
    reports: roReports,
    assistant: roAssistant,
    emails: roEmails,
    csv: roCsv,
  },
  ru: {
    common: ruCommon,
    nav: ruNav,
    auth: ruAuth,
    dashboard: ruDashboard,
    settings: ruSettings,
    errors: ruErrors,
    drivers: ruDrivers,
    fleet: ruFleet,
    hos: ruHos,
    cycle: ruCycle,
    loads: ruLoads,
    documents: ruDocuments,
    safety: ruSafety,
    reports: ruReports,
    assistant: ruAssistant,
    emails: ruEmails,
    csv: ruCsv,
  },
};
