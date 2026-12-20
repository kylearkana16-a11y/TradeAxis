import type { Trade } from "@/lib/domain/types";

const SYMBOLS = ["XAUUSD", "EURUSD", "NAS100", "USDJPY", "EURUSD", "USOIL"];
const STRATEGY_IDS = ["snr", "crt", "breakout"];
const direction = (i: number): Trade["direction"] => (i % 2 ? "Sell" : "Buy");
const day = (n: number) => String(n).padStart(2, "0");

const DECEMBER_DAYS = [1, 2, 3, 4, 7, 8, 9, 10, 11, 14, 15, 16];
const DECEMBER_NET = [
  180, -83.33, 245, 0, -83.33, 327, -83.33, 166.67, 210, -83.33, 0, 412, -83.33, 250, -83.33, 123, -83.33, 190, 330,
  -83.33, 161.4, -83.33, 0, 240, 170, 0, -83.33, 310, -83.33, 221, 0, -83.33, 183, 89, -83.33, 260,
];
const NOVEMBER_NET = [-80, 200, 0, -80, 300, 160];
const EDGE_NET = [140, -55, 175, 0, -55, 90];
const EDGE_DAYS = [3, 7, 9, 11, 14, 17];

const OPEN_MINUTES = [9 * 60 + 20, 15 * 60 + 35, 21 * 60 + 5];
const MANILA_OFFSET = 8 * 60;

/** Synthetic execution times (Asia/Manila clock, stored in UTC). Every fifth trade opens in the Sydney morning. */
function times(date: string, i: number) {
  const open = i % 5 === 4 ? 6 * 60 + 40 : OPEN_MINUTES[i % 3];
  const at = (minutes: number) => new Date(Date.parse(`${date}T00:00:00Z`) + (minutes - MANILA_OFFSET) * 60_000).toISOString();
  return { openedAt: at(open), closedAt: at(open + 25 + ((i * 37) % 140)), sourceTimezone: "Asia/Manila" };
}

/** Synthetic closed trades: three executions per December session, plus November and Equity Edge history. */
export const fixtureTrades: Trade[] = [
  ...DECEMBER_NET.map((net, i) => ({
    id: `T-${1001 + i}`,
    date: `2026-12-${day(DECEMBER_DAYS[Math.floor(i / 3)])}`,
    account: ["acg", "eval", "personal"][i % 3],
    symbol: SYMBOLS[i % 6],
    strategyId: STRATEGY_IDS[i % 3],
    direction: direction(i),
    net,
    fees: 3.2,
    commission: 3.2,
    swap: 0,
    ...times(`2026-12-${day(DECEMBER_DAYS[Math.floor(i / 3)])}`, i),
  })),
  ...NOVEMBER_NET.map((net, i) => ({
    id: `T-${900 + i}`,
    date: `2026-11-${23 + i}`,
    account: i % 2 ? "old" : "acg",
    symbol: SYMBOLS[i],
    strategyId: STRATEGY_IDS[i % 3],
    direction: direction(i),
    net,
    fees: 3.2,
    commission: 3.2,
    swap: 0,
    ...times(`2026-11-${23 + i}`, i),
  })),
  ...EDGE_NET.map((net, i) => ({
    id: `T-E${101 + i}`,
    date: `2026-12-${day(EDGE_DAYS[i])}`,
    account: "edge",
    symbol: ["EURUSD", "XAUUSD", "NAS100"][i % 3],
    strategyId: ["crt", "snr", "breakout"][i % 3],
    direction: direction(i),
    net,
    fees: 2.5,
    commission: 2.5,
    swap: 0,
    ...times(`2026-12-${day(EDGE_DAYS[i])}`, i + 1),
  })),
];
