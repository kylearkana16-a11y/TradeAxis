import { csvRecords, decodeCsv } from "@/lib/imports";

/**
 * P2I: MT5 deal-history CSV import, shared by the browser preview and the server, which parses the file again and trusts nothing the
 * browser computed. Amounts are exact: decimals are read as text into integers of 10^-8 and never pass through floating point.
 *
 * Supported input (owner decision 2026-12-24): one table of MT5 deals, one row per deal, with the columns the owner maps once per file.
 * MetaQuotes documents no CSV export of the history report (only HTML and PDF), so no layout is treated as verified: column names are
 * only suggested, and every file is checked row by row. See docs/backend/mt5-integration.md, "P2I".
 */

export const MT5_FORMAT = "mt5-deals-csv-v1";
export const MAX_MT5_MB = 1;
export const MAX_MT5_BYTES = MAX_MT5_MB * 1024 * 1024;
export const MAX_MT5_ROWS = 5000;
/** Server-time convention of many MT5 brokers: New York time plus 7 hours (UTC+2 in winter, UTC+3 during US daylight saving). */
export const NY_CLOSE_ZONE = "MT5/NewYork+7";

export const DEAL_FIELDS = [
  { key: "time", label: "Time", required: true, names: ["time"] },
  { key: "deal", label: "Deal ticket", required: true, names: ["deal"] },
  { key: "order", label: "Order ticket", required: false, names: ["order"] },
  { key: "position", label: "Position ID", required: true, names: ["position", "positionid"] },
  { key: "symbol", label: "Symbol", required: true, names: ["symbol"] },
  { key: "type", label: "Type", required: true, names: ["type"] },
  { key: "entry", label: "Direction (in / out)", required: true, names: ["direction", "entry"] },
  { key: "volume", label: "Volume", required: true, names: ["volume"] },
  { key: "price", label: "Price", required: true, names: ["price"] },
  { key: "stopLoss", label: "S / L", required: false, names: ["sl", "stoploss"] },
  { key: "takeProfit", label: "T / P", required: false, names: ["tp", "takeprofit"] },
  { key: "commission", label: "Commission", required: true, names: ["commission"] },
  { key: "swap", label: "Swap", required: true, names: ["swap"] },
  // Required: trade_deals.fee holds a value, and a missing column is never written as zero.
  { key: "fee", label: "Fee", required: true, names: ["fee"] },
  { key: "profit", label: "Profit", required: true, names: ["profit"] },
  { key: "comment", label: "Comment", required: false, names: ["comment"] },
] as const;

export type DealField = (typeof DEAL_FIELDS)[number]["key"];
export type DealMapping = Record<DealField, number | null>;
export type DateOrder = "ymd" | "dmy" | "mdy";
export type DecimalMark = "." | ",";

export interface Mt5Options {
  /** 1-based line of the column names in the file. */
  headerLine: number;
  /** IANA zone of the broker server, or NY_CLOSE_ZONE. Chosen by the owner, never guessed. */
  timeZone: string;
  dateOrder: DateOrder;
  decimal: DecimalMark;
}

export interface Mt5Table {
  delimiter: string;
  headers: string[];
  headerLine: number;
  rows: { line: number; cells: string[] }[];
  /** First line after the table that was not read (a section title such as "Open Positions"), or null. */
  stoppedAt: number | null;
}

/* ---------- exact decimals ---------- */

const SCALE = 100_000_000n;
const CENT = 1_000_000n;
const MONEY_LIMIT = 10n ** 18n * SCALE;

/** A value of the file as an error message quotes it: a file can hold a megabyte where a number belongs. */
export const quoted = (raw: string) => (raw.length > 80 ? `"${raw.slice(0, 80)}…"` : `"${raw}"`);

/** Reads a number written with the chosen decimal mark. Thousands separators are accepted only where they cannot be a decimal mark. */
export function parseDecimal(raw: string, mark: DecimalMark): bigint | string {
  let text = raw.trim().replace(/\u2212/g, "-").replace(/[\s\u00a0\u202f']/g, "");
  if (!text) return "is empty";
  const other = mark === "." ? "," : ".";
  if (text.includes(other)) {
    const grouped = mark === "." ? /^[+-]?\d{1,3}(,\d{3})+\.\d+$/ : /^[+-]?\d{1,3}(\.\d{3})+,\d+$/;
    if (!grouped.test(text)) return `is ambiguous: ${quoted(raw.trim())} (decimal mark is "${mark}")`;
    text = text.split(other).join("");
  }
  if (mark === ",") text = text.replace(",", ".");
  const match = /^([+-]?)(\d{1,12})(?:\.(\d+))?$/.exec(text);
  if (!match) return `is not a number: ${quoted(raw.trim())}`;
  const decimals = match[3] ?? "";
  if (decimals.length > 8) return "has more than 8 decimals";
  const value = BigInt(match[2]) * SCALE + BigInt(decimals.padEnd(8, "0") || "0");
  return match[1] === "-" ? -value : value;
}

/** Exact decimal text of a scaled value, without trailing zeros beyond `min` decimals. */
export function decimalText(value: bigint, min = 0): string {
  const sign = value < 0n ? "-" : "";
  const abs = value < 0n ? -value : value;
  let fraction = (abs % SCALE).toString().padStart(8, "0").replace(/0+$/, "");
  if (fraction.length < min) fraction = fraction.padEnd(min, "0");
  return `${sign}${abs / SCALE}${fraction ? `.${fraction}` : ""}`;
}

const isCents = (value: bigint) => value % CENT === 0n;
const sum = (values: bigint[]) => values.reduce((a, b) => a + b, 0n);
/** Volume-weighted average price, rounded half up to 8 decimals (a derived figure; each deal keeps its own exact price). */
function weightedPrice(deals: { volume: bigint; price: bigint }[]): bigint {
  const volume = sum(deals.map((d) => d.volume));
  const total = sum(deals.map((d) => d.volume * d.price));
  return (total * 2n + volume) / (volume * 2n);
}

/* ---------- broker time ---------- */

interface Wall {
  y: number;
  m: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

/** Reads a date and time in the chosen order. MT5 writes 2026.12.03 14:30 or 2026.12.03 14:30:05. */
export function parseWallTime(raw: string, order: DateOrder): Wall | null {
  const match = /^(\d{1,4})([.\-/])(\d{1,2})\2(\d{1,4})[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?$/.exec(raw.trim());
  if (!match) return null;
  const [a, b, c] = [match[1], match[3], match[4]];
  const parts = order === "ymd" ? [a, b, c] : order === "dmy" ? [c, b, a] : [c, a, b];
  if (parts[0].length !== 4) return null;
  const [y, m, d] = parts.map(Number);
  const wall = { y, m, d, h: Number(match[5]), mi: Number(match[6]), s: Number(match[7] ?? 0) };
  const check = new Date(Date.UTC(y, m - 1, d, wall.h, wall.mi, wall.s));
  const valid =
    check.getUTCFullYear() === y && check.getUTCMonth() === m - 1 && check.getUTCDate() === d && wall.h < 24 && wall.mi < 60 && wall.s < 60;
  return valid && y >= 1970 ? wall : null;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(zone: string) {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
    formatters.set(zone, f);
  }
  return f;
}

export function isSupportedZone(zone: string): boolean {
  if (zone === NY_CLOSE_ZONE) return true;
  if (!/^[A-Za-z_]+(\/[A-Za-z0-9_+\-]+){0,2}$/.test(zone)) return false;
  try {
    formatter(zone);
    return true;
  } catch {
    return false;
  }
}

const wallMs = (w: Wall) => Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s);
function wallOf(zone: string, ms: number): number {
  const parts = Object.fromEntries(formatter(zone).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
}

/**
 * Offset of a zone from UTC at an instant. Formatting a date is slow and a report asks for thousands, so the answer of a quarter of an hour
 * is kept, unless the offset changes inside that quarter or has seconds.
 */
const QUARTER = 900_000;
const offsets = new Map<string, number>();
function offsetAt(zone: string, ms: number): number {
  const quarter = Math.floor(ms / QUARTER);
  const key = `${zone}|${quarter}`;
  const known = offsets.get(key);
  if (known !== undefined) return known;
  const start = quarter * QUARTER;
  const offset = wallOf(zone, start) - start;
  if (offset % 60_000 !== 0 || wallOf(zone, start + QUARTER - 1000) - (start + QUARTER - 1000) !== offset) return wallOf(zone, ms) - ms;
  if (offsets.size >= 20_000) offsets.clear();
  offsets.set(key, offset);
  return offset;
}

/** The UTC instant of a wall-clock time in `zone`; "gap" when daylight saving skips it, "repeat" when it happens twice. */
export function zonedToUtc(wall: Wall, zone: string): number | "gap" | "repeat" {
  const shift = zone === NY_CLOSE_ZONE ? 7 * 3_600_000 : 0;
  const ianaZone = zone === NY_CLOSE_ZONE ? "America/New_York" : zone;
  const local = wallMs(wall) - shift;
  const hour = 3_600_000;
  const candidates = new Set<number>();
  for (const probe of [local - 12 * hour, local + 12 * hour]) {
    const offset = offsetAt(ianaZone, probe);
    const instant = local - offset;
    if (instant + offsetAt(ianaZone, instant) === local) candidates.add(instant);
  }
  if (candidates.size === 0) return "gap";
  if (candidates.size > 1) return "repeat";
  return [...candidates][0];
}

/** Calendar day of an instant in Asia/Manila: the trading day of a trade closed then (existing rule). */
const manila = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" });
export const manilaDay = (ms: number) => manila.format(new Date(ms));

/* ---------- reading the file ---------- */

export async function readMt5File(file: File): Promise<{ error: string } | { text: string }> {
  if (!/\.csv$/i.test(file.name)) return { error: "Choose a .csv file." };
  if (file.size === 0) return { error: "The file is empty." };
  if (file.size > MAX_MT5_BYTES) return { error: `Choose a CSV file up to ${MAX_MT5_MB} MB.` };
  try {
    return { text: decodeCsv(await file.arrayBuffer()) };
  } catch {
    return { error: "Could not read the file as text. Save it as UTF-8 or UTF-16 CSV." };
  }
}

const normalize = (header: string) => header.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The first line whose cells name a deal ticket and a position, as an MT5 deal table does. Only a suggestion; the owner can change it. */
export function suggestHeaderLine(text: string): number {
  const parsed = csvRecords(text);
  if ("error" in parsed) return 1;
  const header = parsed.records.find((r) => {
    const names = r.cells.map(normalize);
    return names.includes("deal") && (names.includes("position") || names.includes("positionid"));
  });
  return header?.line ?? parsed.records[0]?.line ?? 1;
}

export const suggestDecimal = (delimiter: string): DecimalMark => (delimiter === ";" ? "," : ".");

/**
 * The deal table: the row at `headerLine` names the columns and the rows below it are deals. The table ends at a row with one filled cell
 * only, the way a saved report starts its next section; that line is reported, never read as a deal.
 */
export function readTable(text: string, headerLine: number): { error: string } | Mt5Table {
  if (text.length > MAX_MT5_BYTES) return { error: `The file is larger than ${MAX_MT5_MB} MB.` };
  const parsed = csvRecords(text);
  if ("error" in parsed) return parsed;
  const index = parsed.records.findIndex((r) => r.line === headerLine);
  if (index < 0) return { error: `Line ${headerLine} is empty or not in the file. Choose the line that holds the column names.` };
  const header = parsed.records[index];
  if (header.cells.length < 2) return { error: `Line ${headerLine} holds no column names.` };
  const rows: Mt5Table["rows"] = [];
  let stoppedAt: number | null = null;
  for (const record of parsed.records.slice(index + 1)) {
    if (record.cells.filter(Boolean).length === 1) {
      stoppedAt = record.line;
      break;
    }
    rows.push(record);
  }
  if (!rows.length) return { error: "The table has column names but no deals." };
  if (rows.length > MAX_MT5_ROWS) return { error: `The table has ${rows.length} rows. Import at most ${MAX_MT5_ROWS.toLocaleString("en-US")} at a time.` };
  return { delimiter: parsed.delimiter, headers: header.cells, headerLine, rows, stoppedAt };
}

/** Maps only unmistakable column names. A repeated name, such as two "Time" or "Price" columns, is left to the owner. */
export function suggestDealMapping(headers: readonly string[]): DealMapping {
  const names = headers.map(normalize);
  const find = (candidates: readonly string[]) => {
    for (const candidate of candidates) {
      const first = names.indexOf(candidate);
      if (first >= 0) return first === names.lastIndexOf(candidate) ? first : null;
    }
    return null;
  };
  return Object.fromEntries(DEAL_FIELDS.map((f) => [f.key, find(f.names)])) as DealMapping;
}

export function dealMappingError(mapping: DealMapping, columns: number): string | null {
  const missing = DEAL_FIELDS.filter((f) => f.required && mapping[f.key] === null).map((f) => f.label);
  if (missing.length) return `Choose a column for: ${missing.join(", ")}.`;
  const used = Object.values(mapping).filter((i): i is number => i !== null);
  if (used.some((i) => !Number.isInteger(i) || i < 0 || i >= columns)) return "A chosen column is not in the file.";
  return new Set(used).size < used.length ? "Each column can be used for one field only." : null;
}

export function optionsError(options: Mt5Options): string | null {
  if (!isSupportedZone(options.timeZone)) return "Choose the time zone of the broker server.";
  if (!["ymd", "dmy", "mdy"].includes(options.dateOrder)) return "Choose the date order of the file.";
  if (options.decimal !== "." && options.decimal !== ",") return "Choose the decimal mark of the file.";
  if (!Number.isInteger(options.headerLine) || options.headerLine < 1) return "Choose the line that holds the column names.";
  return null;
}

/* ---------- deals ---------- */

const BALANCE_TYPES = new Set([
  "balance", "credit", "charge", "correction", "bonus", "commission", "commissiondaily", "commissionmonthly", "agentcommissiondaily",
  "agentcommissionmonthly", "commissionagentdaily", "commissionagentmonthly", "interest", "dividend", "dividendfranked", "tax",
]);
const CANCELED_TYPES = new Set(["buycanceled", "sellcanceled", "canceledbuy", "canceledsell", "buycancelled", "sellcancelled"]);
const ENTRIES: Record<string, Entry> = { in: "in", out: "out", inout: "inout", outby: "outby" };
type Entry = "in" | "out" | "inout" | "outby";

export interface TradeDealRow {
  line: number;
  kind: "trade";
  deal: string;
  order: string | null;
  position: string;
  symbol: string;
  side: "buy" | "sell";
  entry: Entry;
  executedAt: number;
  rawTime: string;
  volume: bigint;
  price: bigint;
  stopLoss: bigint | null;
  takeProfit: bigint | null;
  profit: bigint;
  commission: bigint;
  swap: bigint;
  fee: bigint | null;
  /**
   * P2I-R: an MT5 report does not say which of several identical closing deals belongs to which position. The trade's values are the
   * same either way; the deal's own link is not known, so it is not stored.
   */
  unlinked?: boolean;
}
export interface BalanceDealRow {
  line: number;
  kind: "balance";
  deal: string;
  type: string;
  executedAt: number;
  rawTime: string;
  amount: bigint;
}
export type DealRow =
  | TradeDealRow
  | BalanceDealRow
  | { line: number; kind: "canceled"; deal: string }
  | { line: number; kind: "invalid"; errors: string[] };

const TICKET = /^\d{1,20}$/;
const SYMBOL = /^[A-Za-z0-9#][A-Za-z0-9._#-]{0,31}$/;

/** Validates one row. Every problem is named; nothing is rounded, guessed or filled in. */
export function parseDeal(line: number, cells: string[], columns: number, mapping: DealMapping, options: Mt5Options, now: number): DealRow {
  if (cells.length !== columns) return { line, kind: "invalid", errors: [`Expected ${columns} columns, found ${cells.length}.`] };
  const cell = (field: DealField) => (mapping[field] === null ? "" : (cells[mapping[field]!] ?? "").trim());
  const errors: string[] = [];
  const number = (field: DealField, label: string, { optional = false, positive = false } = {}): bigint | null => {
    const text = cell(field);
    if (optional && (text === "" || /^[+-]?0+([.,]0+)?$/.test(text))) return null;
    const value = parseDecimal(text, options.decimal);
    if (typeof value === "string") errors.push(`${label} ${value}.`);
    else if (positive && value <= 0n) errors.push(`${label} must be above zero.`);
    else return value;
    return null;
  };

  const deal = cell("deal");
  if (!TICKET.test(deal)) errors.push("Deal ticket must be digits only.");
  const rawTime = cell("time");
  const wall = parseWallTime(rawTime, options.dateOrder);
  let executedAt: number | null = null;
  if (!wall) errors.push(`Time ${quoted(rawTime)} does not match the chosen date order.`);
  else {
    const instant = zonedToUtc(wall, options.timeZone);
    if (instant === "gap") errors.push(`Time ${rawTime} does not exist in ${options.timeZone} (daylight saving change).`);
    else if (instant === "repeat") errors.push(`Time ${rawTime} happens twice in ${options.timeZone} (daylight saving change). Ambiguous.`);
    else if (instant > now) errors.push(`Time ${rawTime} is in the future.`);
    else executedAt = instant;
  }
  const typeText = cell("type").toLowerCase().replace(/[^a-z]/g, "");
  const profit = number("profit", "Profit");

  if (CANCELED_TYPES.has(typeText)) return TICKET.test(deal) ? { line, kind: "canceled", deal } : { line, kind: "invalid", errors: ["Deal ticket must be digits only."] };
  if (BALANCE_TYPES.has(typeText)) {
    if (errors.length || executedAt === null || profit === null) return { line, kind: "invalid", errors };
    return { line, kind: "balance", deal, type: cell("type"), executedAt, rawTime, amount: profit };
  }
  if (typeText !== "buy" && typeText !== "sell") {
    errors.push(`Type ${quoted(cell("type"))} is not a supported MT5 deal type.`);
    return { line, kind: "invalid", errors };
  }
  const position = cell("position");
  if (!TICKET.test(position) || /^0+$/.test(position)) errors.push("Position ID must be digits only.");
  const orderText = cell("order");
  if (orderText && !TICKET.test(orderText)) errors.push("Order ticket must be digits only.");
  const symbol = cell("symbol");
  if (!SYMBOL.test(symbol)) errors.push("Symbol is missing or not valid.");
  const entryText = cell("entry").toLowerCase().replace(/[^a-z]/g, "");
  const entry = Object.hasOwn(ENTRIES, entryText) ? ENTRIES[entryText] : null;
  if (!entry) errors.push(`Direction ${quoted(cell("entry"))} must be in, out, in/out or out by.`);
  const volume = number("volume", "Volume", { positive: true });
  if (volume !== null && volume >= 10_000_000_000n * SCALE) errors.push("Volume is too large.");
  const price = number("price", "Price", { positive: true });
  const stopLoss = mapping.stopLoss === null ? null : number("stopLoss", "S / L", { optional: true, positive: true });
  const takeProfit = mapping.takeProfit === null ? null : number("takeProfit", "T / P", { optional: true, positive: true });
  const commission = number("commission", "Commission");
  const swap = number("swap", "Swap");
  const fee = mapping.fee === null ? null : number("fee", "Fee");
  if (errors.length || executedAt === null || !entry || volume === null || price === null || profit === null || commission === null || swap === null) {
    return { line, kind: "invalid", errors };
  }
  return {
    line, kind: "trade", deal, order: orderText && !/^0+$/.test(orderText) ? orderText : null, position, symbol, side: typeText, entry,
    executedAt, rawTime, volume, price, stopLoss, takeProfit, profit, commission, swap, fee: mapping.fee === null ? null : (fee ?? 0n),
  };
}

/* ---------- positions ---------- */

/** One closed position as it will be saved: every money value is exact decimal text in the account's currency. */
export interface TradeValues {
  externalKey: string;
  ticket: string;
  symbol: string;
  direction: "Buy" | "Sell";
  tradingDay: string;
  openedAt: string;
  closedAt: string;
  entryPrice: string;
  exitPrice: string;
  lots: string;
  stopLoss: string | null;
  takeProfit: string | null;
  /** Costs above zero, as the pages expect them; a negative swap is interest received. Null when the file has no such column. */
  commission: string;
  swap: string;
  fees: string | null;
  recordedNet: string;
  grossProfit: string;
}

export type PositionStatus = "new" | "duplicate" | "ambiguous" | "open" | "incomplete" | "invalid";

export interface PositionItem {
  key: string;
  position: string;
  symbol: string;
  status: PositionStatus;
  note: string;
  lines: number[];
  deals: TradeDealRow[];
  trade: TradeValues | null;
  /** Historical manual trades with the same account, symbol, side and closing day: candidates only, never merged automatically. */
  candidates: string[];
}

export interface ExistingRecords {
  /** Every trade of the destination account, removed ones included. */
  trades: { id: string; externalKey: string | null; manual: boolean; voided: boolean; symbol: string; direction: string; day: string; net: string }[];
  /** Deal tickets already stored for the account. */
  dealTickets: ReadonlySet<string>;
  /** Positions the owner already matched to a historical manual trade in an earlier import. */
  keptManual: ReadonlyMap<string, string>;
}

export type LineOutcome = "imported" | "duplicate" | "ambiguous" | "open" | "incomplete" | "invalid" | "balance" | "canceled";

export interface LineItem {
  line: number;
  outcome: LineOutcome;
  message: string;
  position: string | null;
}

export interface Mt5Review {
  positions: PositionItem[];
  /** Every data line of the table with what happens to it. */
  lines: LineItem[];
  balance: BalanceDealRow[];
  counts: {
    rows: number;
    new: number;
    duplicate: number;
    ambiguous: number;
    open: number;
    incomplete: number;
    invalidPositions: number;
    invalidRows: number;
    balance: number;
    canceled: number;
  };
}

const same = (a: TradeDealRow, b: TradeDealRow) =>
  JSON.stringify({ ...a, line: 0 }, (_, v) => (typeof v === "bigint" ? v.toString() : v)) ===
  JSON.stringify({ ...b, line: 0 }, (_, v) => (typeof v === "bigint" ? v.toString() : v));

/** Builds a closed position into the values of one trade, or names why it cannot be one. */
function buildPosition(deals: TradeDealRow[], hasFee: boolean): { trade: TradeValues } | { status: "open" | "incomplete" | "invalid"; note: string } {
  if (deals.some((d) => d.entry === "inout")) return { status: "invalid", note: "Position reversal (in/out deal) is not supported. Nothing from it is imported." };
  const symbols = new Set(deals.map((d) => d.symbol.toUpperCase()));
  if (symbols.size > 1) return { status: "invalid", note: `Deals of one position name different symbols (${[...symbols].join(", ")}).` };
  const ins = deals.filter((d) => d.entry === "in");
  const outs = deals.filter((d) => d.entry !== "in");
  if (!ins.length) return { status: "incomplete", note: "Its opening deal is not in this file. Export a period that includes the opening." };
  const side = ins[0].side;
  if (ins.some((d) => d.side !== side) || outs.some((d) => d.side === side)) {
    return { status: "invalid", note: "Opening and closing deals do not have opposite types." };
  }
  const opened = sum(ins.map((d) => d.volume));
  const closed = sum(outs.map((d) => d.volume));
  if (!outs.length || closed < opened) {
    return { status: "open", note: `Still open: ${decimalText(closed)} of ${decimalText(opened)} lots closed. It is imported from a file that includes its close.` };
  }
  if (closed > opened) return { status: "incomplete", note: "More volume closed than opened: part of its opening is not in this file." };
  const openedAt = Math.min(...ins.map((d) => d.executedAt));
  const closedAt = Math.max(...outs.map((d) => d.executedAt));
  if (closedAt < openedAt) return { status: "invalid", note: "It closes before it opens." };
  const profit = sum(deals.map((d) => d.profit));
  const commission = sum(deals.map((d) => d.commission));
  const swap = sum(deals.map((d) => d.swap));
  const fee = sum(deals.map((d) => d.fee ?? 0n));
  const net = profit + commission + swap + fee;
  if (![profit, commission, swap, fee].every(isCents)) {
    return { status: "invalid", note: "Its amounts have more than two decimals. TradeAxis never rounds an amount." };
  }
  // numeric(20,2) holds 18 integer digits.
  if ([net, commission, swap, fee].some((v) => v >= MONEY_LIMIT || v <= -MONEY_LIMIT)) return { status: "invalid", note: "Its amounts are too large." };
  const first = ins.reduce((a, b) => (b.executedAt < a.executedAt ? b : a));
  const position = deals[0].position;
  return {
    trade: {
      // Upper case: trades_external_key_check.
      externalKey: `POSITION:${position}`,
      ticket: position,
      symbol: first.symbol,
      direction: side === "buy" ? "Buy" : "Sell",
      tradingDay: manilaDay(closedAt),
      openedAt: new Date(openedAt).toISOString(),
      closedAt: new Date(closedAt).toISOString(),
      entryPrice: decimalText(weightedPrice(ins)),
      exitPrice: decimalText(weightedPrice(outs)),
      lots: decimalText(opened),
      stopLoss: first.stopLoss === null ? null : decimalText(first.stopLoss),
      takeProfit: first.takeProfit === null ? null : decimalText(first.takeProfit),
      commission: decimalText(-commission, 2),
      swap: decimalText(-swap, 2),
      fees: hasFee ? decimalText(-fee, 2) : null,
      recordedNet: decimalText(net, 2),
      grossProfit: decimalText(profit, 2),
    },
  };
}

function unlinkedNote(deals: TradeDealRow[]) {
  const count = deals.filter((d) => d.unlinked).length;
  return count
    ? `${count === 1 ? "One closing deal is" : `${count} closing deals are`} identical to another position's; the report does not say which ticket is whose, so ${count === 1 ? "its ticket is" : "their tickets are"} not stored. The trade's values are exact.`
    : "";
}

/**
 * Turns parsed rows into positions and compares them with what the account already holds. Broker identifiers decide: the position id
 * within the destination account. A historical manual trade with the same symbol, side and closing day is only a candidate.
 */
export function reviewDeals(
  rows: DealRow[],
  existing: ExistingRecords,
  hasFee: boolean,
  /** P2I-R reports: positions refused by the report check (with the reason), and lines that are not deals (Positions table rows). */
  report?: { refused: ReadonlyMap<string, string>; lines: LineItem[] },
): Mt5Review {
  const lines: LineItem[] = [...(report?.lines ?? [])];
  const byTicket = new Map<string, TradeDealRow>();
  const groups = new Map<string, TradeDealRow[]>();
  const conflicts = new Set<string>();
  const balance: BalanceDealRow[] = [];
  const balanceTickets = new Set<string>();
  const ticketsSeen = new Map<string, number>();
  let canceled = 0;

  for (const row of rows) {
    if (row.kind === "invalid") lines.push({ line: row.line, outcome: "invalid", message: row.errors.join(" "), position: null });
    else if (row.kind === "canceled") {
      canceled++;
      lines.push({ line: row.line, outcome: "canceled", message: "Canceled deal: no result, not imported.", position: null });
    } else if (row.kind === "balance") {
      const repeat = ticketsSeen.get(row.deal);
      if (repeat !== undefined) {
        lines.push({ line: row.line, outcome: "duplicate", message: `Repeats deal ${row.deal} from line ${repeat}.`, position: null });
        continue;
      }
      ticketsSeen.set(row.deal, row.line);
      balanceTickets.add(row.deal);
      balance.push(row);
      lines.push({
        line: row.line, outcome: "balance",
        message: `${row.type} operation: not a trade, not added to the financial ledger. Record a real cash movement under Finances.`, position: null,
      });
    } else {
      const earlier = byTicket.get(row.deal);
      if (earlier && same(earlier, row)) {
        lines.push({ line: row.line, outcome: "duplicate", message: `Repeats deal ${row.deal} from line ${earlier.line}.`, position: row.position });
        continue;
      }
      if (earlier || balanceTickets.has(row.deal)) {
        conflicts.add(row.position);
        if (earlier) conflicts.add(earlier.position);
      }
      ticketsSeen.set(row.deal, row.line);
      byTicket.set(row.deal, row);
      const list = groups.get(row.position) ?? [];
      list.push(row);
      groups.set(row.position, list);
    }
  }

  const byKey = new Map(existing.trades.filter((t) => t.externalKey).map((t) => [t.externalKey!, t]));
  const dayKey = (symbol: string, direction: string, day: string) => `${symbol.toUpperCase()}|${direction}|${day}`;
  const manual = new Map<string, string[]>();
  for (const t of existing.trades) {
    if (!t.manual || t.voided) continue;
    const key = dayKey(t.symbol, t.direction, t.day);
    const same = manual.get(key);
    if (same) same.push(t.id);
    else manual.set(key, [t.id]);
  }
  const positions: PositionItem[] = [];
  for (const [position, deals] of groups) {
    deals.sort((a, b) => a.executedAt - b.executedAt || a.line - b.line);
    const key = `POSITION:${position}`;
    const base = { key, position, symbol: deals[0].symbol, lines: deals.map((d) => d.line), deals, trade: null, candidates: [] as string[] };
    const recorded = byKey.get(key);
    const built = buildPosition(deals, hasFee);
    let item: PositionItem;
    if (conflicts.has(position)) {
      item = { ...base, status: "invalid", note: "The file lists one deal ticket twice with different values." };
    } else if (recorded) {
      const trade = "trade" in built ? built.trade : null;
      const differs = trade && (trade.recordedNet !== recorded.net || trade.tradingDay !== recorded.day);
      const note = recorded.voided
        ? "Already imported and later removed. It stays removed."
        : differs
          ? `Already recorded with different values (${recorded.day}, ${recorded.net}). The recorded trade is kept.`
          : "Already recorded.";
      item = { ...base, trade, status: "duplicate", note };
    } else if (existing.keptManual.has(key)) {
      item = { ...base, status: "duplicate", note: "Matched earlier to a historical manual trade, which was kept." };
    } else if (report?.refused.has(position)) {
      item = { ...base, status: "invalid", note: report.refused.get(position)! };
    } else if (!("trade" in built)) {
      item = { ...base, status: built.status, note: built.note };
    } else if (deals.some((d) => existing.dealTickets.has(d.deal))) {
      item = { ...base, status: "invalid", note: "A deal of this position is already recorded under another trade." };
    } else {
      const t = built.trade;
      const candidates = manual.get(dayKey(t.symbol, t.direction, t.tradingDay)) ?? [];
      item = candidates.length
        ? { ...base, trade: t, candidates, status: "ambiguous", note: `Possible match with ${candidates.length === 1 ? "a historical manual trade" : `${candidates.length} historical manual trades`} on the same day. Choose what to do.` }
        : { ...base, trade: t, status: "new", note: unlinkedNote(deals) };
    }
    positions.push(item);
    const outcome: LineOutcome = item.status === "new" ? "imported" : item.status;
    for (const deal of deals) lines.push({ line: deal.line, outcome, message: item.note, position });
  }
  lines.sort((a, b) => a.line - b.line);
  positions.sort((a, b) => (a.trade?.closedAt ?? "").localeCompare(b.trade?.closedAt ?? "") || a.lines[0] - b.lines[0]);
  const countOf = (status: PositionStatus) => positions.filter((p) => p.status === status).length;
  return {
    positions,
    lines,
    balance,
    counts: {
      rows: rows.length,
      new: countOf("new"),
      duplicate: countOf("duplicate"),
      ambiguous: countOf("ambiguous"),
      open: countOf("open"),
      incomplete: countOf("incomplete"),
      invalidPositions: countOf("invalid"),
      invalidRows: lines.filter((l) => l.outcome === "invalid" && l.position === null).length,
      balance: balance.length,
      canceled,
    },
  };
}

/** A file read and checked without any saved record; `review` compares it with the account's, which is quick. */
export type PreparedImport = { error: string } | { table: Mt5Table; review: (existing: ExistingRecords) => Mt5Review };

/** The whole check of one file: table, mapping, options and every row. */
export function checkMt5File(
  text: string,
  mapping: DealMapping,
  options: Mt5Options,
  existing: ExistingRecords,
  now: number,
): { error: string } | { table: Mt5Table; review: Mt5Review } {
  const checked = prepareMt5File(text, mapping, options, now);
  return "error" in checked ? checked : { table: checked.table, review: checked.review(existing) };
}

export function prepareMt5File(text: string, mapping: DealMapping, options: Mt5Options, now: number): PreparedImport {
  const optionProblem = optionsError(options);
  if (optionProblem) return { error: optionProblem };
  const table = readTable(text, options.headerLine);
  if ("error" in table) return table;
  const problem = dealMappingError(mapping, table.headers.length);
  if (problem) return { error: problem };
  const rows = table.rows.map((r) => parseDeal(r.line, r.cells, table.headers.length, mapping, options, now));
  return { table, review: (existing) => reviewDeals(rows, existing, mapping.fee !== null) };
}

/** Owner choices for ambiguous positions: import as a separate trade, or keep the historical manual trade and record the match. */
export type Decisions = Record<string, "import" | "keep">;

export function missingDecisions(review: Mt5Review, decisions: Decisions): string[] {
  return review.positions.filter((p) => p.status === "ambiguous" && decisions[p.key] !== "import" && decisions[p.key] !== "keep").map((p) => p.key);
}

/** A JSON-safe copy of the review for the browser (bigint values become exact text). */
export function serializeReview(review: Mt5Review) {
  return JSON.parse(JSON.stringify(review, (_, v) => (typeof v === "bigint" ? decimalText(v) : v))) as SerializedReview;
}
type Json<T> = T extends bigint ? string : T extends (infer U)[] ? Json<U>[] : T extends object ? { [K in keyof T]: Json<T[K]> } : T;
export type SerializedReview = Json<Mt5Review>;
