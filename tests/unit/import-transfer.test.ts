import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { IMPORT_HEADER, packImport, sendImport } from "@/lib/import-transfer";
import { MAX_REPORT_BYTES, parseReport } from "@/lib/mt5-report";
import { unpackImport } from "@/server/import-body";
import { reportCsv, reportHtml, reportSpreadsheetMl, reportXlsx, standardReport, type FixtureReport } from "./mt5-report-fixture";

/* P2K.6: reports on their way to the server. Synthetic input only. */

const MB = 1024 * 1024;
/** What the planned hosting provider accepts (docs/backend/deployment.md). */
const HOSTED = 4.5 * MB;
const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");
const wire = async (meta: object, file: Uint8Array | string) => new Uint8Array(await (await packImport(meta, file)).arrayBuffer());

/** The longest history TradeAxis imports, with prices, tickets and results that differ from row to row. */
function longReport(rows: number): FixtureReport {
  const base = standardReport();
  let seed = 7;
  const next = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n;
  const time = (i: number) => new Date(Date.UTC(2025, 0, 1) + i * 97_000).toISOString().slice(0, 19).replace(/-/g, ".").replace("T", " ");
  const price = () => `${1 + next(4)}.${String(next(100_000)).padStart(5, "0")}`;
  const cents = () => `${next(2) ? "-" : ""}${next(900)}.${String(next(100)).padStart(2, "0")}`;
  const positions = Array.from({ length: rows }, (_, i) => ({ open: time(i), id: String(10_000_000 + i * 3 + next(3)), symbol: ["EURUSD", "XAUUSD", "GBPJPY"][next(3)], type: next(2) ? ("buy" as const) : ("sell" as const), volume: `0.${1 + next(9)}`, price: price(), sl: price(), tp: price(), close: time(i + 1), closePrice: price(), commission: cents(), swap: cents(), profit: cents() }));
  const deals = Array.from({ length: rows }, (_, i) => ({ time: time(i), deal: String(20_000_000 + i), symbol: "EURUSD", type: "buy", direction: "in", volume: `0.${1 + next(9)}`, price: price(), order: positions[i].id, commission: cents(), swap: cents(), profit: cents(), balance: cents() }));
  return { ...base, positions, deals };
}

describe("packing", () => {
  test("every format arrives byte for byte, settings included", async () => {
    const meta = { fileName: "Bericht – März\n.html", decisions: { "POSITION:1": "keep" } };
    const csv = `\ufeff${reportCsv(standardReport())}\r\nä€😀`;
    for (const file of [reportHtml(standardReport()), reportXlsx(standardReport()), reportSpreadsheetMl(standardReport()), new Uint8Array([10, 0, 255, 10])]) {
      const opened = await unpackImport(await wire(meta, new Uint8Array(file)));
      if ("refused" in opened) throw new Error(opened.refused);
      expect(opened.meta).toEqual(meta);
      expect(sha(opened.file)).toBe(sha(file));
    }
    const opened = await unpackImport(await wire(meta, csv));
    if ("refused" in opened) throw new Error(opened.refused);
    expect(new TextDecoder("utf-8", { ignoreBOM: true }).decode(opened.file)).toBe(csv);
  });

  test("a report of the full 10 MB and the longest importable history fit the hosting limit in every format", async () => {
    const long = longReport(5000);
    const sizes: Record<string, [number, number]> = {};
    for (const [name, file] of Object.entries({ html: reportHtml(long), xml: reportSpreadsheetMl(long), xlsx: reportXlsx(long) })) sizes[name] = [file.length, (await wire({}, new Uint8Array(file))).length];
    const html = reportHtml(longReport(2600));
    // Filled up with more rows of the same kind: the size limit, not the row limit, is what this one tests.
    const full = Buffer.concat([html, ...Array.from({ length: 20 }, () => html.subarray(2))]).subarray(0, MAX_REPORT_BYTES);
    sizes.full = [full.length, (await wire({}, new Uint8Array(full))).length];
    expect(full.length).toBe(MAX_REPORT_BYTES);
    for (const [name, [, packed]] of Object.entries(sizes)) expect(packed, `${name} ${JSON.stringify(sizes)}`).toBeLessThan(HOSTED);
    if (process.env.SHOW_SIZES) writeFileSync(process.env.SHOW_SIZES, JSON.stringify(sizes));
  }, 30_000);
});

describe("opening", () => {
  test("a small body that unpacks to far more is stopped at the limit", async () => {
    const bomb = gzipSync(Buffer.alloc(48 * MB), { level: 1 });
    expect(bomb.length).toBeLessThan(MB);
    const before = process.memoryUsage().arrayBuffers;
    expect(await unpackImport(bomb)).toEqual({ refused: "too-large" });
    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(40 * MB);
  });
  test("one byte over 10 MB is refused, whatever its settings", async () => {
    expect(await unpackImport(await wire({}, new Uint8Array(MAX_REPORT_BYTES + 1)))).toEqual({ refused: "too-large" });
    expect(await unpackImport(await wire({}, new Uint8Array(MAX_REPORT_BYTES)))).toMatchObject({ meta: {} });
  });
  test("damaged, cut off, unpacked and unexpected bodies are refused", async () => {
    const good = await wire({ a: 1 }, "x");
    const packed = (s: string | Buffer) => new Uint8Array(gzipSync(s));
    for (const body of [new Uint8Array(), good.subarray(0, good.length - 9), new TextEncoder().encode("{}\nx"), packed("{}"), packed("[]\nx"), packed("null\nx"), packed("{\nx"), packed(Buffer.alloc(MB, "a"))]) expect(await unpackImport(body)).toEqual({ refused: "damaged" });
  });
});

describe("/api/imports", () => {
  let post: (step: string, body: BodyInit | null, headers?: Record<string, string>) => Promise<{ status: number; answer: { ok: boolean; code?: string; error?: string } }>;
  let viewer: { sub: string } | null;
  const dal = { previewImport: vi.fn(), confirmImport: vi.fn() };
  const OWN = { origin: "http://localhost:3000", [IMPORT_HEADER]: "1" };
  beforeEach(async () => {
    vi.resetModules();
    const env = { NEXT_PUBLIC_APP_MODE: "personal", APP_URL: "http://localhost:3000", NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:1", DATABASE_URL: "postgresql://tradeaxis_app:pw@127.0.0.1:1/postgres", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x", TRADEAXIS_REGISTRATION: "open" };
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    viewer = { sub: "u1" };
    dal.previewImport.mockReset().mockResolvedValue({ digest: "d" });
    dal.confirmImport.mockReset().mockResolvedValue({ batchId: "b" });
    vi.doMock("@/server/session", () => ({ currentViewer: async () => viewer }));
    vi.doMock("@/server/dal/imports", () => dal);
    vi.doMock("@/server/rate-limit", () => ({ takeRate: async () => ({ ok: true }), withSlot: async (_k: string, _s: string, _p: number, _t: number, work: () => unknown) => ({ done: await work() }) }));
    const { POST } = await import("@/app/api/imports/[step]/route");
    post = async (step, body, headers = OWN) => {
      const response = await POST(new NextRequest(`http://localhost:3000/api/imports/${step}`, { method: "POST", headers, body }), { params: Promise.resolve({ step }) });
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      return { status: response.status, answer: await response.json() };
    };
  });
  afterEach(() => {
    for (const m of ["@/server/session", "@/server/dal/imports", "@/server/rate-limit"]) vi.doUnmock(m);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  const html = () => new Uint8Array(reportHtml(standardReport()));

  test("hands the server exactly the file's bytes, and a workspace named in the request is ignored", async () => {
    const body = await packImport({ format: "html", fileName: "r.html", options: { timeZone: "UTC" }, workspaceId: "other", accountId: "other" }, html());
    expect(await post("preview", body)).toMatchObject({ status: 200, answer: { ok: true } });
    const [who, input] = dal.previewImport.mock.calls[0];
    expect(who).toEqual({ sub: "u1" });
    expect(Object.keys(input).sort()).toEqual(["bytes", "fileName", "format", "mapping", "options", "text"]);
    expect(sha(input.bytes)).toBe(sha(html()));
    expect(await parseReport(input.bytes, "html")).toHaveProperty("report");
  });
  test("refuses visitors, other sites, unknown steps, a confirmation without a preview and damaged files, and imports nothing", async () => {
    const body = () => packImport({ format: "html" }, html());
    expect((await post("preview", await body(), { ...OWN, origin: "https://attacker.example" })).status).toBe(403);
    expect((await post("preview", await body(), { [IMPORT_HEADER]: "1" })).status).toBe(403);
    expect((await post("preview", await body(), { origin: OWN.origin })).status).toBe(403);
    expect((await post("delete", await body())).status).toBe(404);
    expect(await post("confirm", await body())).toMatchObject({ status: 422, answer: { error: expect.stringContaining("Preview the file again") } });
    expect(await post("preview", "not packed")).toMatchObject({ status: 422, answer: { error: expect.stringContaining("did not arrive completely") } });
    expect(await post("preview", new Uint8Array(gzipSync(Buffer.alloc(12 * MB), { level: 1 })))).toMatchObject({ status: 422, answer: { error: expect.stringContaining("up to 10 MB") } });
    expect(await post("preview", new Uint8Array(12 * MB))).toMatchObject({ status: 422, answer: { error: expect.stringContaining("up to 10 MB") } });
    expect((await post("preview", await packImport({ format: "html" }, ""))).status).toBe(422);
    viewer = null;
    expect((await post("preview", await body())).status).toBe(401);
    expect([dal.previewImport.mock.calls.length, dal.confirmImport.mock.calls.length]).toEqual([0, 0]);
  });
  test("the page explains a refusal by the hosting provider, an ended session and a lost connection", async () => {
    const says = (response: Partial<Response>) => vi.stubGlobal("fetch", async () => ({ redirected: false, json: async () => JSON.parse("x"), ...response }));
    says({ status: 413 });
    expect(await sendImport("preview", {}, "x")).toMatchObject({ ok: false, error: expect.stringContaining("as HTML") });
    says({ status: 413, redirected: true });
    expect(await sendImport("preview", {}, "x")).toMatchObject({ ok: false, error: expect.stringContaining("session ended") });
    vi.stubGlobal("fetch", async () => Promise.reject(new TypeError("lost")));
    expect(await sendImport("confirm", {}, "x")).toMatchObject({ ok: false, error: expect.stringContaining("duplicates") });
  });
});
