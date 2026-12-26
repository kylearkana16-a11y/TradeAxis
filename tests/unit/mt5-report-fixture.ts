import { deflateRawSync } from "node:zlib";

/**
 * P2I-R synthetic MT5 Trade History Reports. The layout copies the structure of real reports saved by MT5 (sections, column names,
 * hidden cells, spanned cells, UTF-16 text, thousands written with spaces); every name, login, ticket and amount here is invented.
 * No broker export is stored in the repository.
 */

export interface FixturePosition {
  open: string;
  id: string;
  symbol: string;
  type: "buy" | "sell";
  volume: string;
  price: string;
  sl?: string;
  tp?: string;
  close: string;
  closePrice: string;
  commission: string;
  swap: string;
  profit: string;
}
export interface FixtureDeal {
  time: string;
  deal: string;
  symbol?: string;
  type: string;
  direction?: string;
  volume?: string;
  price?: string;
  order?: string;
  commission?: string;
  fee?: string;
  swap?: string;
  profit: string;
  balance?: string;
  comment?: string;
  /** Not in a report (MT5 deals carry no position column); used only to write the same deals as a CSV. */
  position?: string;
}
export interface FixtureReport {
  login: string;
  server: string;
  currency?: string;
  /** The Account line's middle words: "real, Hedge" by default. */
  kind?: string;
  title?: string;
  positions: FixturePosition[];
  deals: FixtureDeal[];
  /** Overrides the column names of a section (to test a report in another language). */
  dealHeaders?: string[];
  /** Raw HTML put inside the Comment cell of the first deal (to test that markup is only read as text). */
  injectHtml?: string;
}

export const POSITION_HEADERS = ["Time", "Position", "Symbol", "Type", "Volume", "Price", "S / L", "T / P", "Time", "Price", "Commission", "Swap", "Profit"];
export const DEAL_HEADERS = ["Time", "Deal", "Symbol", "Type", "Direction", "Volume", "Price", "Order", "Commission", "Fee", "Swap", "Profit", "Balance", "Comment"];

const positionCells = (p: FixturePosition) => [p.open, p.id, p.symbol, p.type, p.volume, p.price, p.sl ?? "", p.tp ?? "", p.close, p.closePrice, p.commission, p.swap, p.profit];
const dealCells = (d: FixtureDeal) => [
  d.time, d.deal, d.symbol ?? "", d.type, d.direction ?? "", d.volume ?? "", d.price ?? "", d.order ?? "", d.commission ?? "0.00", d.fee ?? "0.00",
  d.swap ?? "0.00", d.profit, d.balance ?? "", d.comment ?? "",
];
const accountLine = (r: FixtureReport) => `${r.login} (${r.currency ?? "USD"}, ${r.server}, ${r.kind ?? "real, Hedge"})`;
/** MT5 writes thousands with a space in HTML: 10 000.00. */
const spaced = (v: string) => v.replace(/^(-?\d+)(\d{3})(\.\d+)$/, "$1 $2$3");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const utf16 = (text: string) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);

export function reportHtml(r: FixtureReport): Buffer {
  const title = (t: string) => `<tr align="center">\n<th colspan="14" style="height: 25px"><div style="font: 10pt Tahoma"><b>${t}</b></div></th>\n</tr>`;
  const head = (names: string[], last = "") =>
    `<tr align="center" bgcolor="#E5F0FC">${names.map((n, i) => `<td nowrap${i === names.length - 1 ? last : ""}><b>${n}</b></td>`).join("")}</tr>`;
  const positions = r.positions.map((p) => {
    const c = positionCells(p).map(esc);
    return `<tr bgcolor="#FFFFFF" align="right"><td>${c[0]}</td><td>${c[1]}</td><td>${c[2]}</td><td>${c[3]}</td><td class="hidden" colspan="8"></td>${c
      .slice(4, 12)
      .map((v) => `<td class="">${v}</td>`)
      .join("")}<td colspan="2">${c[12]}</td></tr>`;
  });
  const dealHead = r.dealHeaders ?? DEAL_HEADERS;
  const deals = r.deals.map((d, i) => {
    const c = dealCells(d).map((v, k) => (k >= 8 && k <= 12 ? spaced(v) : v)).map(esc);
    if (i === 0 && r.injectHtml) c[13] = r.injectHtml;
    return `<tr bgcolor="#F7F7F7" align="right">${c.slice(0, 8).map((v) => `<td nowrap>${v}</td>`).join("")}<td nowrap class="hidden"></td>${c
      .slice(8)
      .map((v) => `<td nowrap>${v}</td>`)
      .join("")}</tr>`;
  });
  const html = `<!DOCTYPE html PUBLIC "-//W3C//DTD HTML 4.01 Transitional//EN" "http://www.w3.org/TR/html4/loose.dtd">
<html><head><title>${r.login}: Synthetic - Trade History Report</title><meta name="generator" content="client terminal">
<style type="text/css"><!--
td { font: 8pt Tahoma,Arial; } .hidden { display: none; }
//--></style></head>
<body><div align="center"><table cellspacing="1" cellpadding="3" border="0">
<tr align="center"><td colspan="14"><div style="font: 14pt Tahoma"><b>${r.title ?? "Trade History Report"}</b><br></div></td></tr>
<tr align="left"><th colspan="4" nowrap align="right">Name:</th><th colspan="10" nowrap align="left"><b>Synthetic Trader</b></th></tr>
<tr align="left"><th colspan="4" nowrap align="right">Account:</th><th colspan="10" nowrap align="left"><b>${esc(accountLine(r)).replace(/ /g, "&nbsp;")}</b></th></tr>
<tr align="left"><th colspan="4" nowrap align="right">Company:</th><th colspan="10" nowrap align="left"><b>Synthetic Markets Ltd</b></th></tr>
<tr align="left"><th colspan="4" nowrap align="right">Date:</th><th colspan="10" nowrap align="left"><b>2026.12.24 13:55</b></th></tr>
<tr>${'<td nowrap style="width: 60px;"></td>'.repeat(14)}</tr>
${title("Positions")}
${head(POSITION_HEADERS, ' colspan="2"')}
${positions.join("\n")}
<tr><td nowrap style="height: 10px"></td></tr>
${title("Orders")}
${head(["Open Time", "Order", "Symbol", "Type", "Volume", "Price", "S / L", "T / P", "Time", "State", "Comment"])}
<tr bgcolor="#FFFFFF" align="right"><td>2026.12.01 09:00:00</td><td>9001</td><td>XAUUSD</td><td>buy</td><td>0.5 / 0.5</td><td>market</td><td></td><td></td><td>2026.12.01 09:00:00</td><td colspan="2">filled</td><td colspan="3"></td></tr>
<tr><td nowrap style="height: 10px"></td></tr>
${title("Deals")}
<tr align="center" bgcolor="#E5F0FC">${dealHead.slice(0, 8).map((n) => `<td nowrap><b>${n}</b></td>`).join("")}<td nowrap class="hidden"><b>Cost</b></td>${dealHead
    .slice(8)
    .map((n) => `<td nowrap><b>${n}</b></td>`)
    .join("")}</tr>
${deals.join("\n")}
<tr align="right"><td nowrap colspan="8" style="height: 30px"></td><td nowrap>0.00</td><td nowrap>0.00</td><td nowrap>0.00</td><td nowrap>0.00</td><td nowrap>0.00</td><td nowrap></td></tr>
<tr align="right"><td colspan="13" style="height: 10px"></td></tr>
<tr align="right"><td colspan="3">Balance:</td><td colspan="2">10 000.00</td><td></td><td colspan="3">Free Margin:</td><td colspan="2">10 000.00</td></tr>
<tr align="center"><th colspan="13"><img src="ReportHistory-${r.login}.png" title="Balance graph" width=820 height=200 border=0 alt="Graph"></th></tr>
<tr><td colspan="13" align="center"><div style="font: 10pt Tahoma"><b>Results</b></div></td></tr>
<tr align="right"><td nowrap colspan="3">Total Net Profit:</td><td nowrap>0.00</td></tr>
</table></div></body></html>`;
  return utf16(html);
}

/* ---------- Open XML workbook (.xlsx) ---------- */

const CRC = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return (data: Buffer) => {
    let c = 0xffffffff;
    for (const b of data) c = table[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
})();

export interface ZipPart {
  name: string;
  data: Buffer;
  /** Overrides the size written in the archive (to test a part that unpacks to more than it declares). */
  declaredSize?: number;
  flags?: number;
}

export function zip(parts: ZipPart[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const part of parts) {
    const name = Buffer.from(part.name, "utf8");
    const packed = deflateRawSync(part.data);
    const size = part.declaredSize ?? part.data.length;
    const crc = CRC(part.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(part.flags ?? 0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(part.flags ?? 0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, packed);
    centrals.push(central, name);
    offset += 30 + name.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/** The report as rows of cells, the way MT5 lays it out on its one worksheet. */
function reportRows(r: FixtureReport): string[][] {
  return [
    [r.title ?? "Trade History Report"],
    ["Name:", "", "", "Synthetic Trader"],
    ["Account:", "", "", accountLine(r)],
    ["Company:", "", "", "Synthetic Markets Ltd"],
    ["Date:", "", "", "2026.12.24 13:51"],
    ["Positions"],
    POSITION_HEADERS,
    ...r.positions.map(positionCells),
    [],
    ["Orders"],
    ["Open Time", "Order", "Symbol", "Type", "Volume", "Price", "S / L", "T / P", "Time", "State", "Comment"],
    ["2026.12.01 09:00:00", "9001", "XAUUSD", "buy", "0.5 / 0.5", "market", "", "", "2026.12.01 09:00:00", "filled"],
    [],
    ["Deals"],
    r.dealHeaders ?? DEAL_HEADERS,
    ...r.deals.map(dealCells),
    ["", "", "", "", "", "", "", "", "0.00", "0.00", "0.00", "0.00", "0.00"],
    [],
    ["Balance:", "", "", "10000.00"],
    ["Results"],
    ["Total Net Profit:", "", "", "0.00"],
  ];
}

const xmlEsc = (s: string) => esc(s).replace(/"/g, "&quot;");
const letters = (i: number) => (i < 26 ? String.fromCharCode(65 + i) : String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26)));
const NUMERIC = /^-?\d+(\.\d+)?$/;

export function reportXlsx(r: FixtureReport, extra: ZipPart[] = [], sheetPrefix = ""): Buffer {
  const shared: string[] = [];
  const known = new Map<string, number>();
  const index = (s: string) => {
    if (!known.has(s)) known.set(s, shared.push(s) - 1);
    return known.get(s)!;
  };
  const rows = reportRows(r)
    .map((cells, i) => {
      const n = i + 1;
      // Like MT5: tickets, prices and amounts are numbers written exactly as text; times, symbols and volumes are strings.
      const body = cells
        .map((v, c) => (v === "" ? `<c r="${letters(c)}${n}" s="6"/>` : NUMERIC.test(v) && c !== 0 && !(i > 6 && c === 4) ? `<c r="${letters(c)}${n}" s="7"><v>${v}</v></c>` : `<c r="${letters(c)}${n}" s="6" t="s"><v>${index(v)}</v></c>`))
        .join("");
      return `<row r="${n}">${body}</row>`;
    })
    .join("");
  const xml = (body: string) => utf16(`<?xml version="1.0" encoding="UTF-16" standalone="yes"?>\r\n${body}`);
  const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  return zip([
    { name: "[Content_Types].xml", data: xml('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>') },
    { name: "xl/workbook.xml", data: xml(`<workbook ${ns}><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`) },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: xml('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    },
    { name: "xl/worksheets/sheet1.xml", data: xml(`${sheetPrefix}<worksheet ${ns}><sheetData>${rows}</sheetData></worksheet>`) },
    { name: "xl/sharedStrings.xml", data: xml(`<sst ${ns} count="${shared.length}">${shared.map((s) => `<si><t>${xmlEsc(s)}</t></si>`).join("")}</sst>`) },
    ...extra,
  ]);
}

/** XML Spreadsheet 2003, the older Office XML format. */
export function reportSpreadsheetMl(r: FixtureReport): Buffer {
  const rows = reportRows(r)
    .map((cells) => `<Row>${cells.map((v) => `<Cell><Data ss:Type="${NUMERIC.test(v) ? "Number" : "String"}">${xmlEsc(v)}</Data></Cell>`).join("")}</Row>`)
    .join("\n");
  return Buffer.from(
    `<?xml version="1.0"?>\n<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Report"><Table>\n${rows}\n</Table></Worksheet></Workbook>`,
    "utf8",
  );
}

/** The same deals as a P2I CSV with a Position column (the CSV path needs it). */
export function reportCsv(r: FixtureReport): string {
  const header = ["Time", "Deal", "Order", "Position", "Symbol", "Type", "Direction", "Volume", "Price", "S / L", "T / P", "Commission", "Fee", "Swap", "Profit", "Comment"];
  const lines = r.deals.map((d) => {
    const p = r.positions.find((x) => x.id === d.position);
    const opening = d.direction === "in";
    return [d.time, d.deal, d.order ?? "", d.position ?? "", d.symbol ?? "", d.type, d.direction ?? "", d.volume ?? "", d.price ?? "", opening ? (p?.sl ?? "") : "", opening ? (p?.tp ?? "") : "", d.commission ?? "0.00", d.fee ?? "0.00", d.swap ?? "0.00", d.profit, d.comment ?? ""].join(",");
  });
  return [header.join(","), ...lines].join("\r\n");
}

/**
 * The standard synthetic report (times are server times; tests read them as UTC):
 * - 9001 XAUUSD buy 0.50, one opening and one closing deal. Net 275.00 - 7.00 commission - 1.10 swap - 0.25 fee = 266.65.
 * - 9002 EURUSD sell 1.00 closed in two parts (0.40 then 0.60). Net 140.00 - 4.00 - 0.50 = 135.50. Exit 1.0486 (volume-weighted).
 * - 9003 and 9004 GBPUSD buy 0.10 each, closed in the same second by identical deals. Net -10.00 each.
 * - 9005 USDJPY buy 0.20, still open (not in the Positions table).
 * - one balance deposit.
 * Total net of the four closed positions: 266.65 + 135.50 - 10.00 - 10.00 = 382.15.
 */
export function standardReport(login = "7001234", server = "Synthetic-Live"): FixtureReport {
  return {
    login,
    server,
    positions: [
      { open: "2026.12.01 09:00:00", id: "9001", symbol: "XAUUSD", type: "buy", volume: "0.5", price: "2650.12", sl: "2640.00", tp: "2670.00", close: "2026.12.01 10:30:00", closePrice: "2655.62", commission: "-7.00", swap: "-1.10", profit: "275.00" },
      { open: "2026.12.02 08:00:00", id: "9002", symbol: "EURUSD", type: "sell", volume: "1", price: "1.05000", close: "2026.12.02 11:00:00", closePrice: "1.04860", commission: "-4.00", swap: "-0.50", profit: "140.00" },
      { open: "2026.12.03 07:00:00", id: "9003", symbol: "GBPUSD", type: "buy", volume: "0.1", price: "1.27000", close: "2026.12.03 07:05:00", closePrice: "1.26900", commission: "0.00", swap: "0.00", profit: "-10.00" },
      { open: "2026.12.03 07:00:01", id: "9004", symbol: "GBPUSD", type: "buy", volume: "0.1", price: "1.27000", close: "2026.12.03 07:05:00", closePrice: "1.26900", commission: "0.00", swap: "0.00", profit: "-10.00" },
    ],
    deals: [
      { time: "2026.11.30 12:00:00", deal: "1000", type: "balance", commission: "0.00", fee: "0.00", swap: "0.00", profit: "10000.00", balance: "10000.00", comment: "Deposit" },
      { time: "2026.12.01 09:00:00", deal: "1002", symbol: "XAUUSD", type: "buy", direction: "in", volume: "0.5", price: "2650.12", order: "9001", commission: "-3.50", profit: "0.00", position: "9001" },
      { time: "2026.12.01 10:30:00", deal: "1003", symbol: "XAUUSD", type: "sell", direction: "out", volume: "0.5", price: "2655.62", order: "5003", commission: "-3.50", fee: "-0.25", swap: "-1.10", profit: "275.00", position: "9001" },
      { time: "2026.12.02 08:00:00", deal: "1004", symbol: "EURUSD", type: "sell", direction: "in", volume: "1", price: "1.05000", order: "9002", commission: "-2.00", profit: "0.00", position: "9002" },
      { time: "2026.12.02 09:00:00", deal: "1005", symbol: "EURUSD", type: "buy", direction: "out", volume: "0.4", price: "1.04800", order: "5005", commission: "-0.80", profit: "80.00", position: "9002" },
      { time: "2026.12.02 11:00:00", deal: "1006", symbol: "EURUSD", type: "buy", direction: "out", volume: "0.6", price: "1.04900", order: "5006", commission: "-1.20", swap: "-0.50", profit: "60.00", position: "9002" },
      { time: "2026.12.03 07:00:00", deal: "1007", symbol: "GBPUSD", type: "buy", direction: "in", volume: "0.1", price: "1.27000", order: "9003", profit: "0.00", position: "9003" },
      { time: "2026.12.03 07:00:01", deal: "1008", symbol: "GBPUSD", type: "buy", direction: "in", volume: "0.1", price: "1.27000", order: "9004", profit: "0.00", position: "9004" },
      { time: "2026.12.03 07:05:00", deal: "1010", symbol: "GBPUSD", type: "sell", direction: "out", volume: "0.1", price: "1.26900", order: "5010", profit: "-10.00", position: "9003" },
      { time: "2026.12.03 07:05:00", deal: "1011", symbol: "GBPUSD", type: "sell", direction: "out", volume: "0.1", price: "1.26900", order: "5011", profit: "-10.00", position: "9004" },
      { time: "2026.12.04 10:00:00", deal: "1012", symbol: "USDJPY", type: "buy", direction: "in", volume: "0.2", price: "150.250", order: "9005", commission: "-1.00", profit: "0.00", position: "9005" },
    ],
  };
}
