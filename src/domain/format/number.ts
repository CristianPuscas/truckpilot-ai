/** Number, money and distance formatters. Pure. */

const integerFormatter = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 0,
});

const usdFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const usdWholeFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const milesFormatter = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 1,
});

function assertFinite(value: number, what: string): void {
  if (!Number.isFinite(value)) throw new RangeError(`Invalid ${what}: ${value}`);
}

/** `12345` → `"12,345"`. */
export function formatNumber(value: number): string {
  assertFinite(value, "number");
  return integerFormatter.format(value);
}

/**
 * Money is stored as integer cents (§2.0). `123456` → `"$1,234.56"`.
 * `{ whole: true }` drops cents: `"$1,235"`.
 */
export function formatMoney(
  cents: number | bigint,
  options: { whole?: boolean } = {},
): string {
  const value = typeof cents === "bigint" ? Number(cents) : cents;
  assertFinite(value, "amount");
  if (!Number.isInteger(value)) {
    throw new RangeError(`Money must be integer cents, got ${value}`);
  }
  return (options.whole ? usdWholeFormatter : usdFormatter).format(value / 100);
}

/** `1234.56` → `"1,234.6 mi"`; `{ unit: false }` → `"1,234.6"`. */
export function formatMiles(
  miles: number | string,
  options: { unit?: boolean } = {},
): string {
  const value = typeof miles === "string" ? Number(miles) : miles;
  assertFinite(value, "distance");
  const text = milesFormatter.format(value);
  return options.unit === false ? text : `${text} mi`;
}

/** Rate per mile from cents and miles: `(250000, 1000)` → `"$2.50/mi"`. `null` if miles is 0. */
export function formatRatePerMile(cents: number, miles: number): string | null {
  assertFinite(cents, "amount");
  assertFinite(miles, "distance");
  if (miles <= 0) return null;
  return `${usdFormatter.format(cents / 100 / miles)}/mi`;
}

/** `0.1234` → `"12.3%"`. */
export function formatPercent(ratio: number, fractionDigits = 1): string {
  assertFinite(ratio, "ratio");
  return new Intl.NumberFormat("en-US", {
    style: "percent",
    minimumFractionDigits: 0,
    maximumFractionDigits: fractionDigits,
  }).format(ratio);
}
