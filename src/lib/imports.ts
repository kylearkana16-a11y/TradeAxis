import { DEMO_TODAY, isValidIsoDate } from "@/lib/dates";
import type { Account, Trade } from "@/lib/domain/types";
import { MEGABYTE } from "@/lib/files";
import { formatUsd } from "@/lib/format";

export const MAX_IMPORT_MB = 1;
export const MAX_IMPORT_ROWS = 2000;
/** P2K.2: what any CSV file may hold, far above the rows and columns an import accepts, so a file of separators cannot fill the memory. */
export const CSV_LIMITS = { records: 60_000, cells: 1_000_000 } as const;

export interface CsvFile {
  headers: string[];
  /** `line` is the position in the source file, counted from 1. */
  rows: { line: number; cells: string[] }[];
}

/** Decodes UTF-8, or the UTF-16 that MT5 writes. Throws on anything else. */
export function decodeCsv(buffer: ArrayBuffer): string {
  const [first, second] = new Uint8Array(buffer);
  const encoding = first === 0xff && second === 0xfe ? "utf-16le" : first === 0xfe && second === 0xff ? "utf-16be" : "utf-8";
  return new TextDecoder(encoding, { fatal: true }).decode(buffer);
}

function detectDelimiter(text: string): string {
  const header = text.split(/\r\n|\r|\n/, 1)[0].replace(/"[^"]*"/g, "");
  const count = (delimiter: string) => header.split(delimiter).length;
  return [",", ";", "\t"].reduce((best, next) => (count(next) > count(best) ? next : best));
}

/** Every non-empty record of a quoted CSV with comma, semicolon or tab separators, and the separator found in its first line. */
export function csvRecords(source: string): { error: string } | { delimiter: string; records: CsvFile["rows"] } {
  const text = source.replace(/^\uFEFF/, "");
  if (!text.trim()) return { error: "The file is empty." };
  if (text.includes("\0")) return { error: "The file is not readable text." };
  const delimiter = detectDelimiter(text);
  const records: CsvFile["rows"] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  /** Whether the cell holds only spaces so far. Asking the text itself at every quote would read it again each time. */
  let blank = true;
  let total = 0;
  let line = 1;
  let start = 1;
  const endCell = () => {
    cells.push(cell.trim());
    cell = "";
    blank = true;
    total++;
  };
  const endRecord = () => {
    endCell();
    if (cells.some(Boolean)) records.push({ line: start, cells });
    cells = [];
    start = line;
  };
  for (let i = 0; i < text.length; i++) {
    if (total > CSV_LIMITS.cells || records.length > CSV_LIMITS.records) return { error: "The file has too many rows or columns to read." };
    const char = text[i];
    const newline = char === "\n" || (char === "\r" && text[i + 1] !== "\n");
    if (newline) line++;
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] !== '"') {
          quoted = false;
          continue;
        }
        i++;
      }
      cell += char;
      if (blank && char.trim()) blank = false;
    } else if (char === '"' && blank) {
      quoted = true;
      cell = "";
    } else if (char === delimiter) {
      endCell();
    } else if (newline) endRecord();
    else if (char !== "\r") {
      cell += char;
      if (blank && char.trim()) blank = false;
    }
  }
  if (quoted) return { error: "A quoted value is never closed. Check the file and export it again." };
  endRecord();
  return { delimiter, records };
}

/** Parses quoted CSV with comma, semicolon or tab separators. The first row must hold the column names. */
export function parseCsv(source: string): { error: string } | CsvFile {
  const parsed = csvRecords(source);
  if ("error" in parsed) return parsed;
  const [header, ...rows] = parsed.records;
  if (!header || header.cells.length < 2) {
    return { error: "No columns found. Use a comma, semicolon or tab separated file with a header row." };
  }
  if (!rows.length) return { error: "The file has a header but no trades." };
  if (rows.length > MAX_IMPORT_ROWS) return { error: `The file has ${rows.length} rows. Import at most ${MAX_IMPORT_ROWS} at a time.` };
  return { headers: header.cells, rows };
}

export async function readCsvFile(file: File): Promise<{ error: string } | CsvFile> {
  if (!/\.csv$/i.test(file.name)) return { error: "Choose a .csv file." };
  if (file.size > MAX_IMPORT_MB * MEGABYTE) return { error: `Choose a CSV file up to ${MAX_IMPORT_MB} MB.` };
  try {
    return parseCsv(decodeCsv(await file.arrayBuffer()));
  } catch {
    return { error: "Could not read the file as text." };
  }
}

/** `names` are normalized headers that identify the column without doubt. */
export const IMPORT_FIELDS = [
  { key: "date", label: "Close date", required: true, names: ["date", "closedate", "closetime", "tradedate", "time"] },
  { key: "ticket", label: "Trade ID / ticket", required: true, names: ["executionid", "tradeid", "ticket", "deal", "position", "id"] },
  { key: "symbol", label: "Symbol", required: true, names: ["symbol", "instrument"] },
  { key: "direction", label: "Side (buy / sell)", required: true, names: ["direction", "side", "type"] },
  { key: "net", label: "Net P&L (after costs)", required: true, names: ["netpnlusd", "netpnl", "netpl", "netprofit", "realizednetpnl"] },
  { key: "fees", label: "Execution costs", required: false, names: ["fees", "executioncosts"] },
  { key: "account", label: "Account check", required: false, names: ["accountlogin", "login", "account"] },
  { key: "currency", label: "Currency check", required: false, names: ["currency"] },
] as const;

export type ImportField = (typeof IMPORT_FIELDS)[number]["key"];
/** Column index per field, or null when not mapped. */
export type ColumnMapping = Record<ImportField, number | null>;

/** Maps only unmistakable headers. A repeated header, such as MT5's two "Time" columns, is left to the owner. */
export function suggestMapping(headers: readonly string[]): ColumnMapping {
  const normalized = headers.map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const find = (names: readonly string[]) => {
    const name = names.find((n) => normalized.includes(n));
    if (!name) return null;
    const index = normalized.indexOf(name);
    return index === normalized.lastIndexOf(name) ? index : null;
  };
  return Object.fromEntries(IMPORT_FIELDS.map((f) => [f.key, find(f.names)])) as ColumnMapping;
}

export function mappingError(mapping: ColumnMapping): string | null {
  const missing = IMPORT_FIELDS.filter((f) => f.required && mapping[f.key] === null).map((f) => f.label);
  if (missing.length) return `Choose a column for: ${missing.join(", ")}.`;
  const used = Object.values(mapping).filter((i) => i !== null);
  return new Set(used).size < used.length ? "Each column can be used for one field only." : null;
}

/** A validated trade that has no workspace id yet. Imported trades are never assigned a strategy. */
export type TradeDraft = Omit<Trade, "id" | "strategyId" | "ticket"> & { ticket: string };

export type ImportStatus = "ready" | "duplicate" | "possible" | "invalid";
type SourceRow = Record<ImportField, string>;

export interface ReviewRow {
  line: number;
  status: ImportStatus;
  note: string;
  /** Text per field, exactly as written in the file. */
  source: SourceRow;
  draft: TradeDraft | null;
}

const DIRECTIONS: Record<string, Trade["direction"]> = { buy: "Buy", long: "Buy", sell: "Sell", short: "Sell" };

/** Accepts 2026-12-03 and MT5's 2026.12.03, with an optional time. Other orders are ambiguous. */
function parseDate(value: string): string | null {
  const match = /^(\d{4})([-.])(\d{2})\2(\d{2})(?:[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/.exec(value);
  const date = match ? `${match[1]}-${match[3]}-${match[4]}` : "";
  return isValidIsoDate(date) ? date : null;
}

/** Exact signed amount with at most two decimals. Anything else is rejected instead of rounded. */
function parseAmount(value: string): number | null {
  const text = value.replace(/^−/, "-");
  if (!/^[+-]?\d{1,12}(\.\d{1,2})?$/.test(text)) return null;
  return Number(text) || 0;
}

/** Returns the trade, or every reason the row cannot be imported. */
function parseRow(source: SourceRow, mapping: ColumnMapping, account: Account): TradeDraft | string[] {
  const errors: string[] = [];
  const date = parseDate(source.date);
  if (!date) errors.push("Date must be YYYY-MM-DD.");
  else if (date > DEMO_TODAY) errors.push(`Date is after the reporting date ${DEMO_TODAY}.`);
  // The ticket becomes part of a page address, and needs a digit so it cannot collide with built-in object keys.
  if (!/^(?=.*\d)[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(source.ticket)) errors.push("Trade ID is missing or not valid.");
  if (!/^[A-Za-z0-9#][A-Za-z0-9._#-]{0,19}$/.test(source.symbol)) errors.push("Symbol is missing or not valid.");
  const side = source.direction.toLowerCase();
  const direction = Object.hasOwn(DIRECTIONS, side) ? DIRECTIONS[side] : null;
  if (!direction) errors.push("Side must be buy or sell.");
  const net = parseAmount(source.net);
  if (net === null) errors.push("Net P&L must be a plain number with at most two decimals.");
  const fees = source.fees ? parseAmount(source.fees) : null;
  if (source.fees && (fees === null || fees < 0)) errors.push("Execution costs must be zero or more, with at most two decimals.");
  if (mapping.account !== null && ![account.id, account.login, account.label].includes(source.account.replace(/^#/, ""))) {
    errors.push("Row belongs to a different account.");
  }
  if (mapping.currency !== null && source.currency.toUpperCase() !== "USD") errors.push("Currency is not USD.");
  if (errors.length || !date || !direction || net === null) return errors;
  return { date, account: account.id, symbol: source.symbol, direction, net, fees, ticket: source.ticket };
}

const ticketKey = (account: string, ticket: string) => `${account}/${ticket.toUpperCase()}`;
const ticketOf = (t: Trade) => ticketKey(t.account, t.ticket ?? t.id);
const executionKey = (t: Pick<Trade, "account" | "date" | "symbol" | "direction" | "net">) =>
  [t.account, t.date, t.symbol.toUpperCase(), t.direction, t.net.toFixed(2)].join("/");

/**
 * Validates every row and compares it with the trades already recorded and the rows above it.
 * The same ticket is always a duplicate. The same execution under another ticket is only a possible one.
 */
export function reviewImport(file: CsvFile, mapping: ColumnMapping, account: Account, existing: readonly Trade[]): ReviewRow[] {
  const byTicket = new Map(existing.map((t) => [ticketOf(t), t]));
  const byExecution = new Map(existing.map((t) => [executionKey(t), t]));
  const seen = new Map<string, number>();

  const compare = (draft: TradeDraft, line: number): [ImportStatus, string] => {
    const key = ticketKey(account.id, draft.ticket);
    const recorded = byTicket.get(key);
    if (recorded && executionKey(recorded) === executionKey(draft)) return ["duplicate", "Already recorded."];
    if (recorded) {
      const values = `${recorded.date}, ${formatUsd(recorded.net, true)}`;
      return ["duplicate", `Ticket already recorded with different values (${values}). The recorded trade is kept.`];
    }
    const repeated = seen.get(key);
    if (repeated !== undefined) return ["duplicate", `Repeats the ticket on line ${repeated}.`];
    seen.set(key, line);
    const similar = byExecution.get(executionKey(draft));
    return similar ? ["possible", `Same date, symbol, side and P&L as ${similar.id}.`] : ["ready", ""];
  };

  return file.rows.map(({ line, cells }) => {
    const cellOf = (index: number | null) => (index === null ? "" : (cells[index] ?? ""));
    const source = Object.fromEntries(IMPORT_FIELDS.map(({ key }) => [key, cellOf(mapping[key])])) as SourceRow;
    const invalid = (note: string): ReviewRow => ({ line, status: "invalid", note, source, draft: null });
    if (cells.length !== file.headers.length) return invalid(`Expected ${file.headers.length} columns, found ${cells.length}.`);
    const draft = parseRow(source, mapping, account);
    if (Array.isArray(draft)) return invalid(draft.join(" "));
    const [status, note] = compare(draft, line);
    return { line, status, note, source, draft };
  });
}

/** Turns drafts into trades with unique ids, dropping any whose ticket is already recorded for that account. */
export function newTrades(drafts: readonly TradeDraft[], existing: readonly Trade[]): Trade[] {
  const tickets = new Set(existing.map(ticketOf));
  const ids = new Set(existing.map((t) => t.id));
  const added: Trade[] = [];
  for (const draft of drafts) {
    const key = ticketKey(draft.account, draft.ticket);
    if (tickets.has(key)) continue;
    let id = draft.ticket;
    for (let n = 2; ids.has(id); n++) id = `${draft.ticket}-${n}`;
    tickets.add(key);
    ids.add(id);
    added.push({ ...draft, id, strategyId: null });
  }
  return added;
}
