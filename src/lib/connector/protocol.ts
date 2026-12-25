import { decimalText, isSupportedZone, parseDecimal, parseWallTime, zonedToUtc, type TradeDealRow } from "@/lib/mt5-import";

/**
 * P2J connector protocol, version 1. Shared and pure: the server validates every message with it, and the tests build messages with it.
 * The connector (connector/TradeAxisConnector.mq5) sends exact decimal text, never binary floats, and raw MT5 server times. Nothing here
 * trusts the connector: every field is checked, every list is bounded, and an unknown value is refused, never guessed.
 */

export const PROTOCOL_VERSION = 1;
export const LIMITS = { bodyBytes: 1_000_000, deals: 1000, positions: 500, orders: 500, symbols: 500 } as const;
/** The connector's ordinary cadence (seconds). A heartbeat writes at most once per `heartbeatWrite`. */
export const CADENCE = { heartbeat: 60, minimum: 15, maximum: 600, heartbeatWrite: 50 } as const;
/** Pairing codes: 10 characters of a 31-letter alphabet without look-alikes (about 49 bits), valid 10 minutes, shown once. */
export const PAIRING = { length: 10, minutes: 10, alphabet: "ABCDEFGHJKMNPQRSTUVWXYZ23456789" } as const;

export type TradeMode = "demo" | "contest" | "real";
export type MarginMode = "hedging" | "netting" | "exchange";

export interface Identity {
  login: string;
  server: string;
  company: string;
  currency: string;
  tradeMode: TradeMode;
  marginMode: MarginMode;
}

export interface TerminalState {
  build: number;
  /** TERMINAL_CONNECTED: the terminal's own link to the broker. */
  connected: boolean;
  /**
   * TimeTradeServer() − TimeGMT() in minutes, observed now. Evidence for the broker zone, never applied to old deals. Null when the connector
   * could not observe it (the desktop connector reads it from a fresh tick, so a closed market leaves it unknown); never guessed.
   */
  offsetMinutes: number | null;
}

/** MT5's account figures, exact text, account currency. `profit` is ACCOUNT_PROFIT (floating P&L as MT5 reports it). */
export interface AccountState {
  balance: string;
  equity: string;
  profit: string;
  margin: string;
  freeMargin: string;
  marginLevel: string | null;
  credit: string;
}

export const DEAL_TYPES = [
  "buy", "sell", "balance", "credit", "charge", "correction", "bonus", "commission", "commission_daily", "commission_monthly",
  "agent_commission_daily", "agent_commission_monthly", "interest", "buy_canceled", "sell_canceled", "dividend", "dividend_franked", "tax",
] as const;
export type DealType = (typeof DEAL_TYPES)[number];
export const DEAL_REASONS = ["client", "mobile", "web", "expert", "sl", "tp", "so", "rollover", "vmargin", "split", "corporate_action"] as const;
export type DealReason = (typeof DEAL_REASONS)[number];
export const ORDER_TYPES = ["buy_limit", "sell_limit", "buy_stop", "sell_stop", "buy_stop_limit", "sell_stop_limit"] as const;
export const ORDER_STATES = ["started", "placed", "partial", "request_add", "request_modify", "request_cancel"] as const;

export interface SyncDeal {
  ticket: string;
  order: string | null;
  position: string | null;
  /** MT5 server wall time, "YYYY.MM.DD HH:MM:SS". */
  time: string;
  type: DealType;
  entry: "in" | "out" | "inout" | "outby" | null;
  symbol: string | null;
  volume: string;
  price: string;
  profit: string;
  commission: string;
  swap: string;
  fee: string;
  sl: string | null;
  tp: string | null;
  reason: DealReason | null;
  /** MT5 OrderCalcProfit to the order's stop and target, as money above zero, only when the connector could compute it reliably. */
  riskMoney: string | null;
  rewardMoney: string | null;
}

export interface SyncPosition {
  ticket: string;
  symbol: string;
  type: "buy" | "sell";
  volume: string;
  priceOpen: string;
  time: string;
  priceCurrent: string | null;
  sl: string | null;
  tp: string | null;
  profit: string | null;
  swap: string | null;
}

export interface SyncOrder {
  ticket: string;
  symbol: string;
  type: (typeof ORDER_TYPES)[number];
  volume: string;
  price: string;
  stopLimit: string | null;
  sl: string | null;
  tp: string | null;
  state: (typeof ORDER_STATES)[number];
  time: string;
  expiration: string | null;
}

export interface SyncBatch {
  v: 1;
  batchId: string;
  seq: number;
  sentAt: string;
  identity: Identity;
  terminal: TerminalState;
  account: AccountState | null;
  /** Present = the complete current list (replaces the stored one). Absent = unchanged since the last batch. */
  positions: SyncPosition[] | null;
  orders: SyncOrder[] | null;
  deals: SyncDeal[];
  /** The deal history window this batch covers; `complete` = the connector has sent everything up to `to`. */
  history: { from: string; to: string; complete: boolean } | null;
  /** P2J-R1: MT5 SYMBOL_DIGITS of symbols in this message, sent when first seen or changed; only what MT5 reported. Display only. */
  symbols: { symbol: string; digits: number }[];
}

export interface PairRequest {
  v: 1;
  code: string;
  identity: Identity;
  terminal: TerminalState;
}

type Fail = { error: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TICKET = /^\d{1,20}$/;
const SYMBOL = /^[A-Za-z0-9#][A-Za-z0-9._#+-]{0,31}$/;
const DECIMAL = /^-?\d{1,18}(\.\d{1,8})?$/;
const MONEY = /^-?\d{1,18}(\.\d{1,2})?$/;
const MT5_TIME = /^\d{4}\.\d{2}\.\d{2} \d{2}:\d{2}:\d{2}$/;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number) => (typeof v === "string" && v.length <= max ? v : null);

class Invalid extends Error {}
const need = <T>(value: T | null | undefined, message: string): T => {
  if (value === null || value === undefined) throw new Invalid(message);
  return value;
};
const pattern = (v: unknown, re: RegExp, message: string) => need(typeof v === "string" && re.test(v) ? v : null, message);
const optional = (v: unknown, re: RegExp, message: string) => (v === null || v === undefined || v === "" ? null : pattern(v, re, message));
const oneOf = <T extends string>(v: unknown, list: readonly T[], message: string): T => need(list.includes(v as T) ? (v as T) : null, message);
/** MT5 reports "no stop" as 0. Stored as missing, never as a price of zero. */
const level = (v: unknown, message: string) => {
  const value = optional(v, DECIMAL, message);
  return value === null || /^-?0+(\.0+)?$/.test(value) ? null : value;
};
const positiveMoney = (v: unknown, message: string) => {
  const value = optional(v, MONEY, message);
  if (value !== null && (value.startsWith("-") || /^0+(\.0+)?$/.test(value))) throw new Invalid(message);
  return value;
};
const positiveVolume = (v: unknown, message: string) => {
  const value = pattern(v, DECIMAL, message);
  if (value.startsWith("-") || /^0+(\.0+)?$/.test(value)) throw new Invalid(message);
  return value;
};
function list<T>(v: unknown, max: number, name: string, read: (item: unknown, i: number) => T): T[] {
  if (!Array.isArray(v)) throw new Invalid(`${name} must be a list.`);
  if (v.length > max) throw new Invalid(`At most ${max} ${name} per message.`);
  return v.map(read);
}

function identity(v: unknown): Identity {
  if (!isObject(v)) throw new Invalid("The account identity is missing.");
  const server = need(text(v.server, 100), "The broker server is missing.").trim();
  if (!server) throw new Invalid("The broker server is missing.");
  return {
    login: pattern(v.login, /^\d{1,20}$/, "The MT5 login must be a number."),
    server,
    company: (text(v.company, 200) ?? "").trim(),
    currency: pattern(v.currency, /^[A-Z]{3}$/, "The account currency must be an ISO code."),
    tradeMode: oneOf(v.tradeMode, ["demo", "contest", "real"] as const, "The account trade mode is unknown."),
    marginMode: oneOf(v.marginMode, ["hedging", "netting", "exchange"] as const, "The account margin mode is unknown."),
  };
}

function terminal(v: unknown): TerminalState {
  if (!isObject(v)) throw new Invalid("The terminal state is missing.");
  const build = need(Number.isInteger(v.build) && (v.build as number) > 0 && (v.build as number) < 100_000 ? (v.build as number) : null, "Terminal build is invalid.");
  const known = Number.isInteger(v.offsetMinutes) && Math.abs(v.offsetMinutes as number) <= 14 * 60;
  if (!known && v.offsetMinutes !== null) throw new Invalid("Server time offset is invalid.");
  const offset = known ? (v.offsetMinutes as number) : null;
  return { build, connected: need(typeof v.connected === "boolean" ? v.connected : null, "Terminal connection state is missing."), offsetMinutes: offset };
}

function accountState(v: unknown): AccountState | null {
  if (v === null || v === undefined) return null;
  if (!isObject(v)) throw new Invalid("Account figures are invalid.");
  const money = (key: string) => pattern(v[key], MONEY, `Account ${key} must be an amount with at most two decimals.`);
  return {
    balance: money("balance"), equity: money("equity"), profit: money("profit"), margin: money("margin"), freeMargin: money("freeMargin"),
    marginLevel: optional(v.marginLevel, MONEY, "Margin level is invalid."), credit: money("credit"),
  };
}

function deal(v: unknown, i: number): SyncDeal {
  if (!isObject(v)) throw new Invalid(`Deal ${i + 1} is invalid.`);
  const at = `Deal ${typeof v.ticket === "string" ? v.ticket : i + 1}`;
  const type = oneOf(v.type, DEAL_TYPES, `${at}: unknown deal type.`);
  const trade = type === "buy" || type === "sell";
  return {
    ticket: pattern(v.ticket, TICKET, `${at}: ticket must be a number.`),
    order: optional(v.order, TICKET, `${at}: order ticket is invalid.`),
    position: optional(v.position, TICKET, `${at}: position id is invalid.`),
    time: pattern(v.time, MT5_TIME, `${at}: time must be YYYY.MM.DD HH:MM:SS.`),
    type,
    entry: trade ? oneOf(v.entry, ["in", "out", "inout", "outby"] as const, `${at}: unknown deal entry.`) : null,
    symbol: trade ? pattern(v.symbol, SYMBOL, `${at}: symbol is invalid.`) : null,
    volume: pattern(v.volume, DECIMAL, `${at}: volume is invalid.`),
    price: pattern(v.price, DECIMAL, `${at}: price is invalid.`),
    profit: pattern(v.profit, MONEY, `${at}: profit must have at most two decimals.`),
    commission: pattern(v.commission, MONEY, `${at}: commission must have at most two decimals.`),
    swap: pattern(v.swap, MONEY, `${at}: swap must have at most two decimals.`),
    fee: pattern(v.fee, MONEY, `${at}: fee must have at most two decimals.`),
    sl: level(v.sl, `${at}: stop loss is invalid.`),
    tp: level(v.tp, `${at}: take profit is invalid.`),
    reason: v.reason === null || v.reason === undefined ? null : oneOf(v.reason, DEAL_REASONS, `${at}: unknown deal reason.`),
    riskMoney: positiveMoney(v.riskMoney, `${at}: risk must be an amount above zero.`),
    rewardMoney: positiveMoney(v.rewardMoney, `${at}: reward must be an amount above zero.`),
  };
}

function position(v: unknown, i: number): SyncPosition {
  if (!isObject(v)) throw new Invalid(`Position ${i + 1} is invalid.`);
  const at = `Position ${typeof v.ticket === "string" ? v.ticket : i + 1}`;
  return {
    ticket: pattern(v.ticket, TICKET, `${at}: ticket must be a number.`),
    symbol: pattern(v.symbol, SYMBOL, `${at}: symbol is invalid.`),
    type: oneOf(v.type, ["buy", "sell"] as const, `${at}: type must be buy or sell.`),
    volume: positiveVolume(v.volume, `${at}: volume is invalid.`),
    priceOpen: pattern(v.priceOpen, DECIMAL, `${at}: open price is invalid.`),
    time: pattern(v.time, MT5_TIME, `${at}: time must be YYYY.MM.DD HH:MM:SS.`),
    priceCurrent: optional(v.priceCurrent, DECIMAL, `${at}: current price is invalid.`),
    sl: level(v.sl, `${at}: stop loss is invalid.`),
    tp: level(v.tp, `${at}: take profit is invalid.`),
    profit: optional(v.profit, MONEY, `${at}: profit must have at most two decimals.`),
    swap: optional(v.swap, MONEY, `${at}: swap must have at most two decimals.`),
  };
}

function order(v: unknown, i: number): SyncOrder {
  if (!isObject(v)) throw new Invalid(`Order ${i + 1} is invalid.`);
  const at = `Order ${typeof v.ticket === "string" ? v.ticket : i + 1}`;
  return {
    ticket: pattern(v.ticket, TICKET, `${at}: ticket must be a number.`),
    symbol: pattern(v.symbol, SYMBOL, `${at}: symbol is invalid.`),
    type: oneOf(v.type, ORDER_TYPES, `${at}: unsupported order type.`),
    volume: positiveVolume(v.volume, `${at}: volume is invalid.`),
    price: pattern(v.price, DECIMAL, `${at}: price is invalid.`),
    stopLimit: level(v.stopLimit, `${at}: stop limit price is invalid.`),
    sl: level(v.sl, `${at}: stop loss is invalid.`),
    tp: level(v.tp, `${at}: take profit is invalid.`),
    state: oneOf(v.state, ORDER_STATES, `${at}: unsupported order state.`),
    time: pattern(v.time, MT5_TIME, `${at}: time must be YYYY.MM.DD HH:MM:SS.`),
    expiration: optional(v.expiration, MT5_TIME, `${at}: expiration is invalid.`),
  };
}

function symbolDigits(v: unknown, i: number): { symbol: string; digits: number } {
  if (!isObject(v)) throw new Invalid(`Symbol ${i + 1} is invalid.`);
  const digits = Number.isInteger(v.digits) && (v.digits as number) >= 0 && (v.digits as number) <= 10 ? (v.digits as number) : null;
  return { symbol: pattern(v.symbol, SYMBOL, `Symbol ${i + 1}: name is invalid.`), digits: need(digits, `Symbol ${i + 1}: digits must be 0 to 10.`) };
}

function unique<T extends { ticket: string }>(items: T[], name: string) {
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.ticket)) throw new Invalid(`${name} ${item.ticket} is listed twice.`);
    seen.add(item.ticket);
  }
}

/** One sync message, fully validated, or the first problem found. */
export function parseBatch(body: unknown): SyncBatch | Fail {
  try {
    if (!isObject(body) || body.v !== PROTOCOL_VERSION) return { error: "Unsupported connector version. Update the TradeAxis connector." };
    const seq = need(Number.isSafeInteger(body.seq) && (body.seq as number) > 0 ? (body.seq as number) : null, "Message sequence is invalid.");
    const sentAt = need(typeof body.sentAt === "string" && !Number.isNaN(Date.parse(body.sentAt)) ? body.sentAt : null, "Message time is invalid.");
    const batch: SyncBatch = {
      v: 1,
      batchId: pattern(body.batchId, UUID, "Message id is invalid."),
      seq,
      sentAt,
      identity: identity(body.identity),
      terminal: terminal(body.terminal),
      account: accountState(body.account),
      positions: body.positions === null || body.positions === undefined ? null : list(body.positions, LIMITS.positions, "positions", position),
      orders: body.orders === null || body.orders === undefined ? null : list(body.orders, LIMITS.orders, "orders", order),
      deals: body.deals === undefined ? [] : list(body.deals, LIMITS.deals, "deals", deal),
      history: null,
      symbols: body.symbols === undefined || body.symbols === null ? [] : list(body.symbols, LIMITS.symbols, "symbols", symbolDigits),
    };
    if (body.history !== null && body.history !== undefined) {
      const h = body.history;
      if (!isObject(h)) throw new Invalid("History window is invalid.");
      batch.history = {
        from: pattern(h.from, MT5_TIME, "History start is invalid."),
        to: pattern(h.to, MT5_TIME, "History end is invalid."),
        complete: need(typeof h.complete === "boolean" ? h.complete : null, "History completeness is missing."),
      };
    }
    unique(batch.deals, "Deal");
    if (new Set(batch.symbols.map((x) => x.symbol)).size !== batch.symbols.length) throw new Invalid("A symbol is listed twice.");
    if (batch.positions) unique(batch.positions, "Position");
    if (batch.orders) unique(batch.orders, "Order");
    return batch;
  } catch (error) {
    if (error instanceof Invalid) return { error: error.message };
    throw error;
  }
}

export function parsePairRequest(body: unknown): PairRequest | Fail {
  try {
    if (!isObject(body) || body.v !== PROTOCOL_VERSION) return { error: "Unsupported connector version. Update the TradeAxis connector." };
    const code = normalizeCode(need(text(body.code, 40), "Enter the pairing code shown in TradeAxis."));
    if (!code) return { error: "The pairing code is not valid. Create a new code in TradeAxis." };
    return { v: 1, code, identity: identity(body.identity), terminal: terminal(body.terminal) };
  } catch (error) {
    if (error instanceof Invalid) return { error: error.message };
    throw error;
  }
}

/* ---------------- P2J-R: the desktop connector's browser authorization ---------------- */

/**
 * The TradeAxis Connector (Windows app) authorizes through the browser, like a device sign-in: it keeps a random verifier, opens TradeAxis
 * with the verifier's SHA-256 (the challenge) and the MT5 accounts it detected, and the signed-in owner approves them there. The connector
 * then claims a device token per approved account with the verifier. Nothing is copied by hand, and the challenge alone claims nothing.
 */
export const DESKTOP = {
  /** An approval waits this long for the connector to claim it, then expires unused. */
  claimMinutes: 10,
  /** Accounts in one authorization (one connector, several MT5 terminals). */
  maxAccounts: 20,
  /** A device token unused this long stops working (sliding: every accepted message renews it). */
  idleDays: 90,
} as const;

/** A detected terminal account as the connector reports it in the authorization link. Untrusted: shown for review, verified at claim. */
export interface DetectedAccount {
  identity: Identity;
  offsetMinutes: number | null;
  /** The terminal's own name (for example "ACG Markets MT5"), only for the owner's review. */
  terminal: string;
}

export interface DesktopClaim {
  v: 1;
  verifier: string;
  terminals: { identity: Identity; terminal: TerminalState }[];
}

export const VERIFIER = /^tav1_[A-Za-z0-9_-]{43}$/;
export const CHALLENGE = /^[0-9a-f]{64}$/;

/** The short code both the connector and the browser show, so the owner approves only the request their own PC made. */
export const matchCode = (challenge: string) => `${challenge.slice(0, 4)}-${challenge.slice(4, 8)}`.toUpperCase();

function base64UrlText(value: string): string | null {
  if (!/^[A-Za-z0-9_-]{1,8000}$/.test(value)) return null;
  try {
    const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4));
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

/** The accounts in an authorization link (`a` = base64url JSON), validated like a sync message, or the first problem. */
export function parseDetected(encoded: string): DetectedAccount[] | Fail {
  try {
    const json = need(base64UrlText(encoded), "The link from the connector is damaged. Start again in TradeAxis Connector.");
    let raw: unknown;
    try {
      raw = JSON.parse(json);
    } catch {
      throw new Invalid("The link from the connector is damaged. Start again in TradeAxis Connector.");
    }
    const items = list(raw, DESKTOP.maxAccounts, "accounts", (item, i) => {
      if (!isObject(item)) throw new Invalid(`Account ${i + 1} is invalid.`);
      const offset = item.offsetMinutes;
      if (offset !== null && !(Number.isInteger(offset) && Math.abs(offset as number) <= 14 * 60)) throw new Invalid("Server time offset is invalid.");
      return { identity: identity(item.identity), offsetMinutes: offset as number | null, terminal: (text(item.terminal, 100) ?? "").trim() };
    });
    if (!items.length) throw new Invalid("The connector found no signed-in MT5 account to connect.");
    const seen = new Set<string>();
    for (const item of items) {
      const key = `${item.identity.login}|${serverKeyOf(item.identity.server)}`;
      if (seen.has(key)) throw new Invalid(`MT5 login ${item.identity.login} is listed twice.`);
      seen.add(key);
    }
    return items;
  } catch (error) {
    if (error instanceof Invalid) return { error: error.message };
    throw error;
  }
}

export function parseDesktopClaim(body: unknown): DesktopClaim | Fail {
  try {
    if (!isObject(body) || body.v !== PROTOCOL_VERSION) return { error: "Unsupported connector version. Update the TradeAxis connector." };
    const verifier = pattern(body.verifier, VERIFIER, "The authorization request is invalid. Start again in TradeAxis Connector.");
    const terminals = list(body.terminals, DESKTOP.maxAccounts, "terminals", (item, i) => {
      if (!isObject(item)) throw new Invalid(`Terminal ${i + 1} is invalid.`);
      return { identity: identity(item.identity), terminal: terminal(item.terminal) };
    });
    if (!terminals.length) throw new Invalid("No terminal to authorize.");
    return { v: 1, verifier, terminals };
  } catch (error) {
    if (error instanceof Invalid) return { error: error.message };
    throw error;
  }
}

/** Upper case without spaces or dashes; null unless it has the exact length and alphabet. */
export function normalizeCode(raw: string): string | null {
  const code = raw.toUpperCase().replace(/[\s-]/g, "");
  return code.length === PAIRING.length && [...code].every((c) => PAIRING.alphabet.includes(c)) ? code : null;
}

/** Same rule as accounts.server_key: no case, spaces or punctuation. */
export const serverKeyOf = (server: string) => server.toLowerCase().replace(/[^a-z0-9]/g, "");

/** MT5 server wall time to a UTC instant through the account's confirmed broker zone, or the reason it cannot be converted. */
export function brokerInstant(raw: string, zone: string): number | string {
  if (!isSupportedZone(zone)) return "The broker time zone is not set.";
  const wall = parseWallTime(raw, "ymd");
  if (!wall) return `Time ${raw} is not a valid date.`;
  const instant = zonedToUtc(wall, zone);
  if (instant === "gap") return `Time ${raw} does not exist in ${zone} (daylight-saving change).`;
  if (instant === "repeat") return `Time ${raw} happens twice in ${zone} (daylight-saving change).`;
  return instant;
}

const exact = (value: string) => {
  const parsed = parseDecimal(value, ".");
  if (typeof parsed === "string") throw new Error(parsed);
  return parsed;
};

/** A synchronized trade deal in the shape the P2I position builder reads, so both paths build trades exactly the same way. */
export function toTradeDealRow(d: SyncDeal, zone: string, line: number): TradeDealRow | string {
  if ((d.type !== "buy" && d.type !== "sell") || !d.entry || !d.symbol) return "Not a trade deal.";
  if (!d.position) return `Deal ${d.ticket} has no position id.`;
  const instant = brokerInstant(d.time, zone);
  if (typeof instant === "string") return `Deal ${d.ticket}: ${instant}`;
  return {
    line, kind: "trade", deal: d.ticket, order: d.order, position: d.position, symbol: d.symbol, side: d.type, entry: d.entry,
    executedAt: instant, rawTime: d.time, volume: exact(d.volume), price: exact(d.price), stopLoss: d.sl === null ? null : exact(d.sl),
    takeProfit: d.tp === null ? null : exact(d.tp), profit: exact(d.profit), commission: exact(d.commission), swap: exact(d.swap), fee: exact(d.fee),
  };
}

/* ---------------- P2J-R2: the dashboard's connection code ---------------- */

/**
 * The owner selects saved MT5 accounts in TradeAxis and gets one connection code for TradeAxis Connector. 12 characters of the 31-letter
 * alphabet (about 59 bits), valid 10 minutes, shown once, redeemed once for all of its accounts. It authorizes reporting for exactly those
 * accounts and nothing else; it is a pairing secret, not a second sign-in factor.
 */
export const CONNECT_CODE = { length: 12, group: 4, minutes: 10, maxAccounts: 20 } as const;

/** "ABCD-EFGH-JKLM", as the dashboard shows it. */
export const groupedCode = (code: string) => code.match(new RegExp(`.{1,${CONNECT_CODE.group}}`, "g"))?.join("-") ?? code;

/** The code of a connector's request, with the spaces, dashes and letter case a person may type; or why it cannot be one. */
export function parseConnectRequest(body: unknown): { code: string } | Fail {
  if (!isObject(body) || body.v !== PROTOCOL_VERSION) return { error: "Unsupported connector version. Update TradeAxis Connector." };
  const code = typeof body.code === "string" && body.code.length <= 40 ? body.code.replace(/[\s-]/g, "").toUpperCase() : "";
  if (code.length !== CONNECT_CODE.length || [...code].some((c) => !PAIRING.alphabet.includes(c))) {
    return { error: `A connection code has ${CONNECT_CODE.length} letters and digits. Check it in TradeAxis.` };
  }
  return { code };
}

/** The broker zone suggested by the observed server offset: UTC, or New York close (+7, the common MT5 server time), else none. */
export function suggestZone(offsetMinutes: number | null, now = Date.now()): string | null {
  if (offsetMinutes === null) return null;
  if (offsetMinutes === 0) return "UTC";
  const ny = brokerInstant(mt5Wall(now + offsetMinutes * 60_000), "MT5/NewYork+7");
  return typeof ny === "number" && Math.abs(ny - now) < 120_000 ? "MT5/NewYork+7" : null;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** An instant written as MT5 writes wall times, reading the instant's UTC fields. */
export function mt5Wall(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}.${pad(d.getUTCMonth() + 1)}.${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

export { decimalText };
