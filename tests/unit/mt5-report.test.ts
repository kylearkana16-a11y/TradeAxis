import { describe, expect, test } from "vitest";
import { checkMt5File, type ExistingRecords, suggestDealMapping } from "@/lib/mt5-import";
import { accountMismatch, checkReport, csvAccount, detectAccount, formatOfName, parseReport, type ReportFormat, reportSnapshot, toBase64 } from "@/lib/mt5-report";
import { type FixtureReport, reportCsv, reportHtml, reportSpreadsheetMl, reportXlsx, standardReport, zip } from "./mt5-report-fixture";

/* P2I-R: native MT5 reports. Every file is synthetic (tests/unit/mt5-report-fixture.ts); the layout follows real MT5 reports. */

const NOW = Date.UTC(2026, 11, 24);
const none = (): ExistingRecords => ({ trades: [], dealTickets: new Set(), keptManual: new Map() });
const bytes = (b: Buffer) => new Uint8Array(b);
const FILES: Record<ReportFormat, (r: FixtureReport) => Buffer> = { html: reportHtml, xlsx: (r) => reportXlsx(r), xml: reportSpreadsheetMl };

async function review(format: ReportFormat, report: FixtureReport = standardReport(), existing = none()) {
  const parsed = await parseReport(bytes(FILES[format](report)), format);
  if ("error" in parsed) throw new Error(parsed.error);
  const checked = checkReport(parsed.report, "UTC", existing, NOW);
  if ("error" in checked) throw new Error(checked.error);
  return { ...checked, report: parsed.report };
}
async function refusal(format: ReportFormat, file: Buffer) {
  const parsed = await parseReport(bytes(file), format);
  return "error" in parsed ? parsed.error : "";
}

describe("P2I-R reading native MT5 reports", () => {
  test("file types come from the extension", () => {
    expect(["a.csv", "b.HTML", "c.htm", "d.xlsx", "e.xml", "f.xls", "g.pdf", "h"].map(formatOfName)).toEqual(["csv", "html", "html", "xlsx", "xml", null, null, null]);
  });

  test("HTML, XLSX and XML of the same report give the same review, exact to the cent", async () => {
    const [html, xlsx, xml] = await Promise.all((["html", "xlsx", "xml"] as const).map((f) => review(f)));
    expect(html.report.account).toMatchObject({ login: "7001234", currency: "USD", server: "Synthetic-Live", environment: "real", mode: "Hedge" });
    for (const other of [xlsx, xml]) {
      expect(other.review.positions.map((p) => [p.key, p.status, p.trade])).toEqual(html.review.positions.map((p) => [p.key, p.status, p.trade]));
      expect(other.review.counts).toEqual(html.review.counts);
    }
    expect(html.review.counts).toMatchObject({ rows: 11, new: 4, open: 1, balance: 1, invalidRows: 0, invalidPositions: 0 });
    const byKey = Object.fromEntries(html.review.positions.map((p) => [p.key, p]));
    expect(byKey["POSITION:9001"].trade).toMatchObject({
      ticket: "9001", symbol: "XAUUSD", direction: "Buy", lots: "0.5", entryPrice: "2650.12", exitPrice: "2655.62", stopLoss: "2640", takeProfit: "2670",
      commission: "7.00", swap: "1.10", fees: "0.25", recordedNet: "266.65", grossProfit: "275.00",
      openedAt: "2026-12-01T09:00:00.000Z", closedAt: "2026-12-01T10:30:00.000Z",
    });
    // Partial close: one trade, both closing deals kept, weighted exit price, last close time.
    expect(byKey["POSITION:9002"].deals.map((d) => d.deal)).toEqual(["1004", "1005", "1006"]);
    expect(byKey["POSITION:9002"].trade).toMatchObject({ direction: "Sell", lots: "1", exitPrice: "1.0486", commission: "4.00", swap: "0.50", recordedNet: "135.50", closedAt: "2026-12-02T11:00:00.000Z" });
    // Identical closing deals: values exact, the ticket link is not stored.
    for (const key of ["POSITION:9003", "POSITION:9004"]) {
      expect(byKey[key].trade?.recordedNet).toBe("-10.00");
      expect(byKey[key].deals.filter((d) => d.unlinked)).toHaveLength(1);
      expect(byKey[key].deals.filter((d) => !d.unlinked && d.entry === "in")).toHaveLength(1);
      expect(byKey[key].note).toMatch(/not stored/);
    }
    expect(byKey["POSITION:9005"].status).toBe("open");
    const net = html.review.positions.filter((p) => p.status === "new").reduce((t, p) => t + Math.round(Number(p.trade!.recordedNet) * 100), 0);
    expect(net).toBe(38215);
  });

  test("the report and the same deals as CSV give the same trades; tickets are never re-keyed", async () => {
    const report = standardReport();
    const html = await review("html", report);
    const text = reportCsv(report);
    const csv = checkMt5File(text, suggestDealMapping(text.split("\r\n")[0].split(",")), { headerLine: 1, timeZone: "UTC", dateOrder: "ymd", decimal: "." }, none(), NOW);
    if ("error" in csv) throw new Error(csv.error);
    const trades = (r: typeof html.review) => r.positions.filter((p) => p.status === "new").map((p) => p.trade);
    expect(trades(csv.review)).toEqual(trades(html.review));
  });

  test("cross-format duplicates: a position recorded from any format is a duplicate in every other", async () => {
    const first = await review("xlsx");
    const recorded: ExistingRecords = {
      trades: first.review.positions.filter((p) => p.trade && p.status === "new").map((p) => ({
        id: p.key, externalKey: p.key, manual: false, voided: false, symbol: p.symbol, direction: p.trade!.direction, day: p.trade!.tradingDay, net: p.trade!.recordedNet,
      })),
      dealTickets: new Set(first.review.positions.flatMap((p) => p.deals.filter((d) => !d.unlinked).map((d) => d.deal))),
      keptManual: new Map(),
    };
    for (const format of ["html", "xml"] as const) {
      const again = await review(format, standardReport(), recorded);
      expect(again.review.counts).toMatchObject({ new: 0, duplicate: 4, open: 1 });
    }
  });

  test("markup in a cell is read as text only: scripts never run and links are never loaded", async () => {
    const report = { ...standardReport(), injectHtml: '<script>globalThis.__p2ir = 1</script><img src="https://example.invalid/x.png" onerror="globalThis.__p2ir = 2">&lt;b&gt;' };
    const { review: r } = await review("html", report);
    expect((globalThis as Record<string, unknown>).__p2ir).toBeUndefined();
    expect(r.counts.balance).toBe(1);
    const script = reportHtml({ ...standardReport(), title: 'Trade History Report<script>throw new Error("ran")</script>' });
    expect(await refusal("html", script)).toBe("");
  });

  test("refusals name the reason: wrong content, language, account mode, tester report, size", async () => {
    const r = standardReport();
    expect(await refusal("xlsx", reportHtml(r))).toMatch(/not an \.xlsx workbook/);
    expect(await refusal("html", reportXlsx(r))).toMatch(/packed workbook/);
    expect(await refusal("xml", Buffer.from("<?xml version=\"1.0\"?><root/>"))).toMatch(/not an Office spreadsheet/);
    expect(await refusal("html", Buffer.from("<html><body>hello</body></html>"))).toMatch(/holds no table/);
    expect(await refusal("html", reportHtml({ ...r, dealHeaders: ["Zeit", ...DEALS_DE] }))).toMatch(/English MT5 report/);
    expect(await refusal("html", reportHtml({ ...r, kind: "real, Netting" }))).toMatch(/netting account/);
    expect(await refusal("html", reportHtml({ ...r, kind: "real" }))).toMatch(/hedging or netting/);
    expect(await refusal("html", reportHtml({ ...r, title: "Strategy Tester Report" }))).toMatch(/Strategy Tester report/);
    expect(await refusal("html", Buffer.alloc(11 * 1024 * 1024, 0x20))).toMatch(/up to 10 MB/);
    expect(await refusal("html", Buffer.alloc(0))).toBe("The file is empty.");
  });

  test("workbooks: macros, encryption, entity declarations and parts that unpack past their size are refused", async () => {
    const r = standardReport();
    expect(await refusal("xlsx", reportXlsx(r, [{ name: "xl/vbaProject.bin", data: Buffer.from("macro") }]))).toMatch(/macros/);
    expect(await refusal("xlsx", reportXlsx(r, [], '<!DOCTYPE x [<!ENTITY a "aaaa">]>'))).toMatch(/declares a document type/);
    expect(await refusal("xml", Buffer.from('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/passwd">]><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet">&a;</Workbook>'))).toMatch(/declares a document type/);
    expect(await refusal("xlsx", zip([{ name: "xl/workbook.xml", data: Buffer.alloc(5_000_000, 0x20), declaredSize: 100 }]))).toMatch(/larger than it declares/);
    expect(await refusal("xlsx", zip([{ name: "xl/workbook.xml", data: Buffer.from("x"), declaredSize: 200 * 1024 * 1024 }]))).toMatch(/more data than TradeAxis reads/);
    expect(await refusal("xlsx", zip([{ name: "xl/workbook.xml", data: Buffer.from("<workbook/>"), flags: 1 }]))).toMatch(/encrypted/);
    expect(await refusal("xlsx", Buffer.from(`PK\u0003\u0004${" ".repeat(64)}`))).toMatch(/damaged/);
  });

  test("closing deals that fit several positions in different ways, or none, import nothing of those positions", async () => {
    const t = (s: string) => `2026.12.05 10:${s}:00`;
    const base: FixtureReport = {
      login: "7001234", server: "Synthetic-Live",
      positions: ["9101", "9102"].map((id) => ({ open: t("00"), id, symbol: "EURUSD", type: "buy", volume: "0.2", price: "1.10000", close: t("10"), closePrice: "1.10060", commission: "0.00", swap: "0.00", profit: "12.00" })),
      deals: [
        { time: t("00"), deal: "2001", symbol: "EURUSD", type: "buy", direction: "in", volume: "0.2", price: "1.10000", order: "9101", profit: "0.00" },
        { time: t("00"), deal: "2002", symbol: "EURUSD", type: "buy", direction: "in", volume: "0.2", price: "1.10000", order: "9102", profit: "0.00" },
        { time: t("05"), deal: "2003", symbol: "EURUSD", type: "sell", direction: "out", volume: "0.1", price: "1.10050", order: "6003", profit: "5.00" },
        { time: t("05"), deal: "2004", symbol: "EURUSD", type: "sell", direction: "out", volume: "0.1", price: "1.10070", order: "6004", profit: "7.00" },
        { time: t("10"), deal: "2005", symbol: "EURUSD", type: "sell", direction: "out", volume: "0.1", price: "1.10070", order: "6005", profit: "7.00" },
        { time: t("10"), deal: "2006", symbol: "EURUSD", type: "sell", direction: "out", volume: "0.1", price: "1.10050", order: "6006", profit: "5.00" },
      ],
    };
    const several = await review("html", base);
    expect(several.review.positions.map((p) => [p.key, p.status])).toEqual([["POSITION:9101", "invalid"], ["POSITION:9102", "invalid"]]);
    expect(several.review.positions[0].note).toMatch(/more than one way/);

    const none_ = await review("html", { ...base, positions: base.positions.map((p) => ({ ...p, profit: "13.00" })) });
    expect(none_.review.positions.every((p) => p.status === "invalid" && /do not add up/.test(p.note))).toBe(true);
  });

  test("deals that disagree with the Positions table are refused; a closing deal of a still-open position is reported as open", async () => {
    const r = standardReport();
    const wrongPrice = await review("html", { ...r, positions: r.positions.map((p) => (p.id === "9001" ? { ...p, closePrice: "2699.00" } : p)) });
    expect(wrongPrice.review.positions.find((p) => p.key === "POSITION:9001")).toMatchObject({ status: "invalid" });
    expect(wrongPrice.review.positions.find((p) => p.key === "POSITION:9001")!.note).toMatch(/closing price differs/);

    const partial = await review("html", {
      ...r,
      deals: [...r.deals, { time: "2026.12.04 11:00:00", deal: "1013", symbol: "USDJPY", type: "sell", direction: "out", volume: "0.1", price: "150.500", order: "5013", profit: "16.61" }],
    });
    expect(partial.review.lines.find((l) => l.line === partial.review.lines.at(-1)!.line)).toMatchObject({ outcome: "open", position: null });
  });

  test("a report is imported only into its own MT5 account", () => {
    const account = { login: "7001234", currency: "USD", server: "Synthetic-Live", environment: "real", mode: "Hedge" as const, name: "", company: "", generated: "" };
    expect(accountMismatch(account, { login: "7001234", server: "synthetic live", currency: "USD" })).toBeNull();
    expect(accountMismatch(account, { login: "7009999", server: "Synthetic-Live", currency: "USD" })).toMatch(/login 7001234/);
    expect(accountMismatch(account, { login: "7001234", server: "Other-Server", currency: "USD" })).toMatch(/server Synthetic-Live/);
    expect(accountMismatch(account, { login: "7001234", server: "Synthetic-Live", currency: "EUR" })).toMatch(/in USD/);
  });

  test("base64 transport keeps every byte of a large file", () => {
    const data = new Uint8Array(200_000).map((_, i) => (i * 31) % 256);
    expect(Buffer.from(toBase64(data), "base64").equals(Buffer.from(data))).toBe(true);
  });
});

const DEALS_DE = ["Ticket", "Symbol", "Typ", "Richtung", "Volumen", "Preis", "Order", "Kommission", "Gebühr", "Swap", "Gewinn", "Kontostand", "Kommentar"];

describe("P2I-R2 automatic account detection", () => {
  const file = { login: "7001234", server: "Synthetic-Live", currency: "USD", environment: "demo" };
  const acc = (id: string, over: Partial<{ login: string; server: string; currency: string; archived: boolean }> = {}) => ({
    id, label: `Account ${id}`, login: "7001234", server: "Synthetic-Live", currency: "USD", archived: false, ...over,
  });

  test("finds the one account with the file's login and server; spacing and case of the server do not matter", () => {
    expect(detectAccount(file, [acc("a", { login: "7009999" }), acc("b", { server: "synthetic live" })])).toMatchObject({ kind: "found", account: { id: "b" } });
  });

  test("missing, ambiguous, archived, other server and other currency are refused with what is missing", () => {
    expect(detectAccount(file, [])).toMatchObject({ kind: "none", message: expect.stringMatching(/Create it in Accounts/) });
    expect(detectAccount(file, [acc("a"), acc("b")])).toMatchObject({ kind: "ambiguous", message: expect.stringMatching(/^2 accounts/) });
    expect(detectAccount(file, [acc("a", { archived: true })])).toMatchObject({ kind: "blocked", message: expect.stringMatching(/archived/) });
    expect(detectAccount(file, [acc("a", { server: "Other" })])).toMatchObject({ kind: "blocked", message: expect.stringMatching(/server Other, not Synthetic-Live/) });
    expect(detectAccount(file, [acc("a", { currency: "EUR" })])).toMatchObject({ kind: "blocked", message: expect.stringMatching(/in USD/) });
  });

  test("a CSV names its account only through an MT5 Account line above the table", () => {
    const table = "Time,Deal,Symbol\r\n2026.12.01 09:00:00,1,XAUUSD";
    expect(csvAccount(`Account:,"7001234 (USD, Synthetic-Live, demo, Hedge)"\r\n${table}`, 2)).toEqual(file);
    expect(csvAccount(`Account:,7001234 (USD, Synthetic-Live, real, Hedge)\r\n${table}`, 2)).toMatchObject({ login: "7001234", environment: "real" });
    expect(csvAccount(table, 1)).toBeNull();
    expect(csvAccount(`Account:,somebody\r\n${table}`, 2)).toBeNull();
  });

  test("the report's account state becomes a snapshot only when complete and consistent", () => {
    const account = { ...file, mode: "Hedge" as const, name: "", company: "", generated: "2026.12.20 13:55" };
    const summary = { "Balance:": "10 000.00", "Equity:": "9 850.00", "Floating P/L:": "-150.00", "Margin:": "200.00", "Free Margin:": "9 800.00", "Margin Level:": "4 925.00%", "Credit Facility:": "0.00" };
    const now = Date.parse("2026-12-24T00:00:00Z");
    expect(reportSnapshot({ account, summary }, "UTC", now)).toEqual({
      observedAt: Date.parse("2026-12-20T13:55:00Z"), balance: "10000.00", equity: "9850.00", margin: "200.00", freeMargin: "9800.00", marginLevel: "4925.00", floating: "-150.00",
    });
    expect(reportSnapshot({ account, summary: { ...summary, "Equity:": "9 900.00" } }, "UTC", now)).toBeNull();
    expect(reportSnapshot({ account, summary: { ...summary, "Credit Facility:": "50.00" } }, "UTC", now)).toBeNull();
    expect(reportSnapshot({ account, summary: { "Balance:": "10 000.00" } }, "UTC", now)).toBeNull();
    expect(reportSnapshot({ account: { ...account, generated: "2026.12.25 10:00" }, summary }, "UTC", now)).toBeNull();
  });
});
