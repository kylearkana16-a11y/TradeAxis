import type { Account } from "@/lib/domain/types";

const OBSERVED = "2026-12-18 17:30 PHT";
const ACG = {
  name: "Alpha Capital Group",
  broker: "Alpha Capital Group",
  code: "ACG",
  server: "ACG-Demo (sample)",
  platform: "MT5",
} as const;

/** Synthetic accounts. Logins, servers and balances are illustrative. */
export const fixtureAccounts: Account[] = [
  { ...ACG, id: "acg", label: "Alpha Pro 50K", type: "Prop Funded", status: "Active", size: 50000, equity: 51840, balance: 52040, login: "87041026", observedAt: OBSERVED, openedOn: "2026-11-20", openingBalance: 50951.32 },
  { ...ACG, id: "eval", label: "Alpha Pro 50K · Phase 1", type: "Prop Evaluation", status: "Active", size: 50000, equity: 51125, balance: 51090, login: "87041285", observedAt: OBSERVED, openedOn: "2026-12-01", openingBalance: 51256.64 },
  { id: "personal", name: "Personal MT5", broker: "Example Broker", code: "MT5", server: "Example-Live (sample)", platform: "MT5", label: "Live trading account", type: "Personal Live", status: "Active", size: null, equity: 6240, balance: 6300, login: "15048291", observedAt: OBSERVED, openedOn: "2026-11-30", openingBalance: 3517.26 },
  { ...ACG, id: "old", label: "Evaluation · Attempt 01", type: "Prop Evaluation", status: "Breached", size: 50000, equity: null, balance: null, login: "87040012", observedAt: null, openedOn: "2026-11-24" },
  { id: "edge", name: "Equity Edge", broker: "Equity Edge", code: "EE", server: "EquityEdge-Demo (sample)", platform: "MT5", label: "Equity Edge 25K · Phase 1", type: "Prop Evaluation", status: "Active", size: 25000, equity: 25180, balance: 25260, login: "92011038", observedAt: OBSERVED, openedOn: "2026-12-03", openingBalance: 24965 },
];
