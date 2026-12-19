const MINUS = "−";

/** Formats a USD amount. `null` means "no value supplied" and renders an em dash. */
export function formatUsd(value: number | null | undefined, signed = false): string {
  if (value == null) return "—";
  const sign = value < 0 ? MINUS : signed && value > 0 ? "+" : "";
  return `${sign}$${Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Same as formatUsd, without a trailing ".00" — used in dense calendar cells. */
export function formatUsdCompact(value: number, signed = false): string {
  return formatUsd(value, signed).replace(".00", "");
}

/** Whole-dollar label for chart axes. */
export function formatUsdAxis(value: number): string {
  return `${value < 0 ? MINUS : ""}$${Math.abs(value).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

export function formatPercent(value: number | null, digits = 1): string {
  return value == null ? "N/A" : `${value.toFixed(digits)}%`;
}

export function formatRatio(value: number | null): string {
  return value == null ? "N/A" : value.toFixed(2);
}

/** Positive/negative text colour class for a signed amount. */
export function toneOf(value: number | null | undefined): "positive" | "negative" | "" {
  return value == null || value === 0 ? "" : value > 0 ? "positive" : "negative";
}

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}
