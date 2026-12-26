import { describe, expect, test } from "vitest";
import type { LiveEvent, LivePicture } from "@/lib/connector/live";
import { compactor, expand } from "@/lib/connector/live-wire";

/* P2K.7: what a live stream carries. The page must end up with exactly the server's picture, whatever travelled. Synthetic values only. */

const at = (s: number) => new Date(Date.parse("2026-12-26T10:00:00.000Z") + s * 1000).toISOString();
const base: LivePicture = {
  accountId: "a", receivedAt: at(0), changedAt: at(0), streaming: true, terminalConnected: true, paused: false,
  figures: { balance: "50000.00", equity: "50010.00", floatingPl: "10.00", margin: "120.00", freeMargin: "49890.00", marginLevel: "41675.00", credit: "0.00" },
  positions: Array.from({ length: 8 }, (_, i) => ({ ticket: String(900 + i), symbol: "EURUSD", direction: "Buy", volume: "1.00", openPrice: "1.10000", openedAt: at(-60), currentPrice: "1.10010", stopLoss: null, takeProfit: "1.12000", profit: "10.00", swap: "0.00" })),
  orders: [], digits: { EURUSD: 5 },
};
const live = (account: LivePicture): LiveEvent => ({ type: "live", account, ageMs: 0 });

/** Sends every picture through one stream and returns what the page holds after each, and the size of each message. */
function through(pictures: LivePicture[]) {
  const compact = compactor();
  const page = new Map<string, LivePicture>();
  const bytes: number[] = [];
  const types: string[] = [];
  const held = pictures.map((p) => {
    const text = JSON.stringify(compact(live(p)));
    bytes.push(text.length);
    types.push(JSON.parse(text).type);
    const event = expand(JSON.parse(text), (id) => page.get(id)) as { account: LivePicture };
    page.set(event.account.accountId, event.account);
    return event.account;
  });
  return { held, bytes, types };
}

describe("live stream messages", () => {
  test("moving prices travel alone, and the page still holds the whole picture", () => {
    const next = { ...base, receivedAt: at(1), changedAt: at(1), figures: { ...base.figures, equity: "50009.00", floatingPl: "9.00" }, positions: base.positions.map((p, i) => (i ? p : { ...p, currentPrice: "1.10009", profit: "9.00" })) };
    const quiet = { ...next, receivedAt: at(6) };
    const pictures = [base, next, quiet];
    const { held, bytes, types } = through(pictures);
    expect(held).toEqual(pictures);
    expect(types).toEqual(["live", "tick", "tick"]);
    expect(bytes[1]).toBeLessThan(bytes[0] / 8);
    expect(held[1].positions[3]).toBe(held[0].positions[3]); // unchanged rows stay the same objects
  });

  test("anything else sends the whole picture: positions, stops, orders, digits, pause, broker link", () => {
    const later = (over: Partial<LivePicture>) => ({ ...base, receivedAt: at(1), changedAt: at(1), ...over });
    for (const next of [
      later({ positions: base.positions.slice(1) }), later({ positions: [...base.positions].reverse() }), later({ positions: base.positions.map((p) => ({ ...p, stopLoss: "1.09" })) }),
      later({ orders: [{ ticket: "1", symbol: "EURUSD", type: "buy_limit", volume: "1.00", price: "1.0", stopLoss: null, takeProfit: null, placedAt: at(0), expiresAt: null }] }),
      later({ digits: { EURUSD: 4 } }), later({ paused: true }), later({ terminalConnected: false }), later({ streaming: false }),
    ]) {
      const { held, types } = through([base, next]);
      expect(types).toEqual(["live", "live"]);
      expect(held[1]).toEqual(next);
    }
  });

  test("a value that became unknown, two accounts, and an account that left", () => {
    const b = { ...base, accountId: "b" };
    const unknown = { ...base, receivedAt: at(1), changedAt: at(1), figures: { ...base.figures, marginLevel: null }, positions: base.positions.map((p) => ({ ...p, currentPrice: null, profit: null })) };
    expect(through([base, b, unknown]).held).toEqual([base, b, unknown]);
    const compact = compactor();
    compact({ type: "start", accounts: [{ ...base, ageMs: 5 }], versions: { records: "1", captures: "1" } });
    expect(compact(live({ ...base, receivedAt: at(2) })).type).toBe("tick");
    compact({ type: "gone", accountId: "a" });
    expect(compact(live({ ...base, receivedAt: at(3) })).type).toBe("live");
    expect(expand({ type: "tick", a: "x", at: at(0), age: 0 }, () => undefined)).toBeNull();
  });
});
