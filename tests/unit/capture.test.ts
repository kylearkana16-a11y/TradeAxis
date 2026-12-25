import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { CAPTURE, CAPTURE_STAGES, captureEligibility, captureStage, captureSwitches, parseCaptureRequest, parseStateReport } from "@/lib/connector/capture";
import { fixed, priceDigits } from "@/lib/connector/live-format";
import { parseBatch } from "@/lib/connector/protocol";
import { accountSync, SYNC_LABEL } from "@/lib/connector/state";

/* P2J-R1: capture protocol, broker symbol precision and the Paused state (pure functions; synthetic values only). */

const now = Date.parse("2026-12-25T10:00:00Z");
const base = {
  v: 1, login: "50001", server: "Synthetic-Demo", deal: "1002", order: "5002", position: "9001", symbol: "USDJPY", side: "entry", timeframe: "M15",
  capturedAt: "2026-12-25T09:59:58Z", image: { sha256: "a".repeat(64), size: 120_000 }, unavailable: null,
};

describe("P2J-R1 capture requests", () => {
  test("a complete request is accepted with its own capture time", () => {
    expect(parseCaptureRequest(base, now)).toMatchObject({ deal: "1002", side: "entry", capturedAt: "2026-12-25T09:59:58.000Z", image: { size: 120_000 } });
  });
  test.each([
    [{ v: 2 }, "Unsupported connector version. Update TradeAxis Connector."],
    [{ login: "x" }, "The MT5 account identity is missing."],
    [{ deal: "12a" }, "The deal ticket is invalid."],
    [{ symbol: "../etc" }, "The symbol is invalid."],
    [{ side: "both" }, "The screenshot side must be entry or exit."],
    [{ timeframe: "M15;" }, "The chart timeframe is invalid."],
    [{ position: "-1" }, "The position id is invalid."],
    [{ capturedAt: "2026-12-25T11:00:00Z" }, "The capture time is in the future. Correct the PC clock."],
    [{ capturedAt: "2026-10-01T00:00:00Z" }, "The capture is too old to be saved."],
    [{ image: { sha256: "A".repeat(64), size: 1 } }, "The image checksum is invalid."],
    [{ image: { sha256: "a".repeat(64), size: CAPTURE.maxBytes + 1 } }, "The screenshot is larger than 3 MB."],
    [{ image: { sha256: "a".repeat(64), size: 0 } }, "The image size is invalid."],
    [{ image: null }, "Send either an image or an unavailable reason."],
    [{ unavailable: "timeout" }, "Send either an image or an unavailable reason."],
    [{ image: null, unavailable: "because" }, "The unavailable reason is unknown."],
  ])("refuses %j", (over, error) => {
    expect(parseCaptureRequest({ ...base, ...over }, now)).toEqual({ error });
  });
  test("an unavailable report carries no image", () => {
    expect(parseCaptureRequest({ ...base, image: null, unavailable: "chart_unavailable" }, now)).toMatchObject({ image: null, unavailable: "chart_unavailable" });
  });
  test("state reports", () => {
    expect(parseStateReport({ v: 1, paused: true, captureStatus: null })).toEqual({ paused: true, captureStatus: null });
    expect(parseStateReport({ v: 1, paused: null, captureStatus: "ready" })).toEqual({ paused: null, captureStatus: "ready" });
    expect(parseStateReport({ v: 1, paused: "yes" })).toEqual({ error: "The pause state is invalid." });
    expect(parseStateReport({ v: 1, captureStatus: "capturing" })).toEqual({ error: "The screenshot status is unknown." });
    expect(parseStateReport({ v: 1 })).toEqual({ error: "Nothing to report." });
  });
  test("A/B: switches are on only with consent and the global switch", () => {
    expect(captureSwitches(null)).toEqual({ entry: false, exit: false });
    expect(captureSwitches({ captureEnabled: true, captureEntry: true, captureExit: true, captureConsentAt: null })).toEqual({ entry: false, exit: false });
    expect(captureSwitches({ captureEnabled: false, captureEntry: true, captureExit: true, captureConsentAt: new Date() })).toEqual({ entry: false, exit: false });
    expect(captureSwitches({ captureEnabled: true, captureEntry: false, captureExit: true, captureConsentAt: new Date() })).toEqual({ entry: false, exit: true });
  });
});

describe("P2J-R1 broker price precision (W)", () => {
  test("the broker's digits win over inference, trailing zeros included; unknown symbols keep the fallback", () => {
    const rows = [
      { symbol: "USDJPY", prices: ["156.42", "156.5", null] },
      { symbol: "XAUUSD.r", prices: ["2650.1"] },
      { symbol: "EURUSD", prices: ["1.0842", "1.08425"] },
    ];
    const digits = priceDigits(rows, { USDJPY: 3, "XAUUSD.r": 2 });
    expect(Object.fromEntries(digits)).toEqual({ USDJPY: 3, "XAUUSD.r": 2, EURUSD: 5 });
    expect(fixed("156.42", digits.get("USDJPY")!)).toBe("156.420");
    expect(fixed("2650.1", digits.get("XAUUSD.r")!)).toBe("2,650.10");
    // Without broker digits the old inference applies and cannot see the trailing zero.
    expect(priceDigits(rows).get("USDJPY")).toBe(2);
    expect(priceDigits([{ symbol: "IDX", prices: ["18250"] }], { IDX: 0 }).get("IDX")).toBe(0);
  });
  test("sync messages accept symbol digits 0-10 only, each symbol once", () => {
    const msg = { v: 1, batchId: "6f1c1c3e-3a5e-4b7e-9a51-6c9b1c1d2e3f", seq: 1, sentAt: new Date().toISOString(), terminal: { build: 5000, connected: true, offsetMinutes: 0 },
      identity: { login: "1", server: "S", company: "", currency: "USD", tradeMode: "demo", marginMode: "hedging" } };
    expect(parseBatch({ ...msg, symbols: [{ symbol: "USDJPY", digits: 3 }] })).toMatchObject({ symbols: [{ symbol: "USDJPY", digits: 3 }] });
    expect(parseBatch(msg)).toMatchObject({ symbols: [] });
    expect(parseBatch({ ...msg, symbols: [{ symbol: "USDJPY", digits: -1 }] })).toEqual({ error: "Symbol 1: digits must be 0 to 10." });
    expect(parseBatch({ ...msg, symbols: [{ symbol: "USDJPY", digits: 3 }, { symbol: "USDJPY", digits: 3 }] })).toEqual({ error: "A symbol is listed twice." });
  });
});

describe("P2J-R1 Paused state (U)", () => {
  const device = { status: "active" as const, pairingExpiresAt: null, lastError: null, terminalConnected: true, backfillDone: true };
  test("a reported pause shows Paused with the last synchronization, never as live", () => {
    const at = new Date(now - 3_600_000).toISOString();
    const sync = accountSync([{ ...device, lastSeenAt: at, lastSuccessAt: at, pausedAt: at }], now);
    expect(sync).toMatchObject({ state: "paused", label: "Paused", current: false, lastSuccessAt: at });
    expect(sync.detail).toContain("Figures are from the last synchronization.");
    expect(SYNC_LABEL.paused).toBe("Paused");
  });
  test("without a reported pause a silent connector still becomes Offline under the existing rules", () => {
    const at = new Date(now - 3_600_000).toISOString();
    expect(accountSync([{ ...device, lastSeenAt: at, lastSuccessAt: at, pausedAt: null }], now).state).toBe("offline");
  });
});

describe("P2J-R1 source audit", () => {
  test("the capture Expert Advisor never trades, never uses the network and the connector routes never give a Storage address", () => {
    const ea = readFileSync("connector-desktop/mql5/TradeAxisCapture.mq5", "utf8").replace(/\/\/.*$/gm, "");
    for (const forbidden of ["OrderSend", "CTrade", "PositionClose", "WebRequest", "SocketCreate", "#import", "FILE_COMMON"]) expect(ea).not.toContain(forbidden);
    for (const route of ["src/app/api/connector/v1/captures/route.ts", "src/app/api/connector/v1/captures/[id]/route.ts", "src/server/dal/captures.ts"]) {
      const code = readFileSync(route, "utf8");
      expect(code).not.toMatch(/createSignedUpload|signedUploadUrl|service_role|SERVICE_ROLE|writeObject\(/);
    }
  });
});

describe("P2J-R1 final corrections", () => {
  test("every server status maps to one of the owner-facing stages", () => {
    expect(["authorized", "received", "publishing", "published", "unavailable", "rejected", "expired", "withdrawn", "limit", "failed"].map(captureStage)).toEqual([
      "pending_upload", "pending_publication", "pending_publication", "published", "unavailable", "failed", "failed", "failed", "failed", "failed",
    ]);
    expect(CAPTURE_STAGES).toEqual(["captured", "pending_upload", "pending_publication", "published", "unavailable", "failed"]);
  });

  test("burst reasons are accepted as unavailable reports, never as images", () => {
    const base = { v: 1, login: "1", server: "S", deal: "2", symbol: "EURUSD", side: "entry", capturedAt: new Date().toISOString(), image: null };
    expect(parseCaptureRequest({ ...base, unavailable: "queue_full" })).toMatchObject({ unavailable: "queue_full", image: null });
    expect(parseCaptureRequest({ ...base, unavailable: "busy" })).toMatchObject({ unavailable: "busy" });
    expect(parseCaptureRequest({ ...base, unavailable: "made_up" })).toEqual({ error: "The unavailable reason is unknown." });
  });

  test("eligibility: ACG Free Trial, non-MT5 and broker-disabled EAs are refused; other accounts need the owner's confirmation only", () => {
    const base = { platform: "MT5", stage: null, firm: null, provider: null, company: null, componentStatus: null };
    expect(captureEligibility(base)).toEqual({ ok: true });
    expect(captureEligibility({ ...base, stage: "Free Trial", firm: "Alpha Capital Group" })).toMatchObject({ ok: false, code: "acg_free_trial" });
    expect(captureEligibility({ ...base, stage: "Free Trial", company: "Alpha Capital Group Limited" })).toMatchObject({ ok: false, code: "acg_free_trial" });
    expect(captureEligibility({ ...base, stage: "Free Trial", provider: "AlphaCapital" })).toMatchObject({ ok: false, code: "acg_free_trial" });
    expect(captureEligibility({ ...base, firm: "Alpha Capital Group" })).toEqual({ ok: true });
    expect(captureEligibility({ ...base, platform: "cTrader" })).toMatchObject({ ok: false, code: "platform" });
    expect(captureEligibility({ ...base, componentStatus: "not_permitted" })).toMatchObject({ ok: false, code: "broker_disabled" });
    expect(parseStateReport({ v: 1, captureStatus: "not_permitted" })).toEqual({ paused: null, captureStatus: "not_permitted" });
  });
});
