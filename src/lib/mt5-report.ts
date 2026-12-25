import { decodeCsv } from "@/lib/imports";
import { elements, firstElement, openTags, readHtmlRows, withoutTags } from "@/lib/markup";
import {
  type DealMapping,
  type DealRow,
  decimalText,
  type ExistingRecords,
  isSupportedZone,
  type LineItem,
  MAX_MT5_ROWS,
  type Mt5Options,
  type Mt5Review,
  type Mt5Table,
  type PreparedImport,
  parseDeal,
  parseDecimal,
  parseWallTime,
  quoted,
  reviewDeals,
  type TradeDealRow,
  zonedToUtc,
} from "@/lib/mt5-import";

/**
 * P2I-R: native MT5 "Trade History Report" files, read as MT5 saves them (History tab, right-click, Report): HTML, and Open XML, which
 * MT5 saves as an .xlsx workbook. Their structure was taken from real reports saved by MT5 (build of 2026-12): sections titled
 * "Positions", "Orders" and "Deals", each a title row, a row of English column names and data rows, with an "Account:" line naming the
 * login, currency, server and account mode. Every name is checked exactly; a report that differs is refused, never guessed.
 *
 * The deals table has no position column. An opening deal belongs to the position its order opened (MT5 gives a position the ticket of
 * its opening order). A closing deal is matched to a row of the Positions table: same symbol, opposite side, inside the position's
 * lifetime, and the position's volume, close time, profit, commission and swap must add up exactly. A match is used only when exactly
 * one assignment fits; otherwise nothing of those positions is imported.
 *
 * The files are only read as text: no script, style, image, link, formula or macro in them is ever run, loaded or evaluated.
 */

export type ReportFormat = "html" | "xlsx" | "xml";
export type ImportFormat = "csv" | ReportFormat;
export const REPORT_FORMATS: Record<ReportFormat, string> = { html: "mt5-report-html-v1", xlsx: "mt5-report-xlsx-v1", xml: "mt5-report-xml-v1" };
export const MAX_REPORT_MB = 10;
export const MAX_REPORT_BYTES = MAX_REPORT_MB * 1024 * 1024;
/**
 * P2K.2 limits of one file. A report with the most rows TradeAxis imports (MAX_MT5_ROWS positions and deals, and their orders) stays well
 * below each of them. Together with the single-pass reading (src/lib/markup.ts) they bound the time and memory any file can take.
 */
export const REPORT_LIMITS = {
  /** Unpacked size of one part of a workbook, and of all parts together (a compressed file can unpack to far more). */
  partBytes: 40 * 1024 * 1024,
  unpackedBytes: 48 * 1024 * 1024,
  rows: 60_000,
  columns: 256,
  /** Cells of the whole report, the empty ones before a filled one included. */
  cells: 1_000_000,
  /** Characters of one cell. MT5's longest are a comment or a broker's name. */
  cellText: 4_000,
  /** Pairs of a closing deal and a position it may belong to, and steps spent on telling them apart: per group of positions, and in all. */
  pairs: 2_500_000,
  matchSteps: 200_000,
  totalMatchSteps: 2_000_000,
} as const;
const MAX_ERROR = 600;

export const FILE_TYPES = ".csv,.html,.htm,.xlsx,.xml";

export function formatOfName(name: string): ImportFormat | null {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  return ext === "csv" ? "csv" : ext === "html" || ext === "htm" ? "html" : ext === "xlsx" ? "xlsx" : ext === "xml" ? "xml" : null;
}

class ReportError extends Error {}
function refuse(message: string): never {
  throw new ReportError(message);
}

/* ---------- text ---------- */

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** Decodes character references only. A document type or entity declaration is refused before this runs, so nothing expands. */
function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (whole, ref: string) => {
    if (ref[0] !== "#") return NAMED[ref.toLowerCase()] ?? whole;
    const code = ref[1] === "x" || ref[1] === "X" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
    return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : "";
  });
}
const oneLine = (text: string) => text.replace(/[\s\u00a0]+/g, " ").trim();
const cellText = (html: string) => oneLine(decodeEntities(withoutTags(html)));

/** UTF-16 (MT5 writes its reports and workbook parts as UTF-16 with a byte order mark) or UTF-8. */
function decodeText(bytes: Uint8Array): string {
  const copy = bytes.slice().buffer;
  if (bytes[0] === 0x3c && bytes[1] === 0x00) return new TextDecoder("utf-16le", { fatal: true }).decode(copy);
  return decodeCsv(copy).replace(/^\uFEFF/, "");
}

/* ---------- grid: the report as rows of cell texts ---------- */

export interface GridRow {
  /** Row of the report: the n-th table row of an HTML file, the row number of a worksheet. */
  line: number;
  cells: string[];
}

const trimEnd = (cells: string[]) => {
  let end = cells.length;
  while (end > 0 && cells[end - 1] === "") end--;
  return cells.slice(0, end);
};

/** Collects a report's rows within REPORT_LIMITS, and refuses a file that exceeds one of them. */
class Grid {
  readonly rows: GridRow[] = [];
  private cells: string[] = [];
  private total = 0;

  /** Places a cell; the columns skipped before it are empty. */
  place(index: number, value: string) {
    if (index >= REPORT_LIMITS.columns) refuse("The report has a row with too many columns.");
    if (value.length > REPORT_LIMITS.cellText) refuse("The report has a cell with too much text.");
    this.total += Math.max(1, index + 1 - this.cells.length);
    if (this.total > REPORT_LIMITS.cells) refuse("The report has too many cells.");
    while (this.cells.length < index) this.cells.push("");
    this.cells[index] = value;
  }
  get width() {
    return this.cells.length;
  }
  endRow(line = this.rows.length + 1) {
    if (this.rows.length >= REPORT_LIMITS.rows) refuse("The report has too many rows.");
    this.rows.push({ line, cells: trimEnd(this.cells) });
    this.cells = [];
  }
}

/** A cell that MT5 marks as not shown: a class named "hidden", or display:none. */
function isHidden(attrs: string): boolean {
  for (const found of attrs.matchAll(/\bclass\s*=\s*["']?([^"'>]*)/gi)) if (/\bhidden\b/i.test(found[1])) return true;
  return /display\s*:\s*none/i.test(attrs);
}

/** Table rows of an HTML report. Cells MT5 hides (class "hidden") are left out on every row, as a browser shows them. */
export function htmlGrid(text: string): GridRow[] {
  const grid = new Grid();
  readHtmlRows(text, {
    cell: (attrs, content) => {
      if (!isHidden(attrs)) grid.place(grid.width, cellText(content));
    },
    row: () => grid.endRow(),
  });
  return grid.rows;
}

const ATTRIBUTES = new Map<string, RegExp>();
function attr(attrs: string, name: string): string | undefined {
  let pattern = ATTRIBUTES.get(name);
  if (!pattern) ATTRIBUTES.set(name, (pattern = new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`)));
  return pattern.exec(attrs)?.[1];
}
const columnOf = (ref: string | undefined) => {
  const letters = ref ? /^([A-Z]{1,3})\d+$/.exec(ref)?.[1] : undefined;
  if (!letters) return null;
  return [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
};

function noDeclarations(xml: string) {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) refuse("The file declares a document type or entities. TradeAxis does not read such files.");
}

/** Rows of the first worksheet of an Open XML workbook. Cached cell values are read as written; a formula is never evaluated. */
export async function xlsxGrid(bytes: Uint8Array): Promise<GridRow[]> {
  const entries = zipEntries(bytes);
  if ([...entries.keys()].some((n) => /vbaProject\.bin$|\.bin$/i.test(n))) {
    refuse("The workbook contains macros or embedded programs. TradeAxis never opens them: save the report from MT5 again as .xlsx.");
  }
  let unpacked = 0;
  const part = async (name: string, optional = false) => {
    const entry = entries.get(name);
    if (entry && unpacked + entry.size > REPORT_LIMITS.unpackedBytes) refuse("The workbook unpacks to more data than TradeAxis reads.");
    if (!entry) return optional ? null : refuse("The workbook is missing a part. Save the report from MT5 again.");
    const data = await readEntry(bytes, entry);
    unpacked += data.length;
    const xml = decodeText(data);
    noDeclarations(xml);
    return xml;
  };
  const workbook = (await part("xl/workbook.xml"))!;
  const sheet = openTags(workbook, "sheet").next().value ?? "";
  const relId = /\b[A-Za-z]+:id\s*=\s*"([^"]+)"/.exec(sheet)?.[1];
  const rels = (await part("xl/_rels/workbook.xml.rels"))!;
  let target: string | undefined;
  for (const rel of openTags(rels, "Relationship")) if (attr(rel, "Id") === relId) target = attr(rel, "Target");
  if (!target || target.includes("..") || /^[a-z]+:/i.test(target)) refuse("The workbook has no readable first worksheet.");
  const sheetXml = (await part(target!.startsWith("/") ? target!.slice(1) : `xl/${target}`))!;

  const shared: string[] = [];
  const strings = await part("xl/sharedStrings.xml", true);
  /** The text runs of a string, without its phonetic hints. */
  const textOf = (body: string) => {
    let text = "";
    for (const run of elements(body, "t", "rPh")) if (run.name === "t") text += run.body;
    return decodeEntities(text);
  };
  for (const si of elements(strings ?? "", "si")) {
    if (shared.length >= REPORT_LIMITS.cells) refuse("The workbook has too many texts.");
    shared.push(textOf(si.body));
  }

  const grid = new Grid();
  let previous = 0;
  for (const row of elements(sheetXml, "row")) {
    const line = Number(attr(row.attrs, "r") ?? previous + 1);
    if (!Number.isInteger(line) || line <= previous) refuse("The worksheet rows are out of order.");
    previous = line;
    for (const c of elements(row.body, "c")) {
      const index = columnOf(attr(c.attrs, "r")) ?? grid.width;
      const type = attr(c.attrs, "t");
      const value = firstElement(c.body, "v")?.body ?? "";
      let text: string;
      if (type === "s") {
        const at = Number(value);
        text = value !== "" && Number.isInteger(at) && at >= 0 && at < shared.length ? shared[at] : refuse("The workbook refers to a missing text.");
      } else text = type === "inlineStr" ? textOf(c.body) : decodeEntities(value);
      grid.place(index, oneLine(text));
    }
    grid.endRow(line);
  }
  return grid.rows;
}

/** Rows of the first worksheet of an XML Spreadsheet 2003 file (the older Office XML format). */
export function spreadsheetMlGrid(xml: string): GridRow[] {
  noDeclarations(xml);
  if (!/urn:schemas-microsoft-com:office:spreadsheet/.test(xml)) {
    refuse("This XML file is not an Office spreadsheet. In MT5, Open XML saves an .xlsx file: upload that, or the HTML report.");
  }
  const sheet = firstElement(xml, "Worksheet", "ss:Worksheet")?.body ?? "";
  const grid = new Grid();
  let line = 0;
  for (const row of elements(sheet, "Row", "ss:Row")) {
    const index = Number(attr(row.attrs, "ss:Index") ?? line + 1);
    if (!Number.isInteger(index) || index <= line) refuse("The worksheet rows are out of order.");
    line = index;
    let column = 0;
    for (const c of elements(row.body, "Cell", "ss:Cell")) {
      const at = attr(c.attrs, "ss:Index");
      if (at !== undefined) column = Number(at) - 1;
      if (!Number.isInteger(column) || column < grid.width) refuse("The worksheet cells are out of order.");
      grid.place(column, cellText(firstElement(c.body, "Data", "ss:Data")?.body ?? ""));
      column += 1 + Number(attr(c.attrs, "ss:MergeAcross") ?? 0);
    }
    grid.endRow(line);
  }
  return grid.rows;
}

/* ---------- zip (the container of an .xlsx file) ---------- */

interface ZipEntry {
  method: number;
  flags: number;
  compressed: number;
  size: number;
  offset: number;
}

function zipEntries(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 22 || view.getUint32(0, true) !== 0x04034b50) refuse("This is not an .xlsx workbook.");
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65_535); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) refuse("The workbook is damaged or incomplete.");
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if (count > 1000) refuse("The workbook has too many parts.");
  const entries = new Map<string, ZipEntry>();
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || view.getUint32(at, true) !== 0x02014b50) refuse("The workbook is damaged.");
    const nameLength = view.getUint16(at + 28, true);
    const entry = {
      flags: view.getUint16(at + 8, true),
      method: view.getUint16(at + 10, true),
      compressed: view.getUint32(at + 20, true),
      size: view.getUint32(at + 24, true),
      offset: view.getUint32(at + 42, true),
    };
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    entries.set(name, entry);
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return entries;
}

async function readEntry(bytes: Uint8Array, entry: ZipEntry): Promise<Uint8Array> {
  if (entry.flags & 1) refuse("The workbook is encrypted. Save the report from MT5 again without a password.");
  if (entry.size > REPORT_LIMITS.partBytes || entry.compressed === 0xffffffff) refuse("The workbook unpacks to more data than TradeAxis reads.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (entry.offset + 30 > bytes.length || view.getUint32(entry.offset, true) !== 0x04034b50) refuse("The workbook is damaged.");
  const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
  if (start + entry.compressed > bytes.length) refuse("The workbook is damaged or incomplete.");
  const data = bytes.subarray(start, start + entry.compressed);
  if (entry.method === 0) {
    if (entry.compressed !== entry.size) refuse("The workbook is damaged.");
    return data;
  }
  if (entry.method !== 8) refuse("The workbook uses an unsupported compression.");
  const reader = new Blob([data.slice()]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const out = new Uint8Array(entry.size);
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      // Stops a part that unpacks to more than it declares.
      if (total + value.length > entry.size) {
        await reader.cancel();
        refuse("The workbook is damaged: a part is larger than it declares.");
      }
      out.set(value, total);
      total += value.length;
    }
  } catch (error) {
    if (error instanceof ReportError) throw error;
    refuse("The workbook is damaged and could not be unpacked.");
  }
  if (total !== entry.size) refuse("The workbook is damaged: a part is shorter than it declares.");
  return out;
}

/* ---------- the report ---------- */

export const POSITION_HEADERS = ["Time", "Position", "Symbol", "Type", "Volume", "Price", "S / L", "T / P", "Time", "Price", "Commission", "Swap", "Profit"];
export const DEAL_HEADERS = ["Time", "Deal", "Symbol", "Type", "Direction", "Volume", "Price", "Order", "Commission", "Fee", "Swap", "Profit", "Balance", "Comment"];
const LANGUAGE_HINT = "TradeAxis reads the English MT5 report: in MT5 choose View, Languages, English, then save the report again.";

export interface ReportAccount {
  login: string;
  currency: string;
  server: string;
  /** "demo", "real" or "contest" as MT5 writes it; null when the report does not say. */
  environment: string | null;
  mode: "Hedge";
  name: string;
  company: string;
  generated: string;
}

export interface Mt5Report {
  format: ReportFormat;
  account: ReportAccount;
  /** P2I-R2: the label cells after the Deals table ("Balance:" → "49 956.57"), as printed. Read by `reportSnapshot` only. */
  summary: Record<string, string>;
  positionRows: GridRow[];
  dealRows: GridRow[];
  positionHeaderLine: number;
  dealHeaderLine: number;
}

const filled = (row: GridRow) => row.cells.filter((c) => c !== "");
const isTitle = (row: GridRow, title: string) => {
  const f = filled(row);
  return f.length === 1 && f[0] === title;
};
const labelValue = (grid: GridRow[], label: string) => {
  const row = grid.find((r) => filled(r)[0] === label);
  return row ? (filled(row)[1] ?? "") : null;
};

function section(grid: GridRow[], title: string, headers: string[]) {
  const at = grid.findIndex((r) => isTitle(r, title));
  if (at < 0) refuse(`The report has no "${title}" table. Save the full Trade History Report from MT5 (History tab, right-click, Report).`);
  const header = grid[at + 1];
  const names = header ? header.cells.map((c) => c.replace(/\s+/g, " ").trim()) : [];
  if (names.length !== headers.length || names.some((n, i) => n !== headers[i])) {
    refuse(`The "${title}" table has the columns ${names.map((n) => `"${n}"`).join(", ") || "(none)"}, not the columns of an MT5 report. ${LANGUAGE_HINT}`);
  }
  const rows: GridRow[] = [];
  for (const row of grid.slice(at + 2)) {
    // The table ends at a section title, an empty row or the totals row, which starts with an empty cell.
    if (!row.cells[0] || filled(row).length <= 1) break;
    rows.push(row);
  }
  if (rows.length > MAX_MT5_ROWS) refuse(`The "${title}" table has ${rows.length} rows. Import at most ${MAX_MT5_ROWS.toLocaleString("en-US")} at a time: save a shorter period.`);
  return { rows, headerLine: header!.line };
}

/** Finds and checks the parts of an MT5 Trade History Report in a grid. */
export function readReport(grid: GridRow[], format: ReportFormat): Mt5Report {
  const top = grid.slice(0, 12).flatMap(filled);
  if (top.some((c) => /strategy tester report/i.test(c))) refuse("This is a Strategy Tester report. Import the account's Trade History Report.");
  if (!top.includes("Trade History Report")) refuse(`This is not an MT5 Trade History Report. ${LANGUAGE_HINT}`);
  const accountText = labelValue(grid, "Account:") ?? "";
  const match = /^(\d{1,20}) ?\(([^)]*)\)$/.exec(accountText);
  if (!match) refuse("The report does not name the account (its Account line is missing or not readable).");
  const parts = match![2].split(",").map((p) => p.trim());
  const [currency, server] = parts;
  const mode = parts[parts.length - 1];
  if (!/^[A-Z]{3}$/.test(currency ?? "") || !server) refuse("The report's Account line does not name the currency and server.");
  if (mode === "Netting") refuse("This report is from a netting account. TradeAxis reads MT5 reports of hedging accounts only; nothing was imported.");
  if (mode !== "Hedge") refuse("The report does not say whether the account is hedging or netting, so it cannot be read safely.");
  const environment = parts.length >= 4 ? parts[2].toLowerCase() : null;
  const positions = section(grid, "Positions", POSITION_HEADERS);
  const deals = section(grid, "Deals", DEAL_HEADERS);
  // The account state MT5 prints under the deals: label cells, each followed by its value. The first occurrence of a label wins.
  const summary: Record<string, string> = {};
  const after = deals.rows.at(-1)?.line ?? deals.headerLine;
  for (const row of grid.filter((r) => r.line > after)) {
    const cells = filled(row);
    cells.forEach((cell, i) => {
      if (/^[A-Za-z][A-Za-z /]*:$/.test(cell) && cells[i + 1] !== undefined && !(cell in summary)) summary[cell] = cells[i + 1];
    });
  }
  return {
    summary,
    format,
    account: {
      login: match![1], currency, server, environment, mode: "Hedge",
      name: labelValue(grid, "Name:") ?? "", company: labelValue(grid, "Company:") ?? "", generated: labelValue(grid, "Date:") ?? "",
    },
    positionRows: positions.rows,
    dealRows: deals.rows,
    positionHeaderLine: positions.headerLine,
    dealHeaderLine: deals.headerLine,
  };
}

/** Checks the file's type from its content, then reads the report. Errors are plain sentences for the owner. */
export async function parseReport(bytes: Uint8Array, format: ReportFormat): Promise<{ error: string } | { report: Mt5Report }> {
  try {
    if (bytes.length === 0) return { error: "The file is empty." };
    if (bytes.length > MAX_REPORT_BYTES) return { error: `Choose a report file up to ${MAX_REPORT_MB} MB.` };
    const zipped = bytes[0] === 0x50 && bytes[1] === 0x4b;
    if (format === "xlsx") {
      if (!zipped) return { error: "This file is not an .xlsx workbook. Save the report from MT5 as Open XML." };
      return { report: readReport(await xlsxGrid(bytes), format) };
    }
    if (zipped) return { error: `This file is a packed workbook, not ${format === "html" ? "HTML" : "XML"}. Rename it to .xlsx if MT5 saved it as Open XML.` };
    let text: string;
    try {
      text = decodeText(bytes);
    } catch {
      return { error: "Could not read the file as text." };
    }
    if (format === "html") {
      if (!/<table\b/i.test(text)) return { error: "This file is not an HTML report: it holds no table." };
      return { report: readReport(htmlGrid(text), format) };
    }
    return { report: readReport(spreadsheetMlGrid(text), format) };
  } catch (error) {
    // A message can quote the file (its column names): never more than a sentence of it.
    if (error instanceof ReportError) return { error: error.message.length > MAX_ERROR ? `${error.message.slice(0, MAX_ERROR)}…` : error.message };
    throw error;
  }
}

/* ---------- positions and deals ---------- */

interface ReportPosition {
  line: number;
  id: string;
  symbol: string;
  side: "buy" | "sell";
  openedAt: number;
  closedAt: number;
  volume: bigint;
  openPrice: string;
  closePrice: string;
  stopLoss: bigint | null;
  takeProfit: bigint | null;
  commission: bigint;
  swap: bigint;
  profit: bigint;
}

/** Column positions of a deal row, with the position and the position's S / L and T / P appended after the report's 14 columns. */
const REPORT_MAPPING: DealMapping = {
  time: 0, deal: 1, symbol: 2, type: 3, entry: 4, volume: 5, price: 6, order: 7, commission: 8, fee: 9, swap: 10, profit: 11, comment: 13,
  position: 14, stopLoss: 15, takeProfit: 16,
};

function parsePosition(row: GridRow, timeZone: string, now: number): ReportPosition | string {
  if (row.cells.length > POSITION_HEADERS.length) return `Expected ${POSITION_HEADERS.length} columns, found ${row.cells.length}.`;
  const c = (i: number) => (row.cells[i] ?? "").trim();
  const errors: string[] = [];
  const time = (i: number, label: string) => {
    const wall = parseWallTime(c(i), "ymd");
    const at = wall ? zonedToUtc(wall, timeZone) : null;
    if (typeof at !== "number" || at > now) errors.push(`${label} ${quoted(c(i))} is not a valid past time in ${timeZone}.`);
    return typeof at === "number" ? at : 0;
  };
  const amount = (i: number, label: string, optional = false) => {
    if (optional && (c(i) === "" || /^0+(\.0+)?$/.test(c(i)))) return null;
    const value = parseDecimal(c(i), ".");
    if (typeof value === "string") errors.push(`${label} ${value}.`);
    return typeof value === "string" ? 0n : value;
  };
  const id = c(1);
  if (!/^\d{1,20}$/.test(id) || /^0+$/.test(id)) errors.push("Position must be digits only.");
  const side = c(3).toLowerCase();
  if (side !== "buy" && side !== "sell") errors.push(`Type ${quoted(c(3))} must be buy or sell.`);
  const openedAt = time(0, "Open time");
  const closedAt = time(8, "Close time");
  const volume = amount(4, "Volume")!;
  amount(5, "Open price");
  amount(9, "Close price");
  const position = {
    line: row.line, id, symbol: c(2), side: side as "buy" | "sell", openedAt, closedAt, volume, openPrice: c(5), closePrice: c(9),
    stopLoss: amount(6, "S / L", true), takeProfit: amount(7, "T / P", true),
    commission: amount(10, "Commission")!, swap: amount(11, "Swap")!, profit: amount(12, "Profit")!,
  };
  if (volume <= 0n) errors.push("Volume must be above zero.");
  if (!errors.length && closedAt < openedAt) errors.push("It closes before it opens.");
  return errors.length ? errors.join(" ") : position;
}

function pushTo<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}
const sumOf = (values: bigint[]) => values.reduce((a, b) => a + b, 0n);

/** |a - b| within one unit of the last decimal MT5 printed (it rounds an average price to the symbol's digits). */
function closeEnough(exact: bigint, printed: string): boolean {
  const value = parseDecimal(printed, ".");
  if (typeof value === "string") return false;
  const decimals = printed.split(".")[1]?.length ?? 0;
  const unit = 10n ** BigInt(Math.max(0, 8 - decimals));
  const diff = exact > value ? exact - value : value - exact;
  return diff <= unit;
}
const weighted = (deals: TradeDealRow[]) => {
  const volume = sumOf(deals.map((d) => d.volume));
  return (sumOf(deals.map((d) => d.volume * d.price)) * 2n + volume) / (volume * 2n);
};

const groupKey = (d: TradeDealRow) =>
  [d.symbol.toUpperCase(), d.side, d.executedAt, d.volume, d.price, d.profit, d.commission, d.swap, d.fee ?? 0n, d.entry].join("|");

interface Group {
  key: string;
  deals: TradeDealRow[];
  candidates: number[];
}
/** Deals taken by a position, newest first: a list that shares its tail, so trying another assignment copies nothing. */
interface Taken {
  group: Group;
  count: number;
  before: Taken | null;
}
interface Progress {
  volume: bigint;
  profit: bigint;
  commission: bigint;
  swap: bigint;
  last: number;
  take: Taken | null;
}

const TOO_MANY = "Too many overlapping positions to match their closing deals reliably. Save a shorter period.";

/**
 * Assigns closing deals to closed positions. Identical closing deals (same symbol, side, time, volume, price and amounts) form one group,
 * so two assignments that differ only by swapping identical deals count as one. Returns, per component, either the single assignment
 * (deal counts per position) or the reason it has none or several. The search counts its steps (REPORT_LIMITS) and gives up, importing
 * nothing of the positions concerned, instead of running on.
 */
function matchClosings(positions: ReportPosition[], inDeals: Map<string, TradeDealRow[]>, outDeals: TradeDealRow[]) {
  const groups = new Map<string, Group>();
  for (const d of outDeals) {
    const key = groupKey(d);
    const group = groups.get(key) ?? { key, deals: [], candidates: [] };
    group.deals.push(d);
    groups.set(key, group);
  }
  const list = [...groups.values()].sort((a, b) => a.deals[0].executedAt - b.deals[0].executedAt);
  const bySymbol = new Map<string, number[]>();
  positions.forEach((p, i) => pushTo(bySymbol, `${p.symbol.toUpperCase()}|${p.side}`, i));
  let pairs = 0;
  for (const g of list) {
    const d = g.deals[0];
    for (const i of bySymbol.get(`${d.symbol.toUpperCase()}|${d.side === "buy" ? "sell" : "buy"}`) ?? []) {
      if (positions[i].openedAt <= d.executedAt && d.executedAt <= positions[i].closedAt) g.candidates.push(i);
    }
    pairs += g.candidates.length;
    if (pairs > REPORT_LIMITS.pairs) refuse(TOO_MANY);
  }

  // Components: groups and positions linked by a possible assignment are solved together.
  const parent = positions.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  for (const g of list) for (let c = 1; c < g.candidates.length; c++) parent[find(g.candidates[c])] = find(g.candidates[0]);
  const components = new Map<number, { positions: number[]; groups: Group[] }>();
  positions.forEach((_, i) => {
    const root = find(i);
    const comp = components.get(root) ?? { positions: [], groups: [] };
    comp.positions.push(i);
    components.set(root, comp);
  });
  for (const g of list) if (g.candidates.length) components.get(find(g.candidates[0]))!.groups.push(g);

  const assignment = new Map<number, { group: Group; count: number }[]>();
  const refused = new Map<number, string>();
  let spent = 0;
  for (const comp of components.values()) {
    const need = comp.positions.map((i) => {
      const p = positions[i];
      const ins = inDeals.get(p.id) ?? [];
      // Amounts are compared only when the opening deals are in the file; otherwise the position is incomplete anyway.
      const complete = ins.length > 0 && sumOf(ins.map((d) => d.volume)) === p.volume;
      return {
        index: i, volume: p.volume, closedAt: p.closedAt, complete,
        profit: p.profit - sumOf(ins.map((d) => d.profit)),
        commission: p.commission - sumOf(ins.map((d) => d.commission)),
        swap: p.swap - sumOf(ins.map((d) => d.swap)),
      };
    });
    const slot = new Map(need.map((n, k) => [n.index, k]));
    const state: Progress[] = need.map(() => ({ volume: 0n, profit: 0n, commission: 0n, swap: 0n, last: -Infinity, take: null }));
    const solutions: (Taken | null)[][] = [];
    let steps = 0;
    let compared = 0;
    let overBudget = spent >= REPORT_LIMITS.totalMatchSteps;

    const done = () =>
      need.every((n, k) => {
        compared++;
        const s = state[k];
        if (s.volume !== n.volume || s.last !== n.closedAt) return false;
        return !n.complete || (s.profit === n.profit && s.commission === n.commission && s.swap === n.swap);
      });

    /** One choice being tried: how many deals of group `g` its candidate `c` takes. Kept in a list, so a long report cannot exhaust the call stack. */
    interface Choice {
      g: number;
      c: number;
      left: number;
      take: number;
      lowest: number;
      k: number;
      saved: Progress | null;
    }
    const open: Choice[] = [];
    const place = (g: number, c: number, left: number): void => {
      for (;;) {
        steps++;
        if (steps > REPORT_LIMITS.matchSteps || compared > REPORT_LIMITS.totalMatchSteps || spent + steps > REPORT_LIMITS.totalMatchSteps) {
          overBudget = true;
          return;
        }
        const group = comp.groups[g];
        if (!group) {
          if (done()) solutions.push(state.map((s) => s.take));
          return;
        }
        if (c < group.candidates.length) {
          const k = slot.get(group.candidates[c])!;
          const last = c === group.candidates.length - 1;
          const most = Math.min(left, Number((need[k].volume - state[k].volume) / group.deals[0].volume));
          // The last candidate takes whatever is left of the group.
          open.push({ g, c, left, take: last ? left : most, lowest: last ? left : 0, k, saved: null });
          return;
        }
        if (left > 0) return;
        g++;
        c = 0;
        left = comp.groups[g]?.deals.length ?? 0;
      }
    };
    if (!overBudget) place(0, 0, comp.groups[0]?.deals.length ?? 0);
    while (open.length && !overBudget && solutions.length <= 1) {
      const choice = open[open.length - 1];
      if (choice.saved) {
        state[choice.k] = choice.saved;
        choice.saved = null;
      }
      if (choice.take < choice.lowest) {
        open.pop();
        continue;
      }
      const take = choice.take--;
      const group = comp.groups[choice.g];
      const d = group.deals[0];
      const s = state[choice.k];
      const n = BigInt(take);
      if (s.volume + n * d.volume > need[choice.k].volume) continue;
      choice.saved = s;
      if (take) {
        state[choice.k] = {
          volume: s.volume + n * d.volume, profit: s.profit + n * d.profit, commission: s.commission + n * d.commission, swap: s.swap + n * d.swap,
          last: Math.max(s.last, d.executedAt), take: { group, count: take, before: s.take },
        };
      }
      place(choice.g, choice.c + 1, choice.left - take);
    }
    spent += steps + compared;

    if (solutions.length === 1) {
      solutions[0].forEach((taken, k) => {
        const parts: { group: Group; count: number }[] = [];
        for (let t = taken; t; t = t.before) parts.push({ group: t.group, count: t.count });
        assignment.set(need[k].index, parts.reverse());
      });
    } else {
      const reason = overBudget
        ? TOO_MANY
        : solutions.length === 0
          ? "The report's closing deals do not add up to this position's row in the Positions table."
          : "The report's closing deals fit this position in more than one way, so its deals cannot be told apart.";
      for (const i of comp.positions) refused.set(i, reason);
    }
  }
  const unmatched = new Set(list.filter((g) => !g.candidates.length).flatMap((g) => g.deals));
  return { assignment, refused, unmatched };
}

/** The whole check of a report: positions, deals, their links, and the comparison with the destination account's records. */
export function checkReport(report: Mt5Report, timeZone: string, existing: ExistingRecords, now: number): { error: string } | { table: Mt5Table; review: Mt5Review } {
  const checked = prepareReport(report, timeZone, now);
  return "error" in checked ? checked : { table: checked.table, review: checked.review(existing) };
}

/** Everything about a report that needs no saved record: its rows read and its deals matched. `review` then compares them with the account's. */
export function prepareReport(report: Mt5Report, timeZone: string, now: number): PreparedImport {
  try {
    return readDeals(report, timeZone, now);
  } catch (error) {
    if (error instanceof ReportError) return { error: error.message };
    throw error;
  }
}

function readDeals(report: Mt5Report, timeZone: string, now: number): PreparedImport {
  if (!isSupportedZone(timeZone)) return { error: "Choose the time zone of the broker server." };
  const options: Mt5Options = { headerLine: report.dealHeaderLine, timeZone, dateOrder: "ymd", decimal: "." };
  const lines: LineItem[] = [];
  const positions: ReportPosition[] = [];
  const seen = new Set<string>();
  for (const row of report.positionRows) {
    const parsed = parsePosition(row, timeZone, now);
    if (typeof parsed === "string") lines.push({ line: row.line, outcome: "invalid", message: `Positions table: ${parsed}`, position: null });
    else if (seen.has(parsed.id)) lines.push({ line: row.line, outcome: "invalid", message: `Positions table lists position ${parsed.id} twice.`, position: null });
    else {
      seen.add(parsed.id);
      positions.push(parsed);
    }
  }

  const rows: DealRow[] = report.dealRows.map((r) => {
    if (r.cells.length > DEAL_HEADERS.length) return { line: r.line, kind: "invalid", errors: [`Expected ${DEAL_HEADERS.length} columns, found ${r.cells.length}.`] };
    const cells = [...r.cells];
    while (cells.length < DEAL_HEADERS.length) cells.push("");
    // A placeholder position; the real one is set below once the deal's position is known.
    return parseDeal(r.line, [...cells, "1", "", ""], DEAL_HEADERS.length + 3, REPORT_MAPPING, options, now);
  });
  const trades = rows.filter((r): r is TradeDealRow => r.kind === "trade");
  const ins = trades.filter((d) => d.entry === "in");
  const outs = trades.filter((d) => d.entry === "out" || d.entry === "outby");
  const byId = new Map(positions.map((p) => [p.id, p]));
  const inDeals = new Map<string, TradeDealRow[]>();
  for (const d of ins) {
    if (d.order) pushTo(inDeals, d.order, d);
  }
  const { assignment, refused, unmatched } = matchClosings(positions, inDeals, outs);

  const positionOf = new Map<TradeDealRow, string>();
  const unlinked = new Set<TradeDealRow>();
  const refusedIds = new Map<string, string>();
  const shares = new Map<string, { position: string; count: number }[]>();
  positions.forEach((p, i) => {
    if (refused.has(i)) refusedIds.set(p.id, refused.get(i)!);
    for (const { group, count } of assignment.get(i) ?? []) pushTo(shares, group.key, { position: p.id, count });
  });
  for (const [, parts] of shares) parts.sort((a, b) => (BigInt(a.position) < BigInt(b.position) ? -1 : 1));
  const groupsByKey = new Map<string, TradeDealRow[]>();
  for (const d of outs) pushTo(groupsByKey, groupKey(d), d);
  for (const [key, parts] of shares) {
    const deals = [...groupsByKey.get(key)!].sort((a, b) => (BigInt(a.deal) < BigInt(b.deal) ? -1 : 1));
    let at = 0;
    for (const part of parts) {
      for (const d of deals.slice(at, at + part.count)) {
        positionOf.set(d, part.position);
        if (parts.length > 1) unlinked.add(d);
      }
      at += part.count;
    }
  }

  const out: DealRow[] = [];
  for (const row of rows) {
    if (row.kind !== "trade") {
      out.push(row);
      continue;
    }
    if (row.entry === "inout") {
      out.push({ line: row.line, kind: "invalid", errors: ["Position reversal (in/out deal) is not supported."] });
      continue;
    }
    if (row.entry === "in") {
      if (!row.order) {
        out.push({ line: row.line, kind: "invalid", errors: ["Opening deal without an order ticket: its position is not known."] });
        continue;
      }
      const p = byId.get(row.order);
      out.push({ ...row, position: row.order, stopLoss: p?.stopLoss ?? null, takeProfit: p?.takeProfit ?? null });
      continue;
    }
    const position = positionOf.get(row);
    if (position) out.push({ ...row, position, ...(unlinked.has(row) ? { unlinked: true } : {}) });
    else if (unmatched.has(row)) {
      lines.push({
        line: row.line, outcome: "open",
        message: "Closes part of a position that is not closed in this report (still open). It is imported from a report that includes the close.",
        position: null,
      });
    } else lines.push({ line: row.line, outcome: "invalid", message: "This closing deal cannot be matched to one position.", position: null });
  }

  // The deals of a matched position must agree with its row in the Positions table.
  const closings = new Map<string, TradeDealRow[]>();
  for (const d of outs) if (positionOf.has(d)) pushTo(closings, positionOf.get(d)!, d);
  for (const p of positions) {
    if (refusedIds.has(p.id)) continue;
    const opening = inDeals.get(p.id) ?? [];
    const closing = closings.get(p.id) ?? [];
    if (!opening.length || !closing.length) continue;
    const problems: string[] = [];
    if (opening.some((d) => d.symbol.toUpperCase() !== p.symbol.toUpperCase() || d.side !== p.side)) problems.push("its opening deal names another symbol or side");
    else if (Math.min(...opening.map((d) => d.executedAt)) !== p.openedAt) problems.push("its opening time differs");
    else if (!closeEnough(weighted(opening), p.openPrice)) problems.push(`its opening price differs (${decimalText(weighted(opening))})`);
    else if (!closeEnough(weighted(closing), p.closePrice)) problems.push(`its closing price differs (${decimalText(weighted(closing))})`);
    if (problems.length) refusedIds.set(p.id, `The deals do not agree with the Positions table: ${problems.join(", ")}.`);
  }

  const table: Mt5Table = {
    delimiter: "",
    headers: DEAL_HEADERS,
    headerLine: report.dealHeaderLine,
    rows: [...report.positionRows, ...report.dealRows].map((r) => ({ line: r.line, cells: r.cells })),
    stoppedAt: null,
  };
  return { table, review: (existing) => reviewDeals(out, existing, true, { refused: refusedIds, lines }) };
}

/* ---------- P2I-R2: automatic account detection ---------- */

/** The MT5 account a file names: login, broker server and deposit currency. Never taken from the file name. */
export type FileAccount = Pick<ReportAccount, "login" | "server" | "currency" | "environment">;

export const CSV_WITHOUT_ACCOUNT =
  "This CSV file does not name its MT5 account (login, server and currency), so TradeAxis cannot tell which account it belongs to. Save the report from MT5 as HTML or Open XML (.xlsx), which name the account. Nothing was imported.";

const ACCOUNT_LINE = /^(\d{1,20}) ?\(([^)]*)\)$/;

/**
 * The account a CSV file names, when it carries the "Account:" line of an MT5 report above its table (for example a report saved as
 * CSV by a spreadsheet). MT5 itself writes no CSV history, so most CSV files name no account and cannot be imported automatically.
 */
export function csvAccount(text: string, headerLine: number): FileAccount | null {
  const lines = text.split(/\r?\n/, 40).slice(0, Math.max(0, headerLine - 1));
  for (const line of lines) {
    const cells = line.split(/[,;\t]/).map((c) => c.trim().replace(/^"|"$/g, "").trim());
    const at = cells.findIndex((c) => c === "Account:");
    if (at < 0) continue;
    // The value is split by the delimiter when it was not quoted: join the rest of the line back.
    const joined = cells.slice(at + 1).filter(Boolean).join(", ");
    if (joined.length > 500) return null; // no login, currency and server take that much
    const value = joined.replace(/\(\s*/, "(").replace(/\s+,/g, ",");
    const match = ACCOUNT_LINE.exec(value);
    if (!match) return null;
    const parts = match[2].split(",").map((p) => p.trim());
    if (!/^[A-Z]{3}$/.test(parts[0] ?? "") || !parts[1]) return null;
    return { login: match[1], currency: parts[0], server: parts[1], environment: parts.length >= 4 ? parts[2].toLowerCase() : null };
  }
  return null;
}

export interface DetectableAccount {
  id: string;
  label: string;
  login: string;
  server: string;
  currency?: string | null;
  archived: boolean;
}

export type Detection<T extends DetectableAccount> =
  | { kind: "found"; account: T }
  | { kind: "none" | "ambiguous" | "blocked"; message: string };

const serverKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * The one registered account a file belongs to, found by its verified login and broker server, then checked against its currency.
 * Only the given accounts (the signed-in workspace's) are searched. No match, two matches, an archived account or another currency
 * block the import with what is missing; nothing is ever guessed.
 */
export function detectAccount<T extends DetectableAccount>(file: FileAccount, accounts: readonly T[]): Detection<T> {
  const id = `MT5 login ${file.login} on ${file.server} (${file.currency})`;
  const sameLogin = accounts.filter((a) => a.login.trim() === file.login);
  const matches = sameLogin.filter((a) => serverKey(a.server) === serverKey(file.server));
  if (matches.length > 1) {
    const names = matches.map((a) => a.label).join(", ");
    return { kind: "ambiguous", message: `${matches.length} accounts in your workspace use ${id}: ${names}. Keep one: archive or correct the others in Accounts. Nothing was imported.` };
  }
  if (!matches.length) {
    const other = sameLogin[0];
    return other
      ? { kind: "blocked", message: `${other.label} has login ${file.login}, but on server ${other.server}, not ${file.server}. Correct the account's server in Accounts. Nothing was imported.` }
      : { kind: "none", message: `No account in your workspace matches ${id}. Create it in Accounts with this login, server and currency, then import again.` };
  }
  const [account] = matches;
  if (account.archived) return { kind: "blocked", message: `${account.label} is archived. Restore it in Accounts before importing into it.` };
  const mismatch = accountMismatch(file, account);
  return mismatch ? { kind: "blocked", message: mismatch } : { kind: "found", account };
}

/* ---------- P2I-R2: the broker's account state in a report ---------- */

/** Balance and equity as MT5 printed them at the report's time, in the account currency (2 decimals). */
export interface ReportSnapshot {
  observedAt: number;
  balance: string;
  equity: string;
  margin: string | null;
  freeMargin: string | null;
  marginLevel: string | null;
  floating: string;
}

const centsOf = (raw: string | undefined) => {
  if (raw === undefined) return null;
  const value = parseDecimal(raw.replace(/%$/, ""), ".");
  if (typeof value === "string" || value % 1_000_000n !== 0n) return null;
  return value / 1_000_000n;
};
const centsString = (cents: bigint) => `${cents < 0n ? "-" : ""}${(cents < 0n ? -cents : cents) / 100n}.${String((cents < 0n ? -cents : cents) % 100n).padStart(2, "0")}`;

/**
 * The account state printed at the end of a report ("Date:" in the broker server's time zone): real broker data, saved as an import
 * snapshot. Kept only when it is complete and consistent: balance, equity and floating P/L readable, and equity = balance + floating P/L
 * (no credit), so the floating P&L shown later is the one MT5 reported. Anything else: null, and balance and equity stay unavailable.
 */
export function reportSnapshot(report: Pick<Mt5Report, "account" | "summary">, timeZone: string, now: number): ReportSnapshot | null {
  const s = report.summary ?? {};
  const wall = parseWallTime(report.account.generated, "ymd");
  const observedAt = wall && isSupportedZone(timeZone) ? zonedToUtc(wall, timeZone) : null;
  const [balance, equity, floating] = [centsOf(s["Balance:"]), centsOf(s["Equity:"]), centsOf(s["Floating P/L:"])];
  const credit = s["Credit Facility:"] === undefined ? 0n : centsOf(s["Credit Facility:"]);
  if (typeof observedAt !== "number" || observedAt > now || balance === null || equity === null || floating === null || credit !== 0n) return null;
  if (balance + floating !== equity) return null;
  const optional = (label: string) => {
    const cents = centsOf(s[label]);
    return cents === null ? null : centsString(cents);
  };
  return {
    observedAt,
    balance: centsString(balance),
    equity: centsString(equity),
    margin: optional("Margin:"),
    freeMargin: optional("Free Margin:"),
    marginLevel: optional("Margin Level:"),
    floating: centsString(floating),
  };
}

/** Refuses a report saved from another MT5 account than the destination. Servers are compared without spaces, case or punctuation. */
export function accountMismatch(report: Pick<ReportAccount, "login" | "server" | "currency">, account: { login: string; server: string; currency?: string | null }): string | null {
  const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (report.login !== account.login.trim()) {
    return `This report is for MT5 login ${report.login}, but the destination account has login ${account.login}. Nothing was imported.`;
  }
  if (key(report.server) !== key(account.server)) {
    return `This report is from server ${report.server}, but the destination account is on ${account.server}. Correct the account's server or choose another account.`;
  }
  if (report.currency !== (account.currency ?? "USD")) {
    return `This report's amounts are in ${report.currency}, but the destination account is in ${account.currency ?? "USD"}. Nothing was imported.`;
  }
  return null;
}

/** Base64 of bytes, in pieces so a large report does not overflow the call stack. */
export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
