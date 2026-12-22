import { describe, expect, it } from "vitest";

import { LOCALES } from "../config";
import { messageSignature, parseMessage } from "../icu";
import { MESSAGES, NAMESPACES, type MessageTree } from "../messages";

/**
 * Locale parity (docs/I18N.md §"Adding strings"): every key must exist in en, ro and ru,
 * every message must parse, and a message must use the same placeholders and tags in
 * every locale (plural/select branches may differ — Russian has more of them).
 */

function flatten(tree: MessageTree, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out.set(path, value);
    else for (const [k, v] of flatten(value, path)) out.set(k, v);
  }
  return out;
}

describe.each(NAMESPACES)("namespace %s", (ns) => {
  const flat = Object.fromEntries(LOCALES.map((l) => [l, flatten(MESSAGES[l][ns])])) as Record<
    (typeof LOCALES)[number],
    Map<string, string>
  >;

  it("has the same keys in every locale", () => {
    const en = [...flat.en.keys()].sort();
    for (const locale of LOCALES) {
      const keys = [...flat[locale].keys()].sort();
      const missing = en.filter((k) => !flat[locale].has(k));
      const extra = keys.filter((k) => !flat.en.has(k));
      expect({ locale, missing, extra }).toEqual({ locale, missing: [], extra: [] });
    }
  });

  it("has no empty messages and every message parses", () => {
    for (const locale of LOCALES) {
      for (const [key, message] of flat[locale]) {
        expect(message.trim(), `${locale}:${ns}.${key}`).not.toBe("");
        expect(() => parseMessage(message), `${locale}:${ns}.${key}`).not.toThrow();
      }
    }
  });

  it("uses the same placeholders and tags in every locale", () => {
    for (const [key, enMessage] of flat.en) {
      const expected = messageSignature(enMessage);
      for (const locale of LOCALES) {
        const message = flat[locale].get(key);
        if (message === undefined) continue; // reported by the key test
        expect(messageSignature(message), `${locale}:${ns}.${key}`).toEqual(expected);
      }
    }
  });
});

describe("Romanian and Russian text", () => {
  it("uses Romanian comma-below diacritics (ș ț), not cedilla (ş ţ)", () => {
    for (const ns of NAMESPACES) {
      for (const [key, message] of flatten(MESSAGES.ro[ns])) {
        expect(/[şţŞŢ]/.test(message), `ro:${ns}.${key}`).toBe(false);
      }
    }
  });
});
