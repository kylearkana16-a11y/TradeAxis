import type { LiveEvent, LiveFigures, LivePicture } from "./live";

/**
 * P2K.7: what travels on one live stream. A page already has the picture before, so a message that only moved prices and figures carries
 * just those ("tick"); anything else carries the whole picture. Each stream has its own sender and receiver, in the same order.
 */
type Price = [currentPrice: string | null, profit: string | null, swap: string | null];
export type LiveTick = { type: "tick"; a: string; at: string; age: number; /** Its content changed at `at`. */ c?: 1; f?: Partial<LiveFigures>; p?: Record<string, Price> };
export type WireEvent = LiveEvent | LiveTick;

/** Everything a tick does not carry. */
const frame = (p: LivePicture) =>
  JSON.stringify([p.streaming, p.terminalConnected, p.paused, p.orders, p.digits, p.positions.map(({ ticket, symbol, direction, volume, openPrice, openedAt, stopLoss, takeProfit }) =>
    [ticket, symbol, direction, volume, openPrice, openedAt, stopLoss, takeProfit])]);
const price = (x: LivePicture["positions"][number]): Price => [x.currentPrice, x.profit, x.swap];

function tick(old: LivePicture, next: LivePicture, ageMs: number): LiveTick | null {
  const moved = next.changedAt !== old.changedAt;
  if ((moved && next.changedAt !== next.receivedAt) || frame(old) !== frame(next)) return null;
  const out: LiveTick = { type: "tick", a: next.accountId, at: next.receivedAt, age: ageMs };
  if (moved) out.c = 1;
  const f = Object.fromEntries((Object.keys(next.figures) as (keyof LiveFigures)[]).filter((k) => next.figures[k] !== old.figures[k]).map((k) => [k, next.figures[k]]));
  if (Object.keys(f).length) out.f = f;
  const p = Object.fromEntries(next.positions.flatMap((x, i) => (String(price(x)) === String(price(old.positions[i])) ? [] : [[x.ticket, price(x)]])));
  if (Object.keys(p).length) out.p = p;
  return out;
}

/** The sending side of one stream. */
export function compactor(): (event: LiveEvent) => WireEvent {
  const sent = new Map<string, LivePicture>();
  return (event) => {
    if (event.type === "start") {
      sent.clear();
      for (const { ageMs: _, ...p } of event.accounts) sent.set(p.accountId, p);
    } else if (event.type === "gone") sent.delete(event.accountId);
    else if (event.type === "live") {
      const old = sent.get(event.account.accountId);
      sent.set(event.account.accountId, event.account);
      return (old && tick(old, event.account, event.ageMs)) ?? event;
    }
    return event;
  };
}

/** The receiving side: the whole event again. Null when the picture it builds on is unknown, which only a broken stream can cause. */
export function expand(event: WireEvent, known: (accountId: string) => LivePicture | undefined): LiveEvent | null {
  if (event.type !== "tick") return event;
  const old = known(event.a);
  if (!old) return null;
  const { f, p } = event;
  return {
    type: "live", ageMs: event.age,
    account: {
      ...old, receivedAt: event.at, changedAt: event.c ? event.at : old.changedAt, figures: f ? { ...old.figures, ...f } : old.figures,
      positions: p ? old.positions.map((x) => {
        const now = Object.hasOwn(p, x.ticket) ? p[x.ticket] : null;
        return now ? { ...x, currentPrice: now[0], profit: now[1], swap: now[2] } : x;
      }) : old.positions,
    },
  };
}
