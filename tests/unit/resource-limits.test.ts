import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { csvCell } from "@/lib/files";
import { CSV_LIMITS, csvRecords } from "@/lib/imports";
import { readHtmlRows, withoutTags } from "@/lib/markup";
import { checkReport, csvAccount, parseReport, REPORT_LIMITS, type Mt5Report } from "@/lib/mt5-report";
import { enter, enterInTurn } from "@/server/concurrency";
import * as auth from "@/server/connector-auth";
import { clientKey, UNKNOWN_CLIENT } from "@/server/connector-route";
import * as hub from "@/server/live-hub";
import { readBody } from "@/server/request-body";
import { reportHtml, reportSpreadsheetMl, reportXlsx, standardReport, zip, type FixtureReport } from "./mt5-report-fixture";

/*
 * P2K.2: bounded work. Damaged files are read in time that grows with their size, limits refuse what is too large, and one sender's
 * mistakes never use up another's attempts. Synthetic input only.
 */

const bytes = (s: string) => new TextEncoder().encode(s);
const MB = 1024 * 1024;
const fill = (s: string, size: number) => s.repeat(Math.floor(size / s.length));
/** Each of these takes well under a second; reading that repeats itself for every tag would take minutes. */
const SECONDS = 5;
async function quick<T>(work: () => T | Promise<T>): Promise<T> {
  const start = performance.now();
  const value = await work();
  expect(performance.now() - start).toBeLessThan(SECONDS * 1000);
  return value;
}
const workbook = (sheet: string, shared = "<sst/>", book = '<workbook><sheets><sheet name="a" r:id="r1"/></sheets></workbook>') =>
  new Uint8Array(zip([
    { name: "xl/workbook.xml", data: Buffer.from(book) },
    { name: "xl/_rels/workbook.xml.rels", data: Buffer.from('<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>') },
    { name: "xl/worksheets/sheet1.xml", data: Buffer.from(sheet) },
    { name: "xl/sharedStrings.xml", data: Buffer.from(shared) },
  ]));
const NS = "urn:schemas-microsoft-com:office:spreadsheet";

describe("damaged reports are refused quickly", () => {
  const size = 4 * MB;
  test.each([
    ["html rows", "html", () => bytes("<table>" + fill("<tr", size))],
    ["html cells", "html", () => bytes("<table><tr>" + fill("<td", size))],
    ["html comments", "html", () => bytes("<table>" + fill("<!--", size))],
    ["html scripts", "html", () => bytes("<table>" + fill("<script ", size))],
    ["html angle brackets", "html", () => bytes("<table><tr><td>" + fill("<", size))],
    ["html attributes", "html", () => bytes("<table><tr><td " + fill("class=", size) + ">x")],
    ["xml rows", "xml", () => bytes(NS + "<Worksheet>" + fill("<Row>", size) + "</Worksheet>")],
    ["xml sheets", "xml", () => bytes(NS + fill("<Worksheet>", size))],
    ["xlsx rows", "xlsx", () => workbook("<sheetData>" + fill("<row>", size))],
    ["xlsx shared texts", "xlsx", () => workbook("<sheetData/>", fill("<si>", size))],
    ["xlsx sheets", "xlsx", () => workbook("", "", fill("<sheet ", size))],
  ] as const)("%s", async (_name, format, make) => {
    const file = make();
    const result = await quick(() => parseReport(file, format));
    expect(result).toHaveProperty("error");
    expect((result as { error: string }).error.length).toBeLessThan(400);
  });

  test("csv quotes and account lines", async () => {
    await quick(() => csvRecords("a,b\nx" + '"'.repeat(MB)));
    expect(await quick(() => csvAccount('Account:,"1 (USD' + " ".repeat(MB) + 'x, S)"\nh', 2))).toBeNull();
  });

  test("a cut-off or empty file of every format is an answer, not a crash", async () => {
    const report = standardReport();
    for (const [format, file] of [["html", reportHtml(report)], ["xlsx", reportXlsx(report)], ["xml", reportSpreadsheetMl(report)]] as const) {
      for (const share of [0, 0.1, 0.5, 0.9]) {
        const result = await parseReport(new Uint8Array(file.subarray(0, Math.floor(file.length * share))), format);
        expect("error" in result || "report" in result).toBe(true);
      }
    }
  });
});

describe("size limits", () => {
  test("rows, columns and unpacked size are limited", async () => {
    const rows = "<table>" + "<tr><td>1</td></tr>".repeat(REPORT_LIMITS.rows + 1) + "</table>";
    expect(await quick(() => parseReport(bytes(rows), "html"))).toHaveProperty("error");
    const wide = "<table><tr>" + "<td>1</td>".repeat(REPORT_LIMITS.columns + 1) + "</tr></table>";
    expect(await parseReport(bytes(wide), "html")).toHaveProperty("error");
    const bomb = workbook("<sheetData>" + " ".repeat(REPORT_LIMITS.partBytes + 1));
    expect(bomb.length).toBeLessThan(MB);
    expect(await quick(() => parseReport(bomb, "xlsx"))).toHaveProperty("error");
  });
  test("csv records are limited", () => {
    expect(csvRecords("a,b\n" + "1,2\n".repeat(CSV_LIMITS.records + 1))).toHaveProperty("error");
    expect(csvRecords("a,b\n1,2\n")).toHaveProperty("records");
  });
  test("closing deals that never add up use a limited search, for the whole file", async () => {
    const at = (min: number) => `2026.01.${String(5 + Math.floor(min / 1440)).padStart(2, "0")} ${String(Math.floor((min % 1440) / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}:00`;
    const r: FixtureReport = { login: "7001234", server: "Synthetic-Live", positions: [], deals: [] };
    for (let g = 0; g < 60; g++) {
      const base = { symbol: "XAUUSD", type: "buy" as const, price: "2650.00" };
      for (const k of [0, 1]) {
        const id = String(900_000 + g * 2 + k);
        r.positions.push({ ...base, open: at(g * 100), id, volume: "2.1", close: at(g * 100 + 60), closePrice: "2651.00", commission: "0.00", swap: "0.00", profit: "7.77" });
        r.deals.push({ ...base, time: at(g * 100), deal: String(100_000 + g * 50 + k), direction: "in", volume: "2.1", order: id, profit: "0.00" });
      }
      for (let k = 0; k < 40; k++) r.deals.push({ ...base, time: at(g * 100 + (k > 37 ? 60 : 1 + k)), deal: String(100_002 + g * 50 + k), type: "sell", direction: "out", volume: "0.1", price: "2651.00", order: "1", profit: `${k}.13` });
    }
    const parsed = (await parseReport(new Uint8Array(reportHtml(r)), "html")) as { report: Mt5Report };
    const checked = await quick(() => checkReport(parsed.report, "UTC", { trades: [], dealTickets: new Set(), keptManual: new Map() }, Date.UTC(2026, 11, 26)));
    if ("error" in checked) throw new Error(checked.error);
    expect(checked.review.counts.new).toBe(0);
  });
});

describe("markup", () => {
  test("tags are removed; a lone angle bracket stays text", () => {
    expect(withoutTags("a<b>c</b>d")).toBe("a c d");
    const rows: string[][] = [];
    readHtmlRows("<table><tr><td>1<!-- <td>x --></td><th>2</th></tr><tr><td>3</table>", { row: () => void rows.push([]), cell: (...a: unknown[]) => void (rows.at(-1) ?? rows[rows.push([]) - 1]).push(String(a.length)) } as never);
    expect(rows.length).toBeGreaterThan(0);
  });
  test("exported text never starts a spreadsheet formula", () => {
    for (const raw of ["=1+1", "+1+1", "@x", "\t=1+1", "\r=1+1", " =1+1", "\n=1"]) expect(csvCell(raw).replace(/^"/, "")).toMatch(/^'/);
    expect([csvCell("Gold"), csvCell("-12.50")]).toEqual([`"Gold"`, `"-12.50"`]); // a negative amount stays a number
  });
});

describe("requests", () => {
  const post = (headers: Record<string, string> = {}, body: BodyInit | null = "x") => new Request("http://localhost/x", { method: "POST", headers, body, duplex: "half" } as RequestInit);
  afterEach(() => vi.unstubAllEnvs());

  test("a sender's own address header counts only behind a trusted proxy, and only its last entry", () => {
    const from = (value: string) => clientKey(post({ "x-forwarded-for": value }));
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("TRADEAXIS_TRUSTED_PROXY", "");
    expect(from("203.0.113.9")).toBe(UNKNOWN_CLIENT);
    vi.stubEnv("TRADEAXIS_TRUSTED_PROXY", "1");
    expect(from("10.0.0.1, 203.0.113.9")).toBe("203.0.113.9");
    expect(from("not an address")).toBe(UNKNOWN_CLIENT);
    expect(from("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(from("2001:db8:1:2:aaaa::1")).toBe(from("2001:0db8:1:2:bbbb:1:2:3"));
    expect(from("2001:db8:1:3::1")).not.toBe(from("2001:db8:1:2::1"));
  });

  test("a body over the limit is refused, declared or not; an unfinished one ends", async () => {
    expect(await readBody(post({}, "12345"), 5)).toEqual({ bytes: bytes("12345") });
    expect(await readBody(post({}, "123456"), 5)).toEqual({ refused: "too-large" });
    expect(await readBody(post({ "content-length": "9999" }, "1"), 5)).toEqual({ refused: "too-large" });
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({ pull: (c) => { sent += 1000; c.enqueue(new Uint8Array(1000)); } });
    expect(await readBody(post({}, endless), 5000)).toEqual({ refused: "too-large" });
    expect(sent).toBeLessThan(20_000);
    const silent = new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(new Uint8Array(1)) });
    expect(await readBody(post({}, silent), 5000, 30)).toEqual({ refused: "interrupted" });
  });

  test("places are limited per key, given back once, and waiting ends", async () => {
    const a = enter("t1", 2)!;
    const b = enter("t1", 2)!;
    expect(enter("t1", 2)).toBeNull();
    expect(enter("t2", 2)).not.toBeNull();
    a();
    a();
    const c = enter("t1", 2)!;
    expect(enter("t1", 2)).toBeNull();
    const next = enterInTurn("t1", 2, 1, 5000);
    expect(await enterInTurn("t1", 2, 1, 5000)).toBeNull(); // the queue is full
    b();
    (await next)!();
    c();
    const only = enter("t3", 1)!;
    expect(await enterInTurn("t3", 1, 5, 20)).toBeNull();
    only();
    expect(await enterInTurn("t3", 1, 5, 20)).not.toBeNull();
  });

  test("a hundred waiting requests all get their turn, never more than the limit together", async () => {
    let now = 0;
    let most = 0;
    await Promise.all(Array.from({ length: 100 }, async () => {
      const leave = (await enterInTurn("t4", 3, 100, 5000))!;
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, 1));
      now--;
      leave();
    }));
    expect([most, now]).toEqual([3, 0]);
  });
});

describe("rate limits", () => {
  test("invented keys neither slow the limiter down nor fill the memory", async () => {
    await quick(() => {
      for (let i = 0; i < 120_000; i++) auth.withinLimit(`many:${i}`, 1, 600_000);
    });
    expect(auth.countedKeys()).toBeLessThanOrEqual(50_000);
  });
  test("after too many refused tokens an address is blocked, but its accepted connectors are not, nor any other address", () => {
    auth.noteToken("good", true, "a1");
    let blocked = false;
    for (let i = 0; i <= auth.RATE.denied.limit; i++) blocked = auth.noteToken(`bad${i}`, false, "a1");
    expect(blocked).toBe(true);
    expect(auth.tokenBlocked("bad", "a1")).toBe(true);
    expect(auth.tokenBlocked("good", "a1")).toBe(false);
    expect(auth.tokenBlocked("bad", "a2")).toBe(false);
  });
});

describe("live hub memory", () => {
  const picture = (digits: Record<string, number>, symbols: string[] = []) => ({ accountId: "a", receivedAt: "", streaming: true, terminalConnected: true, paused: false, figures: {}, positions: symbols.map((symbol) => ({ symbol })), orders: [], digits }) as never;
  test("the digits kept per account are limited, and those shown now are always kept", () => {
    const now = Date.now();
    for (let i = 0; i < 40; i++) hub.publishPicture("m1", picture(Object.fromEntries(Array.from({ length: 500 }, (_, k) => [`S${i}X${k}`, 2])), ["S0X0"]), now + i, now);
    const page = hub.follow("m1", () => {})!;
    const { digits } = (page.start as unknown as { accounts: { digits: Record<string, number> }[] }).accounts[0];
    page.stop();
    expect(Object.keys(digits).length).toBeLessThanOrEqual(hub.MAX_DIGITS);
    expect(digits.S0X0).toBe(2);
    expect(digits.S39X499).toBe(2);
  });
  test("an unused workspace leaves the memory; one that is asked for or followed stays", () => {
    const old = Date.now() - 10 * hub.IDLE_ROOM_MS;
    hub.publishPicture("m2", picture({}), old, old);
    const start = hub.follow("m2", () => {})!; // opened again long after the last message: its last picture is still there
    expect((start.start as { accounts: unknown[] }).accounts).toHaveLength(1);
    hub.publishPicture("m3", picture({}), old, old);
    const before = hub.roomCount();
    hub.publishPicture("m4", picture({}), Date.now(), Date.now() + 2 * hub.IDLE_ROOM_MS);
    expect(hub.roomCount()).toBeLessThan(before + 1);
    expect(hub.watched("m2")).toBe(true);
    start.stop();
  });
  test("looking at an unknown workspace stores nothing", () => {
    const before = hub.roomCount();
    expect([hub.watched("nobody"), hub.ordersOf("nobody", "a"), hub.roomCount()]).toEqual([false, null, before]);
  });
});

describe("import of files", () => {
  let release: () => void = () => {};
  let running = 0;
  let most = 0;
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_APP_MODE", "personal");
    const gate = new Promise<void>((r) => (release = r));
    [running, most] = [0, 0];
    vi.doMock("@/server/dal/imports", () => ({
      previewImport: async () => {
        most = Math.max(most, ++running);
        await gate;
        running--;
        return { digest: "x" };
      },
    }));
  });
  afterEach(() => {
    vi.doUnmock("@/server/dal/imports");
    vi.unstubAllEnvs();
  });
  const file = { meta: { format: "csv", fileName: "a.csv" }, file: new TextEncoder().encode("a,b\n1,2") };

  test("one file per user at a time, two together, and another user still gets a turn", async () => {
    const { importFile } = await import("@/server/import-run");
    const as = async (sub: string) => {
      const answer = importFile({ sub }, "preview", async () => file);
      await new Promise((r) => setTimeout(r, 5));
      return { answer };
    };
    const first = await as("u1");
    const again = await as("u1");
    const others = [await as("u2"), await as("u3")];
    expect(await again.answer).toMatchObject({ ok: false, error: expect.stringContaining("still being checked") });
    release();
    expect(await first.answer).toMatchObject({ ok: true });
    for (const o of others) expect(await o.answer).toMatchObject({ ok: true });
    expect(most).toBe(2);
    expect(await (await as("u1")).answer).toMatchObject({ ok: true }); // the place was given back
  });
});

describe("visitors", () => {
  test("only a signed-in user may send a large body; sign-in forms and connector messages are not affected", async () => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_APP_MODE", "personal");
    let viewer: object | null = null;
    vi.doMock("@/server/session", () => ({ verifiedViewer: async () => viewer }));
    vi.doMock("@/server/auth-client", () => ({ authClient: () => ({}) }));
    vi.doMock("@/server/env", () => ({ LOOPBACK: ["localhost"], readServerEnv: () => ({ appUrl: "http://localhost", supabaseUrl: "http://127.0.0.1:1", turnstile: null }) }));
    const { proxy } = await import("@/proxy");
    const { NextRequest } = await import("next/server");
    const send = async (path: string, length: number) => (await proxy(new NextRequest(`http://localhost${path}`, { method: "POST", headers: { "content-length": String(length), origin: "http://localhost" } }))).status;
    expect(await send("/login", 500)).toBe(200);
    expect(await send("/login", 1_000_000)).toBe(413);
    expect(await send("/imports", 1_000_000)).toBe(307); // an ended session goes to the sign-in page, as before
    expect(await send("/api/connector/v1/sync", 900_000)).toBe(200);
    viewer = { sub: "u" };
    expect(await send("/imports", 9_000_000)).toBe(200);
    vi.doUnmock("@/server/session");
    vi.doUnmock("@/server/auth-client");
    vi.doUnmock("@/server/env");
    vi.unstubAllEnvs();
  });
});
