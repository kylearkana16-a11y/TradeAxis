import { describe, expect, test } from "vitest";
import {
  checkMt5File,
  dealMappingError,
  decimalText,
  type ExistingRecords,
  MAX_MT5_ROWS,
  missingDecisions,
  NY_CLOSE_ZONE,
  type Mt5Options,
  parseDecimal,
  parseWallTime,
  readTable,
  suggestDealMapping,
  suggestHeaderLine,
  zonedToUtc,
} from "@/lib/mt5-import";

/*
 * P2I unit tests. Every file here is synthetic, built by `csv` below with an invented layout; it is not a broker export. The column
 * order is deliberately different from any report so that the mapping, not a fixed position, decides each field.
 */

const HEADER = ["Time", "Deal", "Order", "Position", "Symbol", "Type", "Direction", "Volume", "Price", "S / L", "T / P", "Commission", "Fee", "Swap", "Profit", "Comment"];
type Deal = Partial<Record<(typeof HEADER)[number], string>>;
const deal = (d: Deal) => HEADER.map((h) => d[h] ?? "");
const csv = (rows: Deal[], { sep = ",", header = HEADER, before = [] as string[], after = [] as string[] } = {}) =>
  [...before, header.join(sep), ...rows.map((r) => deal(r).join(sep)), ...after].join("\r\n");
const none: ExistingRecords = { trades: [], dealTickets: new Set(), keptManual: new Map() };
const options = (over: Partial<Mt5Options> = {}): Mt5Options => ({ headerLine: 1, timeZone: "UTC", dateOrder: "ymd", decimal: ".", ...over });
const NOW = Date.parse("2026-12-24T00:00:00Z");
const mappingOf = (header = HEADER) => suggestDealMapping(header);

function run(text: string, existing = none, opts = options()) {
  const result = checkMt5File(text, mappingOf(), opts, existing, NOW);
  if ("error" in result) throw new Error(result.error);
  return result.review;
}

const open = (o: Deal = {}): Deal => ({
  Time: "2026.12.01 09:00:00", Deal: "1001", Order: "5001", Position: "9001", Symbol: "XAUUSD", Type: "buy", Direction: "in", Volume: "0.50",
  Price: "2650.12", "S / L": "2640.00", "T / P": "2670.00", Commission: "-3.50", Fee: "0.00", Swap: "0.00", Profit: "0.00", ...o,
});
const close = (o: Deal = {}): Deal => ({
  Time: "2026.12.01 10:30:00", Deal: "1002", Order: "5002", Position: "9001", Symbol: "XAUUSD", Type: "sell", Direction: "out", Volume: "0.50",
  Price: "2655.62", Commission: "-3.50", Fee: "-0.25", Swap: "-1.10", Profit: "275.00", ...o,
});

describe("P2I numbers", () => {
  test("exact decimals, no floating point", () => {
    expect(parseDecimal("2650.12345678", ".")).toBe(265_012_345_678n);
    expect(decimalText(parseDecimal("0.1", ".") as bigint)).toBe("0.1");
    expect(parseDecimal("-1 234,50", ",")).toBe(-123_450_000_000n);
    expect(parseDecimal("1,234.50", ".")).toBe(123_450_000_000n);
    expect(parseDecimal("\u22125.00", ".")).toBe(-500_000_000n);
  });
  test("ambiguous, malformed and over-precise numbers are refused, never guessed", () => {
    expect(parseDecimal("1,234", ".")).toMatch(/ambiguous/);
    expect(parseDecimal("1.234", ",")).toMatch(/ambiguous/);
    expect(parseDecimal("12abc", ".")).toMatch(/not a number/);
    expect(parseDecimal("0.123456789", ".")).toMatch(/more than 8 decimals/);
    expect(parseDecimal("1e5", ".")).toMatch(/not a number/);
    expect(parseDecimal("", ".")).toMatch(/empty/);
  });
});

describe("P2I broker time", () => {
  test("date orders are explicit", () => {
    expect(parseWallTime("2026.12.03 14:30", "ymd")).toMatchObject({ y: 2026, m: 12, d: 3, h: 14, mi: 30, s: 0 });
    expect(parseWallTime("03.12.2026 14:30:05", "dmy")).toMatchObject({ m: 12, d: 3, s: 5 });
    expect(parseWallTime("12/03/2026 14:30", "mdy")).toMatchObject({ m: 12, d: 3 });
    expect(parseWallTime("03.12.2026 14:30", "ymd")).toBeNull();
    expect(parseWallTime("2026.02.30 10:00", "ymd")).toBeNull();
    expect(parseWallTime("2026.12.03 24:00", "ymd")).toBeNull();
  });
  test("server time to UTC, including the New York close convention and daylight saving", () => {
    const wall = (t: string) => parseWallTime(t, "ymd")!;
    expect(new Date(zonedToUtc(wall("2026.12.01 12:00"), "Europe/Athens") as number).toISOString()).toBe("2026-12-01T10:00:00.000Z");
    // New York + 7: UTC+2 in January, UTC+3 in July.
    expect(new Date(zonedToUtc(wall("2026.01.15 12:00"), NY_CLOSE_ZONE) as number).toISOString()).toBe("2026-01-15T10:00:00.000Z");
    expect(new Date(zonedToUtc(wall("2026.07.15 12:00"), NY_CLOSE_ZONE) as number).toISOString()).toBe("2026-07-15T09:00:00.000Z");
    // Europe/Athens skips 03:00-04:00 on 2026-03-29 and repeats 03:00-04:00 on 2026-10-25.
    expect(zonedToUtc(wall("2026.03.29 03:30"), "Europe/Athens")).toBe("gap");
    expect(zonedToUtc(wall("2026.10.25 03:30"), "Europe/Athens")).toBe("repeat");
  });
});

describe("P2I table and mapping", () => {
  test("finds the deal table after a preamble and stops at the next section", () => {
    const text = csv([open(), close()], { before: ["Trade History Report", "Account,12345", ""], after: ["Open Positions", "x,y,z"] });
    // Line 3 is blank: the column names are on line 4, the deals on 5-6, the next section title on 7.
    expect(suggestHeaderLine(text)).toBe(4);
    const table = readTable(text, 4);
    if ("error" in table) throw new Error(table.error);
    expect(table.rows).toHaveLength(2);
    expect(table.stoppedAt).toBe(7);
  });
  test("a repeated column name is left to the owner", () => {
    const header = ["Time", "Position", "Symbol", "Type", "Volume", "Price", "S / L", "T / P", "Time", "Price", "Commission", "Swap", "Profit"];
    const mapping = suggestDealMapping(header);
    expect(mapping.time).toBeNull();
    expect(mapping.price).toBeNull();
    expect(dealMappingError(mapping, header.length)).toMatch(/Time/);
  });
  test("one column cannot serve two fields", () => {
    const mapping = { ...mappingOf(), swap: 0 };
    expect(dealMappingError(mapping, HEADER.length)).toMatch(/one field only/);
  });
  test("row limit", () => {
    const rows = Array.from({ length: MAX_MT5_ROWS + 1 }, (_, i) => open({ Deal: String(10_000 + i), Position: String(20_000 + i) }));
    expect(readTable(csv(rows), 1)).toEqual({ error: expect.stringMatching(/at most 5,000/) });
  });
});

describe("P2I positions (A, F, G)", () => {
  test("A/G: one closed position becomes one trade; net = profit + commission + swap + fee, costs counted once", () => {
    const review = run(csv([open(), close()]));
    expect(review.counts).toMatchObject({ rows: 2, new: 1, invalidRows: 0 });
    const t = review.positions[0].trade!;
    // 275.00 - 3.50 - 3.50 - 0.25 - 1.10 = 266.65
    expect(t).toMatchObject({
      externalKey: "POSITION:9001", ticket: "9001", direction: "Buy", recordedNet: "266.65", grossProfit: "275.00", commission: "7.00",
      fees: "0.25", swap: "1.10", lots: "0.5", entryPrice: "2650.12", exitPrice: "2655.62", stopLoss: "2640", takeProfit: "2670",
      openedAt: "2026-12-01T09:00:00.000Z", closedAt: "2026-12-01T10:30:00.000Z", tradingDay: "2026-12-01",
    });
  });
  test("a positive swap is interest received, a cost below zero", () => {
    const t = run(csv([open(), close({ Swap: "0.40" })])).positions[0].trade!;
    expect(t.swap).toBe("-0.40");
    expect(t.recordedNet).toBe("268.15");
  });
  test("F: scale-in, partial closes and several executions stay distinct deals of one position", () => {
    const rows = [
      open({ Deal: "1", Volume: "0.30", Price: "100.00" }),
      open({ Deal: "2", Time: "2026.12.01 09:05:00", Volume: "0.20", Price: "101.00" }),
      close({ Deal: "3", Time: "2026.12.01 09:30:00", Volume: "0.25", Price: "103.00", Profit: "60.00" }),
      close({ Deal: "4", Time: "2026.12.01 10:00:00", Volume: "0.25", Price: "104.00", Profit: "80.00" }),
    ];
    const [p] = run(csv(rows)).positions;
    expect(p.status).toBe("new");
    expect(p.deals.map((d) => d.deal)).toEqual(["1", "2", "3", "4"]);
    // (0.30*100 + 0.20*101) / 0.50 = 100.4; (0.25*103 + 0.25*104) / 0.50 = 103.5
    expect(p.trade).toMatchObject({ entryPrice: "100.4", exitPrice: "103.5", lots: "0.5", openedAt: "2026-12-01T09:00:00.000Z", closedAt: "2026-12-01T10:00:00.000Z" });
    // 60 + 80 profit - 4 x 3.50 commission - 2 x 0.25 fee - 2 x 1.10 swap (opening deals carry no fee or swap) = 123.30
    expect(p.trade!.recordedNet).toBe("123.30");
  });
  test("a partly closed position is not imported until it closes; a close without its opening is incomplete", () => {
    expect(run(csv([open(), close({ Volume: "0.20" })])).positions[0]).toMatchObject({ status: "open" });
    expect(run(csv([close()])).positions[0]).toMatchObject({ status: "incomplete" });
    expect(run(csv([open({ Volume: "0.10" }), close()])).positions[0]).toMatchObject({ status: "incomplete" });
  });
  test("reversals, mixed symbols and same-side closes are refused", () => {
    expect(run(csv([open(), close({ Direction: "in/out" })])).positions[0].status).toBe("invalid");
    expect(run(csv([open(), close({ Symbol: "EURUSD" })])).positions[0].status).toBe("invalid");
    expect(run(csv([open(), close({ Type: "buy" })])).positions[0].status).toBe("invalid");
  });
  test("separate positions with the same symbol, side, volume and result stay separate", () => {
    const rows = [open(), close(), open({ Deal: "1003", Position: "9002" }), close({ Deal: "1004", Position: "9002" })];
    const review = run(csv(rows));
    expect(review.positions.map((p) => p.key)).toEqual(["POSITION:9001", "POSITION:9002"]);
    expect(review.counts.new).toBe(2);
  });
  test("amounts with more than two decimals are refused, never rounded", () => {
    expect(run(csv([open(), close({ Profit: "275.005" })])).positions[0]).toMatchObject({ status: "invalid", note: expect.stringMatching(/never rounds/) });
  });
  test("semicolon file with decimal commas", () => {
    const text = csv([open({ Price: "2650,12", Volume: "0,50", Commission: "-3,50", "S / L": "2640,00", "T / P": "2670,00", Fee: "0,00", Swap: "0,00", Profit: "0,00" }), close({ Price: "2655,62", Volume: "0,50", Commission: "-3,50", Fee: "-0,25", Swap: "-1,10", Profit: "275,00" })], { sep: ";" });
    expect(run(text, none, options({ decimal: "," })).positions[0].trade!.recordedNet).toBe("266.65");
  });
  test("UTF-8 byte order mark and quoted cells", () => {
    const text = "\uFEFF" + csv([open({ Comment: '"tp, hit"' }), close()]).replace('"tp, hit"', '"tp, hit"');
    expect(run(text).counts.new).toBe(1);
  });
});

describe("P2I duplicates and reconciliation (B, C, E, K)", () => {
  const recorded = (over: Partial<ExistingRecords["trades"][number]> = {}): ExistingRecords => ({
    trades: [{ id: "t1", externalKey: "POSITION:9001", manual: false, voided: false, symbol: "XAUUSD", direction: "Buy", day: "2026-12-01", net: "266.65", ...over }],
    dealTickets: new Set(["1001", "1002"]),
    keptManual: new Map(),
  });
  test("B/C: a position already recorded for the account is a duplicate; different values keep the recorded trade", () => {
    expect(run(csv([open(), close()]), recorded()).positions[0]).toMatchObject({ status: "duplicate", note: "Already recorded." });
    expect(run(csv([open(), close()]), recorded({ net: "1.00" })).positions[0].note).toMatch(/different values .* recorded trade is kept/);
    expect(run(csv([open(), close()]), recorded({ voided: true })).positions[0].note).toMatch(/stays removed/);
  });
  test("a repeated identical row is one deal; a repeated ticket with other values invalidates the position", () => {
    const repeated = run(csv([open(), close(), close()]));
    expect(repeated.counts).toMatchObject({ new: 1 });
    expect(repeated.lines.filter((l) => l.outcome === "duplicate")).toHaveLength(1);
    expect(run(csv([open(), close(), close({ Profit: "1.00" })])).positions[0].status).toBe("invalid");
  });
  test("historical manual trade on the same day is only a candidate; the owner must decide", () => {
    const manual: ExistingRecords = {
      trades: [{ id: "m1", externalKey: null, manual: true, voided: false, symbol: "xauusd", direction: "Buy", day: "2026-12-01", net: "250.00" }],
      dealTickets: new Set(), keptManual: new Map(),
    };
    const review = run(csv([open(), close()]), manual);
    expect(review.positions[0]).toMatchObject({ status: "ambiguous", candidates: ["m1"] });
    expect(missingDecisions(review, {})).toEqual(["POSITION:9001"]);
    expect(missingDecisions(review, { "POSITION:9001": "keep" })).toEqual([]);
    // Another day, another side or a removed manual trade is no candidate.
    expect(run(csv([open(), close()]), { ...manual, trades: [{ ...manual.trades[0], day: "2026-12-02" }] }).positions[0].status).toBe("new");
    expect(run(csv([open(), close()]), { ...manual, trades: [{ ...manual.trades[0], voided: true }] }).positions[0].status).toBe("new");
    // A position kept as manual in an earlier import is not asked again.
    expect(run(csv([open(), close()]), { ...manual, keptManual: new Map([["POSITION:9001", "m1"]]) }).positions[0].status).toBe("duplicate");
  });
});

describe("P2I invalid rows (K, L, N, O)", () => {
  test("L: invalid dates, prices and volumes name the problem", () => {
    const review = run(csv([open({ Time: "2026.13.01 09:00" }), open({ Deal: "2", Price: "-1" }), open({ Deal: "3", Volume: "0" }), open({ Deal: "4", Time: "2027.01.01 00:00" })]));
    const messages = review.lines.map((l) => l.message);
    expect(review.counts.invalidRows).toBe(4);
    expect(messages[0]).toMatch(/does not match the chosen date order/);
    expect(messages[1]).toMatch(/Price must be above zero/);
    expect(messages[2]).toMatch(/Volume must be above zero/);
    expect(messages[3]).toMatch(/in the future/);
  });
  test("K: unknown deal types and directions are refused, not guessed", () => {
    const review = run(csv([open({ Type: "buy stop" }), open({ Deal: "2", Direction: "sideways" })]));
    expect(review.lines.map((l) => l.message)).toEqual([expect.stringMatching(/not a supported MT5 deal type/), expect.stringMatching(/must be in, out/)]);
  });
  test("O: a formula in a symbol or ticket never becomes a record", () => {
    const review = run(csv([open({ Symbol: "=HYPERLINK(1)" }), open({ Deal: "+1", Position: "@2" })]));
    expect(review.counts.invalidRows).toBe(2);
    expect(review.positions).toHaveLength(0);
  });
  test("N: wrong column count and broken quoting", () => {
    expect(run(csv([open()]) + "\r\n1,2,3").lines.at(-1)!.message).toMatch(/Expected 16 columns, found 3/);
    expect(checkMt5File('Time,Deal\r\n"broken,1', mappingOf(), options(), none, NOW)).toEqual({ error: expect.stringMatching(/never closed/) });
  });
  test("Z: balance, credit and canceled deals are never trades and never ledger records", () => {
    const review = run(
      csv([
        { Time: "2026.12.01 08:00", Deal: "1", Type: "balance", Profit: "5000.00", Commission: "0", Swap: "0", Fee: "0" },
        { Time: "2026.12.01 08:01", Deal: "2", Type: "credit", Profit: "100.00", Commission: "0", Swap: "0", Fee: "0" },
        { Time: "2026.12.01 08:02", Deal: "3", Type: "buy canceled", Profit: "0", Commission: "0", Swap: "0", Fee: "0" },
        open(), close(),
      ]),
    );
    expect(review.counts).toMatchObject({ balance: 2, canceled: 1, new: 1 });
    expect(review.lines.filter((l) => l.outcome === "balance").every((l) => /not added to the financial ledger/.test(l.message))).toBe(true);
  });
  test("options are required: no time zone, no preview", () => {
    expect(checkMt5File(csv([open()]), mappingOf(), options({ timeZone: "" }), none, NOW)).toEqual({ error: expect.stringMatching(/time zone/) });
    expect(checkMt5File(csv([open()]), mappingOf(), options({ timeZone: "Not/AZone" }), none, NOW)).toEqual({ error: expect.stringMatching(/time zone/) });
  });
  test("an existing deal ticket under another trade is never re-attached", () => {
    const existing: ExistingRecords = { trades: [], dealTickets: new Set(["1002"]), keptManual: new Map() };
    expect(run(csv([open(), close()]), existing).positions[0].status).toBe("invalid");
  });
});
