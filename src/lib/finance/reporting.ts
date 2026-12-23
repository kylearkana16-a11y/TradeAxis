import { DEFAULT_REPORTING_CURRENCY } from "./currency";

/**
 * The workspace's reporting currency for this browser page (P2G-R). The workspace store sets it from the saved setting before any
 * page computes or formats a total; the server never sets it, so a server render always uses USD and never another user's choice.
 */
let current: string = DEFAULT_REPORTING_CURRENCY;

export const reportingCurrency = () => current;

export function applyReportingCurrency(next: string) {
  if (typeof window !== "undefined") current = next;
}
