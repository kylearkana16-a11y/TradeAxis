import { describe, expect, test, vi } from "vitest";
import { CONNECT_CODE, groupedCode, parseConnectRequest } from "@/lib/connector/protocol";

vi.mock("server-only", () => ({}));

describe("P2J-R2 connection code", () => {
  test("typed codes: spaces, dashes and letter case are forgiven, anything else is not", () => {
    expect(groupedCode("ABCDEFGHJKMN")).toBe("ABCD-EFGH-JKMN");
    for (const code of ["ABCDEFGHJKMN", "abcd-efgh-jkmn", " ABCD EFGH JKMN "]) expect(parseConnectRequest({ v: 1, code })).toEqual({ code: "ABCDEFGHJKMN" });
    // O, 0, I, 1 and L are never in a code; too short, too long and not text are refused.
    for (const code of ["ABCDEFGHJKM0", "ABCDEFGHJKML", "ABCDEFGHJKM", "ABCDEFGHJKMNP", "", null, 5, "A".repeat(500)]) expect(parseConnectRequest({ v: 1, code })).toHaveProperty("error");
    expect(parseConnectRequest({ v: 2, code: "ABCDEFGHJKMN" })).toHaveProperty("error");
  });

  test("hashes differ per account slot and from every other connector secret", async () => {
    const { connectCodeHash, newConnectCode, sha256 } = await import("@/server/connector-auth");
    const code = newConnectCode();
    expect(code).toHaveLength(CONNECT_CODE.length);
    const hashes = [sha256(code), ...Array.from({ length: CONNECT_CODE.maxAccounts }, (_, slot) => connectCodeHash(code, slot))];
    expect(new Set(hashes).size).toBe(CONNECT_CODE.maxAccounts + 1);
  });

  test("the endpoint limits attempts per address and wrong codes overall, and answers every bad code alike", async () => {
    vi.resetModules();
    vi.doMock("@/lib/mode", () => ({ PERSONAL: true }));
    const redeem = vi.fn(async (): Promise<unknown> => null);
    vi.doMock("@/server/dal/connector", () => ({ redeemConnectCode: redeem }));
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { POST } = await import("@/app/api/connector/v1/connect/route");
    const ask = (from: string, code = "ABCDEFGHJKMN") => POST(new Request("http://localhost/api/connector/v1/connect", {
      method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": from }, body: JSON.stringify({ v: 1, code }),
    }) as never);
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await ask("10.0.0.1")).status);
    expect(statuses).toEqual([...Array(10).fill(410), 429]);
    // A failure inside never prints the code.
    redeem.mockRejectedValueOnce(new Error("ABCDEFGHJKMN"));
    expect((await ask("10.0.0.2")).status).toBe(503);
    expect(JSON.stringify(log.mock.calls)).not.toContain("ABCDEFGHJKMN");
    // Forged addresses do not help: all wrong codes together are limited too.
    let last = 0;
    for (let i = 0; i < 100; i++) last = (await ask(`10.1.0.${i}`)).status;
    expect(last).toBe(429);
    log.mockRestore();
  });
});
