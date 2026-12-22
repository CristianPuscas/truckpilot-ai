import { createElement, Fragment, type ReactNode } from "react";

import { INTL_LOCALE, type Locale } from "./config";
import {
  formatMessage,
  formatMessageValue,
  parseMessage,
  renderMessage,
  type MessageValue,
  type MessageValues,
} from "./icu";
import type { MessagesSchema, MessageTree, Namespace } from "./messages";

/**
 * Typed translator shared by the server (`getT`) and the client (`useT`).
 * Keys are the dotted leaf paths of the English JSON (`"actions.save"`), so a typo
 * or a key missing from en/*.json is a type error.
 */

type Leaves<T, Prefix extends string = ""> = {
  [K in keyof T & string]: T[K] extends string
    ? `${Prefix}${K}`
    : T[K] extends object
      ? Leaves<T[K], `${Prefix}${K}.`>
      : never;
}[keyof T & string];

/** Every key of a namespace, e.g. `MessageKey<"common">` = `"actions.save" | …`. */
export type MessageKey<N extends Namespace> = Leaves<MessagesSchema[N]>;

export type { MessageValue, MessageValues };

/** Values for `t.rich()`: plain values plus tag renderers (`{ b: (chunks) => <b>{chunks}</b> }`). */
export type RichValues = Record<string, MessageValue | ReactNode | ((chunks: ReactNode) => ReactNode)>;

export type Translator<N extends Namespace> = {
  /** Formatted string. Tags are stripped (their text is kept). */
  (key: MessageKey<N>, values?: MessageValues): string;
  /** Formatted React nodes; tags call the matching function in `values`. */
  rich(key: MessageKey<N>, values?: RichValues): ReactNode;
  /**
   * Runtime key (e.g. built from a DB enum: `t.dynamic(\`status.load.${value}\`)`).
   * Returns `fallback` (default: the key) when the key does not exist.
   */
  dynamic(key: string, values?: MessageValues, fallback?: string): string;
  /** Whether a (runtime) key exists in this namespace. */
  has(key: string): boolean;
  /**
   * Translates a message token (see `msgToken`) or returns a plain message unchanged.
   * Used for zod / server-action messages that may be either.
   */
  message(message: string | null | undefined): string;
  locale: Locale;
  namespace: N;
};

const TOKEN_PREFIX = "$t:";

/**
 * Encodes a translatable message as a string, for places that can only carry strings
 * and are evaluated without a locale (zod schemas at module load, isomorphic validators):
 * `msgToken("errors", "validation.required")` → `"$t:errors:validation.required"`.
 * `FieldError` and `t.message()` translate tokens; plain strings pass through untouched.
 */
export function msgToken<N extends Namespace>(namespace: N, key: MessageKey<N>, values?: MessageValues): string {
  const encoded = values && Object.keys(values).length ? `|${JSON.stringify(values)}` : "";
  return `${TOKEN_PREFIX}${namespace}:${key}${encoded}`;
}

export function isMsgToken(message: unknown): message is string {
  return typeof message === "string" && message.startsWith(TOKEN_PREFIX);
}

export function parseMsgToken(
  message: string,
): { namespace: string; key: string; values: MessageValues } | null {
  if (!isMsgToken(message)) return null;
  const body = message.slice(TOKEN_PREFIX.length);
  const bar = body.indexOf("|");
  const head = bar === -1 ? body : body.slice(0, bar);
  const colon = head.indexOf(":");
  if (colon === -1) return null;
  let values: MessageValues = {};
  if (bar !== -1) {
    try {
      values = JSON.parse(body.slice(bar + 1)) as MessageValues;
    } catch {
      values = {};
    }
  }
  return { namespace: head.slice(0, colon), key: head.slice(colon + 1), values };
}

export function lookup(tree: MessageTree | undefined, key: string): string | undefined {
  if (!tree) return undefined;
  let node: string | MessageTree | undefined = tree;
  for (const part of key.split(".")) {
    if (!node || typeof node === "string") return undefined;
    node = node[part];
  }
  return typeof node === "string" ? node : undefined;
}

type Catalog = Partial<Record<Namespace, MessageTree>>;

function warnMissing(locale: Locale, namespace: string, key: string) {
  if (process.env.NODE_ENV !== "production") {
    console.warn(`[i18n] missing message "${namespace}:${key}" for locale "${locale}"`);
  }
}

/**
 * Builds a translator over `catalog` (the messages of one locale) with an optional
 * `fallback` catalog (English) for keys missing in that locale.
 */
export function createTranslator<N extends Namespace>(
  locale: Locale,
  namespace: N,
  catalog: Catalog,
  fallback?: Catalog,
): Translator<N> {
  const intlLocale = INTL_LOCALE[locale];

  const resolve = (ns: string, key: string): string | undefined =>
    lookup(catalog[ns as Namespace], key) ?? lookup(fallback?.[ns as Namespace], key);

  const format = (ns: string, key: string, values: MessageValues | undefined, missing: string): string => {
    const message = resolve(ns, key);
    if (message === undefined) {
      warnMissing(locale, ns, key);
      return missing;
    }
    try {
      return formatMessage(message, values ?? {}, intlLocale);
    } catch (error) {
      console.error(error);
      return missing;
    }
  };

  const t = ((key: string, values?: MessageValues) =>
    format(namespace, key, values, key)) as unknown as Translator<N>;

  t.rich = (key: string, values: RichValues = {}) => {
    const message = resolve(namespace, key);
    if (message === undefined) {
      warnMissing(locale, namespace, key);
      return key;
    }
    let index = 0;
    const nodes = renderMessage<ReactNode>(parseMessage(message), values as MessageValues, intlLocale, {
      text: (s) => s,
      value: (name) => {
        const v = values[name];
        if (typeof v === "number" || typeof v === "string" || v === null || v === undefined) {
          return formatMessageValue(v as MessageValue, intlLocale);
        }
        return typeof v === "function" ? null : (v as ReactNode);
      },
      tag: (name, children) => {
        const render = values[name];
        const inner = createElement(Fragment, null, ...children);
        return typeof render === "function"
          ? createElement(Fragment, { key: `t${index++}` }, (render as (c: ReactNode) => ReactNode)(inner))
          : createElement(Fragment, { key: `t${index++}` }, ...children);
      },
    });
    return createElement(Fragment, null, ...nodes);
  };

  t.dynamic = (key: string, values?: MessageValues, missing?: string) => {
    if (resolve(namespace, key) === undefined) return missing ?? key;
    return format(namespace, key, values, missing ?? key);
  };

  t.has = (key: string) => resolve(namespace, key) !== undefined;

  t.message = (message) => {
    if (!message) return "";
    const token = parseMsgToken(message);
    if (!token) return message;
    return format(token.namespace, token.key, token.values, message);
  };

  t.locale = locale;
  t.namespace = namespace;
  return t;
}
