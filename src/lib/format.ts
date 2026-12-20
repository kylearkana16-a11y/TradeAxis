const MINUS = "−";

/** Formats a USD amount. `null` means "no value supplied" and renders an em dash. */
export function formatUsd(value: number | null | undefined, signed = false): string {
  if (value == null) return "—";
  const sign = value < 0 ? MINUS : signed && value > 0 ? "+" : "";
  return `${sign}$${Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Amount in its own currency, e.g. "₱1,200.00". Never converted. */
export function formatMoney(value: number, currency: string, signed = false): string {
  const text = Math.abs(value).toLocaleString("en-US", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${value < 0 ? MINUS : signed && value > 0 ? "+" : ""}${text}`;
}

/** Same as formatUsd, without a trailing ".00" — used in dense calendar cells. */
export function formatUsdCompact(value: number, signed = false): string {
  return formatUsd(value, signed).replace(".00", "");
}

/** At most 8 characters, for phone calendar cells. Amounts under $10 keep their cents. */
export function formatUsdShort(value: number): string {
  const size = Math.abs(value);
  const sign = value < 0 ? MINUS : value > 0 ? "+" : "";
  if (size < 10) return formatUsdCompact(value, true);
  if (size < 99_999.5) return `${sign}$${Math.round(size).toLocaleString("en-US")}`;
  return `${sign}$${size.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 1 })}`;
}

/** Realized R with at most two decimals, e.g. "+2.5R"; "N/A" when it is missing. */
export function formatR(value: number | null): string {
  if (value === null) return "N/A";
  const rounded = Math.round(Math.abs(value) * 100) / 100;
  const sign = rounded === 0 ? "" : value < 0 ? MINUS : "+";
  return `${sign}${rounded.toLocaleString("en-US", { maximumFractionDigits: 2 })}R`;
}

/** Whole-dollar label for chart axes. */
export function formatUsdAxis(value: number): string {
  return `${value < 0 ? MINUS : ""}$${Math.abs(value).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

export function formatPercent(value: number | null, digits = 1): string {
  return value == null ? "N/A" : `${value.toFixed(digits)}%`;
}

/** Signed gain with two decimals, e.g. "+0.35%"; "N/A" when it is missing. */
export function formatGain(value: number | null): string {
  if (value === null) return "N/A";
  const size = Math.abs(value).toFixed(2);
  return `${Number(size) === 0 ? "" : value < 0 ? MINUS : "+"}${size}%`;
}

export function formatRatio(value: number | null): string {
  return value == null ? "N/A" : value.toFixed(2);
}

/** At most two decimals, e.g. "1.5". */
export const formatNumber = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** Minutes as "2d 3h", "1h 25m" or "40m". */
export function formatDuration(minutes: number): string {
  const total = Math.round(minutes);
  const [days, hours, rest] = [Math.floor(total / 1440), Math.floor((total % 1440) / 60), total % 60];
  return (days ? [`${days}d`, hours && `${hours}h`] : [hours && `${hours}h`, (rest || !hours) && `${rest}m`]).filter(Boolean).join(" ");
}

/** Positive/negative text colour class for a signed amount. */
export function toneOf(value: number | null | undefined): "positive" | "negative" | "" {
  return value == null || value === 0 ? "" : value > 0 ? "positive" : "negative";
}

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}
