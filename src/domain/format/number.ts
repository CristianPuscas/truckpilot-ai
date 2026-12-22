/** Number, money and distance formatters. Pure. `locale` is a BCP 47 tag (default en-US). */

const DEFAULT_LOCALE = "en-US";
const cache = new Map<string, Intl.NumberFormat>();

function nf(locale: string, key: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const cacheKey = `${locale}|${key}`;
  let fmt = cache.get(cacheKey);
  if (!fmt) {
    fmt = new Intl.NumberFormat(locale, options);
    cache.set(cacheKey, fmt);
  }
  return fmt;
}

// USD everywhere (US company); `narrowSymbol` keeps "$" in every locale ("1.234,56 $").
const USD: Intl.NumberFormatOptions = {
  style: "currency",
  currency: "USD",
  currencyDisplay: "narrowSymbol",
};

function assertFinite(value: number, what: string): void {
  if (!Number.isFinite(value)) throw new RangeError(`Invalid ${what}: ${value}`);
}

/** `12345` → `"12,345"` (ro `"12.345"`, ru `"12 345"`). */
export function formatNumber(value: number, locale: string = DEFAULT_LOCALE): string {
  assertFinite(value, "number");
  return nf(locale, "int", { maximumFractionDigits: 0 }).format(value);
}

/** Decimal with up to `maxFractionDigits` (default 1): `12.25` → `"12.3"`. */
export function formatDecimal(value: number, maxFractionDigits = 1, locale: string = DEFAULT_LOCALE): string {
  assertFinite(value, "number");
  return nf(locale, `dec${maxFractionDigits}`, { maximumFractionDigits: maxFractionDigits }).format(value);
}

/**
 * Money is stored as integer cents (§2.0). `123456` → `"$1,234.56"`.
 * `{ whole: true }` drops cents: `"$1,235"`.
 */
export function formatMoney(
  cents: number | bigint,
  options: { whole?: boolean } = {},
  locale: string = DEFAULT_LOCALE,
): string {
  const value = typeof cents === "bigint" ? Number(cents) : cents;
  assertFinite(value, "amount");
  if (!Number.isInteger(value)) {
    throw new RangeError(`Money must be integer cents, got ${value}`);
  }
  const fmt = options.whole
    ? nf(locale, "usd0", { ...USD, minimumFractionDigits: 0, maximumFractionDigits: 0 })
    : nf(locale, "usd2", { ...USD, minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return fmt.format(value / 100);
}

/** `1234.56` → `"1,234.6 mi"`; `{ unit: false }` → `"1,234.6"`. The unit stays "mi" (US miles). */
export function formatMiles(
  miles: number | string,
  options: { unit?: boolean } = {},
  locale: string = DEFAULT_LOCALE,
): string {
  const value = typeof miles === "string" ? Number(miles) : miles;
  assertFinite(value, "distance");
  const text = nf(locale, "miles", { minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(value);
  return options.unit === false ? text : `${text} mi`;
}

/** Rate per mile from cents and miles: `(250000, 1000)` → `"$2.50/mi"`. `null` if miles is 0. */
export function formatRatePerMile(cents: number, miles: number, locale: string = DEFAULT_LOCALE): string | null {
  assertFinite(cents, "amount");
  assertFinite(miles, "distance");
  if (miles <= 0) return null;
  const fmt = nf(locale, "usd2", { ...USD, minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${fmt.format(cents / 100 / miles)}/mi`;
}

/** `0.1234` → `"12.3%"`. */
export function formatPercent(ratio: number, fractionDigits = 1, locale: string = DEFAULT_LOCALE): string {
  assertFinite(ratio, "ratio");
  return nf(locale, `pct${fractionDigits}`, {
    style: "percent",
    minimumFractionDigits: 0,
    maximumFractionDigits: fractionDigits,
  }).format(ratio);
}
