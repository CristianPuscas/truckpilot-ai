import { describe, expect, it } from "vitest";

import { MESSAGES } from "@/i18n/messages";
import { createTranslator } from "@/i18n/translator";

import { localizeActivityTitle } from "./activity-title";

const tr = (locale: "en" | "ro" | "ru") =>
  [createTranslator(locale, "dashboard", MESSAGES[locale]), createTranslator(locale, "common", MESSAGES[locale])] as const;

describe("localizeActivityTitle", () => {
  it("re-assembles the view's English titles in the user's language", () => {
    const [t, c] = tr("ro");
    expect(localizeActivityTitle("load_status", "Load L-1001: Picked up → In transit", t, c)).toBe(
      "Cursa L-1001: Încărcată → În tranzit",
    );
    expect(localizeActivityTitle("duty_status", "Ann Lee: Driving", t, c)).toBe("Ann Lee: Condus (D)");
    const [tRu, cRu] = tr("ru");
    expect(localizeActivityTitle("load_created", "Load L-7 created", tRu, cRu)).toBe("Рейс L-7 создан");
    expect(localizeActivityTitle("correction_approved", "Log correction approved — Bo", tRu, cRu)).toBe(
      "Исправление журнала одобрено — Bo",
    );
  });

  it("keeps English unchanged and passes unknown shapes through", () => {
    const [t, c] = tr("en");
    expect(localizeActivityTitle("load_status", "Load L-1: Assigned → Dispatched", t, c)).toBe(
      "Load L-1: Assigned → Dispatched",
    );
    const [tRo, cRo] = tr("ro");
    expect(localizeActivityTitle("something_new", "Whatever happened", tRo, cRo)).toBe("Whatever happened");
    expect(localizeActivityTitle("load_status", "Load L-1: Weird → Status", tRo, cRo)).toBe("Load L-1: Weird → Status");
  });
});
