import { describe, expect, it } from "vitest";

import { negotiateLocale, resolveLocale } from "../config";
import { createFormatter } from "../format";
import { formatMessage, MessageSyntaxError, messageSignature, pluralRules } from "../icu";
import { createTranslator, isMsgToken, msgToken, parseMsgToken } from "../translator";

const ro = (m: string, v = {}) => formatMessage(m, v, "ro-RO");
const ru = (m: string, v = {}) => formatMessage(m, v, "ru-RU");
const en = (m: string, v = {}) => formatMessage(m, v, "en-US");

describe("plural rules", () => {
  it("Romanian has one / few / other", () => {
    expect(pluralRules("ro-RO").resolvedOptions().pluralCategories.sort()).toEqual(["few", "one", "other"]);
    const m = "{count, plural, one {# zi} few {# zile} other {# de zile}}";
    expect(ro(m, { count: 1 })).toBe("1 zi");
    expect(ro(m, { count: 0 })).toBe("0 zile");
    expect(ro(m, { count: 7 })).toBe("7 zile");
    expect(ro(m, { count: 19 })).toBe("19 zile");
    expect(ro(m, { count: 20 })).toBe("20 de zile");
    expect(ro(m, { count: 101 })).toBe("101 zile");
    expect(ro(m, { count: 120 })).toBe("120 de zile");
  });

  it("Russian has one / few / many / other", () => {
    expect(pluralRules("ru-RU").resolvedOptions().pluralCategories.sort()).toEqual(["few", "many", "one", "other"]);
    const m = "{count, plural, one {# день} few {# дня} many {# дней} other {# дня}}";
    expect(ru(m, { count: 1 })).toBe("1 день");
    expect(ru(m, { count: 21 })).toBe("21 день");
    expect(ru(m, { count: 2 })).toBe("2 дня");
    expect(ru(m, { count: 24 })).toBe("24 дня");
    expect(ru(m, { count: 5 })).toBe("5 дней");
    expect(ru(m, { count: 11 })).toBe("11 дней");
    expect(ru(m, { count: 14 })).toBe("14 дней");
    expect(ru(m, { count: 1.5 })).toBe("1,5 дня");
  });

  it("English has one / other and exact matches win", () => {
    const m = "{count, plural, =0 {no days} one {# day} other {# days}}";
    expect(en(m, { count: 0 })).toBe("no days");
    expect(en(m, { count: 1 })).toBe("1 day");
    expect(en(m, { count: 1234 })).toBe("1,234 days");
  });
});

describe("message format", () => {
  it("interpolates and formats numbers per locale", () => {
    expect(en("{a} of {b}", { a: "x", b: 12345 })).toBe("x of 12,345");
    expect(ru("{a} из {b}", { a: "x", b: 12345 })).toBe("x из 12\u00a0345");
    expect(en("missing {x}")).toBe("missing ");
  });

  it("supports select, nested arguments and tags", () => {
    const m = "{kind, select, truck {Truck {id}} other {Trailer {id}}}";
    expect(en(m, { kind: "truck", id: "T-1" })).toBe("Truck T-1");
    expect(en(m, { kind: "x", id: "R-2" })).toBe("Trailer R-2");
    expect(en("Hi <b>{name}</b>!", { name: "Ann" })).toBe("Hi Ann!");
    expect(en("<12 h and a # sign")).toBe("<12 h and a # sign");
    expect(en("don't")).toBe("don't");
  });

  it("rejects malformed messages", () => {
    expect(() => en("{oops")).toThrow(MessageSyntaxError);
    expect(() => en("{n, plural, one {x}}", { n: 1 })).toThrow(MessageSyntaxError);
    expect(() => en("<b>open")).toThrow(MessageSyntaxError);
  });

  it("reports the placeholder signature", () => {
    expect(messageSignature("<b>{a}</b> {n, plural, one {# {c}} other {#}}")).toEqual({
      args: ["a", "c", "n"],
      tags: ["b"],
    });
  });
});

describe("translator", () => {
  const catalog = { common: { a: { b: "Hello {name}" }, n: "{count, plural, one {# row} other {# rows}}" } };
  const t = createTranslator("en", "common", catalog as never);

  it("looks up dotted keys and falls back to the key", () => {
    expect(t("a.b" as never, { name: "Ann" })).toBe("Hello Ann");
    expect(t.dynamic("a.zzz", undefined, "fallback")).toBe("fallback");
    expect(t.has("a.b")).toBe(true);
  });

  it("round-trips message tokens", () => {
    const token = msgToken("common", "n" as never, { count: 2 });
    expect(isMsgToken(token)).toBe(true);
    expect(parseMsgToken(token)).toEqual({ namespace: "common", key: "n", values: { count: 2 } });
    expect(t.message(token)).toBe("2 rows");
    expect(t.message("Plain text")).toBe("Plain text");
  });
});

describe("locale resolution", () => {
  it("negotiates Accept-Language", () => {
    expect(negotiateLocale("ro-RO,ro;q=0.9,en;q=0.8")).toBe("ro");
    expect(negotiateLocale("de-DE,ru;q=0.5,en;q=0.4")).toBe("ru");
    expect(negotiateLocale("en;q=0.2, ru;q=0.9")).toBe("ru");
    expect(negotiateLocale("de, fr")).toBeNull();
    expect(negotiateLocale("")).toBeNull();
  });

  it("prefers profile, then cookie, then Accept-Language, then en", () => {
    expect(resolveLocale({ profile: "ru", cookie: "ro", acceptLanguage: "en" })).toBe("ru");
    expect(resolveLocale({ profile: null, cookie: "ro", acceptLanguage: "ru" })).toBe("ro");
    expect(resolveLocale({ cookie: "xx", acceptLanguage: "ru-RU" })).toBe("ru");
    expect(resolveLocale({})).toBe("en");
  });
});

describe("formatter", () => {
  it("formats money, numbers and durations per locale; h:mm stays numeric", () => {
    expect(createFormatter("en").money(123456)).toBe("$1,234.56");
    expect(createFormatter("ro").money(123456)).toBe("1.234,56\u00a0$");
    expect(createFormatter("ru").duration(630)).toBe("10 ч 30 мин");
    expect(createFormatter("ro").duration(45)).toBe("45 min");
    expect(createFormatter("ru").durationClock(630)).toBe("10:30");
    expect(createFormatter("ro").calendarDate("2026-12-18", "short")).toBe("18 dec.");
  });
});
