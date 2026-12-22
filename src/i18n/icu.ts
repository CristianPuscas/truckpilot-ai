/**
 * A small ICU MessageFormat subset (docs/I18N.md §"Message syntax"). Isomorphic, no deps.
 *
 * Supported:
 *   {name}                                   interpolation (numbers are locale-formatted)
 *   {count, plural, =0 {…} one {…} few {…} many {…} other {…}}
 *                                            plural via Intl.PluralRules; `#` = the number
 *   {kind, select, driver {…} truck {…} other {…}}
 *   <b>…</b>                                 tags, rendered only by `t.rich()` (stripped by `t()`)
 *
 * Not supported (on purpose): apostrophe quoting (so "don't" / "l'ora" are plain text),
 * literal `{` `}` in text, `selectordinal`, `offset:`, nested format styles
 * (`{n, number, …}`, `{d, date, …}`) — format numbers/dates with the formatter helpers
 * and pass strings in.
 */

export type MessageNode =
  | { type: "text"; value: string }
  | { type: "arg"; name: string }
  | { type: "pound" }
  | { type: "plural"; name: string; options: Record<string, MessageNode[]> }
  | { type: "select"; name: string; options: Record<string, MessageNode[]> }
  | { type: "tag"; name: string; children: MessageNode[] };

export class MessageSyntaxError extends Error {
  constructor(message: string, source: string) {
    super(`${message} in message: ${JSON.stringify(source)}`);
    this.name = "MessageSyntaxError";
  }
}

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const TAG_OPEN_RE = /^<([A-Za-z][A-Za-z0-9_]*)>/;

class Parser {
  private pos = 0;
  private pluralDepth = 0;
  constructor(private readonly src: string) {}

  parse(): MessageNode[] {
    const nodes = this.parseNodes(false, null);
    if (this.pos < this.src.length) this.fail(`Unexpected "${this.src[this.pos]}"`);
    return nodes;
  }

  private fail(message: string): never {
    throw new MessageSyntaxError(`${message} at ${this.pos}`, this.src);
  }

  /** Reads nodes until `}` (when inBlock), `</tag>` (when tag) or the end. */
  private parseNodes(inBlock: boolean, tag: string | null): MessageNode[] {
    const nodes: MessageNode[] = [];
    let text = "";
    const flush = () => {
      if (text) nodes.push({ type: "text", value: text });
      text = "";
    };
    while (this.pos < this.src.length) {
      const ch = this.src[this.pos]!;
      if (ch === "}") {
        if (!inBlock || tag) this.fail('Unbalanced "}"');
        break;
      }
      if (ch === "{") {
        flush();
        nodes.push(this.parseArgument());
        continue;
      }
      if (ch === "#" && this.pluralDepth > 0) {
        flush();
        nodes.push({ type: "pound" });
        this.pos += 1;
        continue;
      }
      if (ch === "<") {
        const rest = this.src.slice(this.pos);
        if (tag && rest.startsWith(`</${tag}>`)) {
          flush();
          this.pos += tag.length + 3;
          return nodes;
        }
        const open = TAG_OPEN_RE.exec(rest);
        if (open) {
          flush();
          const name = open[1]!;
          this.pos += open[0].length;
          const children = this.parseNodes(false, name);
          nodes.push({ type: "tag", name, children });
          continue;
        }
      }
      text += ch;
      this.pos += 1;
    }
    if (tag) this.fail(`Missing </${tag}>`);
    flush();
    return nodes;
  }

  private readUntil(stops: string): string {
    const start = this.pos;
    while (this.pos < this.src.length && !stops.includes(this.src[this.pos]!)) this.pos += 1;
    return this.src.slice(start, this.pos);
  }

  private skipSpaces() {
    while (this.pos < this.src.length && /\s/.test(this.src[this.pos]!)) this.pos += 1;
  }

  private parseArgument(): MessageNode {
    this.pos += 1; // {
    const name = this.readUntil(",}").trim();
    if (!NAME_RE.test(name)) this.fail(`Invalid argument name "${name}"`);
    if (this.src[this.pos] === "}") {
      this.pos += 1;
      return { type: "arg", name };
    }
    if (this.src[this.pos] !== ",") this.fail(`Unterminated argument "${name}"`);
    this.pos += 1;
    const kind = this.readUntil(",}").trim();
    if (kind !== "plural" && kind !== "select") this.fail(`Unsupported argument type "${kind}"`);
    if (this.src[this.pos] !== ",") this.fail(`Missing options for "${name}"`);
    this.pos += 1;
    const options: Record<string, MessageNode[]> = {};
    for (;;) {
      this.skipSpaces();
      if (this.src[this.pos] === "}") {
        this.pos += 1;
        break;
      }
      const selector = this.readUntil("{} \t\n").trim();
      if (!selector) this.fail(`Missing selector in "${name}"`);
      this.skipSpaces();
      if (this.src[this.pos] !== "{") this.fail(`Missing "{" after selector "${selector}"`);
      this.pos += 1;
      if (kind === "plural") this.pluralDepth += 1;
      options[selector] = this.parseNodes(true, null);
      if (kind === "plural") this.pluralDepth -= 1;
      if (this.src[this.pos] !== "}") this.fail(`Unterminated option "${selector}"`);
      this.pos += 1;
    }
    if (!options.other) this.fail(`"${name}" needs an "other" option`);
    return { type: kind, name, options };
  }
}

const astCache = new Map<string, MessageNode[]>();

export function parseMessage(message: string): MessageNode[] {
  let ast = astCache.get(message);
  if (!ast) {
    ast = new Parser(message).parse();
    if (astCache.size > 5000) astCache.clear();
    astCache.set(message, ast);
  }
  return ast;
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

export type MessageValue = string | number | null | undefined;
export type MessageValues = Record<string, MessageValue>;

const pluralRulesCache = new Map<string, Intl.PluralRules>();
const numberFormatCache = new Map<string, Intl.NumberFormat>();

export function pluralRules(intlLocale: string): Intl.PluralRules {
  let rules = pluralRulesCache.get(intlLocale);
  if (!rules) {
    rules = new Intl.PluralRules(intlLocale);
    pluralRulesCache.set(intlLocale, rules);
  }
  return rules;
}

function formatNumberValue(value: number, intlLocale: string): string {
  let fmt = numberFormatCache.get(intlLocale);
  if (!fmt) {
    fmt = new Intl.NumberFormat(intlLocale, { maximumFractionDigits: 2 });
    numberFormatCache.set(intlLocale, fmt);
  }
  return fmt.format(value);
}

function valueToString(value: MessageValue, intlLocale: string): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return formatNumberValue(value, intlLocale);
  return value;
}

/** Plural branch for `value`: `=N` exact match first, then the CLDR category, then `other`. */
export function selectPluralOption(
  options: Record<string, MessageNode[]>,
  value: number,
  intlLocale: string,
): MessageNode[] {
  const exact = options[`=${value}`];
  if (exact) return exact;
  const category = pluralRules(intlLocale).select(value);
  return options[category] ?? options.other!;
}

/**
 * Generic walker shared by `t()` (strings) and `t.rich()` (React nodes).
 * `renderTag` receives the tag name and its already-rendered children.
 */
export function renderMessage<T>(
  ast: MessageNode[],
  values: MessageValues,
  intlLocale: string,
  out: {
    text: (s: string) => T;
    value: (name: string, v: MessageValue) => T;
    tag: (name: string, children: T[]) => T;
  },
  pound?: number,
): T[] {
  const result: T[] = [];
  for (const node of ast) {
    switch (node.type) {
      case "text":
        result.push(out.text(node.value));
        break;
      case "pound":
        result.push(out.text(pound === undefined ? "#" : formatNumberValue(pound, intlLocale)));
        break;
      case "arg":
        result.push(out.value(node.name, values[node.name]));
        break;
      case "plural": {
        const raw = values[node.name];
        const n = typeof raw === "number" ? raw : Number(raw);
        const branch = Number.isFinite(n) ? selectPluralOption(node.options, n, intlLocale) : node.options.other!;
        result.push(...renderMessage(branch, values, intlLocale, out, Number.isFinite(n) ? n : undefined));
        break;
      }
      case "select": {
        const raw = values[node.name];
        const key = raw === null || raw === undefined ? "other" : String(raw);
        const branch = node.options[key] ?? node.options.other!;
        result.push(...renderMessage(branch, values, intlLocale, out, pound));
        break;
      }
      case "tag":
        result.push(out.tag(node.name, renderMessage(node.children, values, intlLocale, out, pound)));
        break;
    }
  }
  return result;
}

/** Formats a message to a plain string (tags are stripped, their text kept). */
export function formatMessage(message: string, values: MessageValues = {}, intlLocale = "en-US"): string {
  return renderMessage<string>(parseMessage(message), values, intlLocale, {
    text: (s) => s,
    value: (_name, v) => valueToString(v, intlLocale),
    tag: (_name, children) => children.join(""),
  }).join("");
}

/** Argument names, plural/select names and tag names used by a message (for the locale-parity test). */
export function messageSignature(message: string): { args: string[]; tags: string[] } {
  const args = new Set<string>();
  const tags = new Set<string>();
  const walk = (nodes: MessageNode[]) => {
    for (const node of nodes) {
      if (node.type === "arg") args.add(node.name);
      else if (node.type === "plural" || node.type === "select") {
        args.add(node.name);
        for (const branch of Object.values(node.options)) walk(branch);
      } else if (node.type === "tag") {
        tags.add(node.name);
        walk(node.children);
      }
    }
  };
  walk(parseMessage(message));
  return { args: [...args].sort(), tags: [...tags].sort() };
}

export { valueToString as formatMessageValue };
