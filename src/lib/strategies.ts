import type { Strategy } from "@/lib/domain/types";

export const TARGET_METHODS = ["Fixed RR", "Liquidity-based", "Custom"] as const;
export const MAX_REFERENCE_IMAGES = 4;
const MAX_NAME = 70;

export const emptyStrategy: Strategy = {
  id: "",
  name: "",
  description: "",
  instruments: "",
  timeframe: "",
  rr: "",
  target: "Custom",
  maxTrades: "",
  risk: "",
  breakEven: "",
  entry: "",
  exit: "",
  session: "",
  images: [],
};

/** Returns why the name cannot be used, or null. "Unassigned" is reserved for unclassified trades. */
export function strategyNameError(name: string, strategies: readonly Strategy[], editedId: string): string | null {
  if (!name || name.length > MAX_NAME) return `Enter a strategy name (1–${MAX_NAME} characters).`;
  const key = name.toLowerCase();
  const taken = key === "unassigned" || strategies.some((s) => s.id !== editedId && s.name.toLowerCase() === key);
  return taken ? "Choose a unique strategy name." : null;
}
