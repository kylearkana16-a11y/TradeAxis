import { describe, expect, test } from "vitest";
import { safeReturn } from "@/lib/auth";
import { CHALLENGE, matchCode, parseDetected, suggestZone, VERIFIER } from "@/lib/connector/protocol";

/** P2J-R pure rules: where sign-in may return, the code both sides show, and the accounts in the connector's link. */

describe("sign-in return (no open redirect)", () => {
  test("only the connector authorization page with its own query", () => {
    const page = `/connector/authorize?c=${"a".repeat(64)}&a=eyJ4IjoxfQ&n=OWNER-PC%201`;
    expect(safeReturn(page)).toBe(page);
    for (const bad of [
      "/", "/settings", "//evil.example/connector/authorize?c=1", "https://evil.example/connector/authorize?c=1", "/connector/authorize",
      "/connector/authorize/../settings?c=1", "/connector/authorize?c=1#frag", "/connector/authorize?c=<script>", "/connector/authorizeX?c=1",
      "\\\\evil.example\\connector/authorize?c=1", `/connector/authorize?${"a".repeat(9000)}`, 42, null, undefined,
    ]) {
      expect(safeReturn(bad), String(bad)).toBeNull();
    }
  });
});

describe("desktop authorization link", () => {
  const link = (v: unknown) => Buffer.from(JSON.stringify(v), "utf8").toString("base64url");
  const identity = { login: "7006666", server: "Broker-Main", company: "Broker Ltd", currency: "USD", tradeMode: "demo", marginMode: "hedging" };

  test("parses the detected accounts, including unknown server offsets and non-ASCII names", () => {
    const parsed = parseDetected(link([{ identity, offsetMinutes: null, terminal: "MT5 – Prüfung" }]));
    expect(parsed).toEqual([{ identity, offsetMinutes: null, terminal: "MT5 – Prüfung" }]);
  });

  test("refuses damaged links, bad identities and impossible offsets", () => {
    expect(parseDetected("not base64!")).toMatchObject({ error: expect.any(String) });
    expect(parseDetected(link({ identity }))).toMatchObject({ error: "accounts must be a list." });
    expect(parseDetected(link([{ identity: { ...identity, currency: "usd" }, offsetMinutes: 0 }]))).toMatchObject({ error: expect.stringContaining("ISO") });
    expect(parseDetected(link([{ identity, offsetMinutes: 15 * 60 }]))).toMatchObject({ error: expect.stringContaining("offset") });
    expect(parseDetected(link([{ identity: { ...identity, tradeMode: "live" }, offsetMinutes: 0 }]))).toMatchObject({ error: expect.stringContaining("trade mode") });
  });

  test("the match code is the challenge's first eight hex digits; formats are strict", () => {
    const challenge = "5786" + "05c1" + "0".repeat(56);
    expect(matchCode(challenge)).toBe("5786-05C1");
    expect(CHALLENGE.test(challenge)).toBe(true);
    expect(CHALLENGE.test(challenge.toUpperCase())).toBe(false);
    expect(VERIFIER.test(`tav1_${"A".repeat(43)}`)).toBe(true);
    expect(VERIFIER.test(`tax1_${"A".repeat(43)}`)).toBe(false);
  });

  test("an unknown server offset suggests no broker zone", () => {
    expect(suggestZone(null)).toBeNull();
    expect(suggestZone(0)).toBe("UTC");
  });
});
