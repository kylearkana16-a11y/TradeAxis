import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  brokerInstant, LIMITS, mt5Wall, normalizeCode, PAIRING, parseBatch, parsePairRequest, suggestZone, toTradeDealRow, type SyncDeal,
} from "@/lib/connector/protocol";
import { accountSync, type DeviceState } from "@/lib/connector/state";
import { reviewDeals, type ExistingRecords, type TradeDealRow } from "@/lib/mt5-import";

/*
 * P2J connector protocol, states and the connector's source. Synthetic values only; tickets and accounts are invented.
 */

const identity = { login: "500100", server: "Synthetic-Demo", company: "Synthetic Broker Ltd", currency: "USD", tradeMode: "demo", marginMode: "hedging" };
const terminal = { build: 5000, connected: true, offsetMinutes: 120 };
const deal = (over: Partial<SyncDeal> = {}): SyncDeal => ({
  ticket: "9001", order: "7001", position: "7001", time: "2026.12.01 10:00:00", type: "buy", entry: "in", symbol: "XAUUSD", volume: "0.10",
  price: "2650.00", profit: "0.00", commission: "-0.70", swap: "0.00", fee: "0.00", sl: "2645.00", tp: "2665.00", reason: "client",
  riskMoney: "50.00", rewardMoney: "150.00", ...over,
});
const batch = (over: Record<string, unknown> = {}) => ({
  v: 1, batchId: "3b8f2d9e-1c4a-4f7b-9d2e-8a6c5b4f3e21", seq: 1, sentAt: new Date().toISOString(), identity, terminal,
  account: { balance: "50000.00", equity: "50012.50", profit: "12.50", margin: "100.00", freeMargin: "49912.50", marginLevel: "50012.50", credit: "0.00" },
  positions: [], orders: [], deals: [deal()], history: { from: "1970.01.01 00:00:00", to: "2026.12.01 10:00:00", complete: true }, ...over,
});
const fail = (value: unknown) => (value as { error?: string }).error;

describe("connector messages", () => {
  test("a valid message is read exactly; a zero stop is missing, not a price", () => {
    const parsed = parseBatch(batch({ deals: [deal({ sl: "0", tp: "0.00000" })] }));
    if ("error" in parsed) throw new Error(parsed.error);
    expect(parsed.deals[0]).toMatchObject({ ticket: "9001", volume: "0.10", sl: null, tp: null, riskMoney: "50.00" });
    expect(parsed.account?.profit).toBe("12.50");
  });

  test.each([
    [{ v: 2 }, "Unsupported connector version"],
    [{ seq: 0 }, "sequence"],
    [{ batchId: "not-a-uuid" }, "Message id"],
    [{ deals: [deal({ ticket: "12a" })] }, "ticket must be a number"],
    [{ deals: [deal({ profit: "1.234" })] }, "at most two decimals"],
    [{ deals: [deal({ price: "2.65e3" })] }, "price is invalid"],
    [{ deals: [deal({ type: "transfer" as SyncDeal["type"] })] }, "unknown deal type"],
    [{ deals: [deal({ riskMoney: "-5.00" })] }, "risk must be an amount above zero"],
    [{ deals: [deal(), deal()] }, "listed twice"],
    [{ deals: Array.from({ length: LIMITS.deals + 1 }, (_, i) => deal({ ticket: String(i + 1) })) }, `At most ${LIMITS.deals} deals`],
    [{ identity: { ...identity, tradeMode: "live" } }, "trade mode is unknown"],
    [{ terminal: { ...terminal, offsetMinutes: 15 * 60 } }, "offset is invalid"],
    [{ positions: [{ ticket: "1", symbol: "EURUSD", type: "buy", volume: "0", priceOpen: "1.1", time: "2026.12.01 10:00:00" }] }, "volume is invalid"],
  ])("refuses %j", (over, message) => {
    expect(fail(parseBatch(batch(over)))).toContain(message);
  });

  test("pairing codes: exact length and alphabet, spaces and dashes ignored, look-alikes refused", () => {
    expect(PAIRING.alphabet).not.toMatch(/[01ILO]/);
    expect(normalizeCode("abcd-efgh 23")).toBe("ABCDEFGH23");
    expect(normalizeCode("ABCDEFGH2O")).toBeNull();
    expect(normalizeCode("ABCDE")).toBeNull();
    expect(fail(parsePairRequest({ v: 1, code: "short", identity, terminal }))).toContain("not valid");
    expect(parsePairRequest({ v: 1, code: "ABCD-EFGH-23", identity, terminal })).toMatchObject({ code: "ABCDEFGH23" });
  });
});

describe("broker time", () => {
  test("New York close: UTC+2 in winter, UTC+3 in US summer; UTC as is", () => {
    expect(brokerInstant("2026.12.01 10:00:00", "MT5/NewYork+7")).toBe(Date.UTC(2026, 11, 1, 8));
    expect(brokerInstant("2026.07.01 10:00:00", "MT5/NewYork+7")).toBe(Date.UTC(2026, 6, 1, 7));
    expect(brokerInstant("2026.12.01 10:00:00", "UTC")).toBe(Date.UTC(2026, 11, 1, 10));
    expect(brokerInstant("2026.12.01 10:00:00", "")).toContain("not set");
  });

  test("zone suggestion follows the observed offset only", () => {
    const winter = Date.UTC(2026, 11, 1, 12);
    expect(suggestZone(120, winter)).toBe("MT5/NewYork+7");
    expect(suggestZone(180, winter)).toBeNull();
    expect(suggestZone(180, Date.UTC(2026, 6, 1, 12))).toBe("MT5/NewYork+7");
    expect(suggestZone(0, winter)).toBe("UTC");
    expect(mt5Wall(winter)).toBe("2026.12.01 12:00:00");
  });
});

describe("connection states", () => {
  const t = Date.UTC(2026, 11, 24, 12);
  const at = (minutesAgo: number) => new Date(t - minutesAgo * 60_000).toISOString();
  const device = (over: Partial<DeviceState>): DeviceState => ({
    status: "active", pairingExpiresAt: null, lastSeenAt: at(1), lastSuccessAt: at(1), lastError: null, terminalConnected: true, backfillDone: true, ...over,
  });
  test.each([
    [[], "not_connected"],
    [[device({ status: "pairing", pairingExpiresAt: at(-5), lastSeenAt: null, lastSuccessAt: null })], "connecting"],
    [[device({ status: "pending" })], "connecting"],
    [[device({ lastSeenAt: null, lastSuccessAt: null })], "connecting"],
    [[device({ backfillDone: false })], "synchronizing"],
    [[device({})], "connected"],
    [[device({ lastSeenAt: at(4) })], "offline"],
    [[device({ terminalConnected: false })], "stale"],
    [[device({ lastError: "Refused" })], "failed"],
    [[device({ status: "revoked" })], "disconnected"],
    [[device({ status: "pairing", pairingExpiresAt: at(1) })], "not_connected"],
  ] as const)("%#: %s", (devices, state) => {
    const result = accountSync(devices as unknown as DeviceState[], t);
    expect(result.state).toBe(state);
    expect(result.current).toBe(state === "connected");
  });
  test("an offline account keeps its real last sync time and is never current", () => {
    const result = accountSync([device({ lastSeenAt: at(30), lastSuccessAt: at(30) })], t);
    expect(result).toMatchObject({ state: "offline", current: false, lastSuccessAt: at(30) });
  });
});

describe("synchronized deals build trades exactly like imports", () => {
  const none: ExistingRecords = { trades: [], dealTickets: new Set(), keptManual: new Map() };
  const rows = (deals: SyncDeal[]) => deals.map((d, i) => toTradeDealRow(d, "UTC", i + 1) as TradeDealRow);

  test("hedging: partial close then final close = one trade, net after every cost", () => {
    const review = reviewDeals(rows([
      deal(),
      deal({ ticket: "9002", entry: "out", type: "sell", time: "2026.12.01 11:00:00", volume: "0.05", price: "2660.00", profit: "50.00", commission: "-0.35", reason: "client", sl: null, tp: null, riskMoney: null, rewardMoney: null }),
      deal({ ticket: "9003", entry: "out", type: "sell", time: "2026.12.01 12:00:00", volume: "0.05", price: "2665.00", profit: "75.00", commission: "-0.35", swap: "-1.20", reason: "tp", sl: null, tp: null, riskMoney: null, rewardMoney: null }),
    ]), none, true);
    expect(review.positions).toHaveLength(1);
    expect(review.positions[0]).toMatchObject({ status: "new", key: "POSITION:7001" });
    // 50 + 75 − 0.70 − 0.35 − 0.35 − 1.20 = 122.40
    expect(review.positions[0].trade).toMatchObject({ recordedNet: "122.40", lots: "0.1", stopLoss: "2645", takeProfit: "2665", direction: "Buy" });
  });

  test("a partly closed position stays open; a close without its opening is incomplete", () => {
    expect(reviewDeals(rows([deal(), deal({ ticket: "9002", entry: "out", type: "sell", volume: "0.05", time: "2026.12.01 11:00:00" })]), none, true).positions[0].status).toBe("open");
    expect(reviewDeals(rows([deal({ ticket: "9002", entry: "out", type: "sell", time: "2026.12.01 11:00:00" })]), none, true).positions[0].status).toBe("incomplete");
  });

  test("netting: an add and a partial close keep one position; a reversal is refused, never guessed", () => {
    const net = reviewDeals(rows([
      deal(),
      deal({ ticket: "9004", order: "7004", time: "2026.12.01 10:30:00", volume: "0.10", price: "2652.00" }),
      deal({ ticket: "9005", entry: "out", type: "sell", time: "2026.12.01 11:00:00", volume: "0.20", price: "2660.00", profit: "180.00", commission: "-1.40" }),
    ]), none, true);
    expect(net.positions[0]).toMatchObject({ status: "new" });
    expect(net.positions[0].trade).toMatchObject({ lots: "0.2", entryPrice: "2651" });
    const reversal = reviewDeals(rows([deal(), deal({ ticket: "9006", entry: "inout", type: "sell", time: "2026.12.01 11:00:00", volume: "0.20" })]), none, true);
    expect(reversal.positions[0].status).toBe("invalid");
  });
});

describe("the MT5 connector source is read-only", () => {
  const source = readFileSync("public/connector/TradeAxisConnector.mq5", "utf8");
  const code = source.replace(/\/\/[^\n]*/g, "").replace(/"(?:[^"\\]|\\.)*"/g, '""');

  test("no trading call, trade library or trade request is used", () => {
    for (const forbidden of ["OrderSend", "OrderSendAsync", "CTrade", "Trade.mqh", "PositionClose", "PositionModify", "OrderModify", "OrderDelete", "TRADE_ACTION_", "OrderCheck", "#include", "#import", "ShellExecute", "FILE_COMMON"]) {
      expect(code, forbidden).not.toContain(forbidden);
    }
  });

  test("it only reads account, positions, orders and history, and sends with WebRequest to the configured address", () => {
    expect(code.match(/WebRequest\(/g)).toHaveLength(1);
    expect(code).toContain('WebRequest("", ServerUrl + path');
    expect(code).toContain("OrderCalcProfit(");
    expect(code).toMatch(/SameAccount\(\)/);
    // No password, credential or terminal path ever enters a message.
    expect(source).not.toMatch(/ACCOUNT_PASSWORD|TERMINAL_DATA_PATH|TERMINAL_PATH/);
  });

  test("V: chart captures are opt-in, of one chart of the trade's symbol, named by account and position, and never sent", () => {
    expect(source).toMatch(/input bool\s+CaptureCharts\s*=\s*false;/);
    expect(code.match(/ChartScreenShot\(/g)).toHaveLength(1);
    // Only a chart showing the trade's symbol, saved under the account login, position ticket and side.
    expect(source).toContain("if(ChartSymbol(chart) != symbol) continue;");
    expect(source).toContain('"TradeAxis\\\\captures\\\\" + IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN)) + "_" + IntegerToString((long)position) + "_" + side + ".png"');
    // No desktop or window capture API, and no file content is ever read into a request: only the state file's text lines are read.
    expect(source).not.toMatch(/WinAPI|user32|gdi32|BitBlt|PrintWindow|TerminalScreenShot|FileReadArray|FileLoad|FILE_BIN/);
    expect(source.match(/FileReadString\(/g)).toHaveLength(6);
  });
});
