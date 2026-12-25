import type { AccountSync } from "./state";
import { OFFLINE_AFTER_MS, SYNC_LABEL } from "./state";

/**
 * P2J-R1-R: the latest live picture of a synchronized account, shared by the server's live hub and the pages. It is only ever the newest
 * connector message: nothing here is history (account snapshots) or a trade (broker deals), and nothing is computed from prices.
 */

export interface LiveFigures {
  balance: string; equity: string | null; floatingPl: string | null; margin: string | null; freeMargin: string | null; marginLevel: string | null; credit: string | null;
}
export interface LivePosition {
  ticket: string; symbol: string; direction: string; volume: string; openPrice: string; openedAt: string; currentPrice: string | null; stopLoss: string | null;
  takeProfit: string | null; profit: string | null; swap: string | null;
}
export interface LiveOrder {
  ticket: string; symbol: string; type: string; volume: string; price: string; stopLoss: string | null; takeProfit: string | null; placedAt: string; expiresAt: string | null;
}

/** Account figures, positions and orders of one message: `receivedAt` is when TradeAxis received it, for all of them. */
export interface LivePicture {
  accountId: string;
  receivedAt: string;
  /** When a figure, price, position or order last differed from the message before: a quiet or closed market keeps this time. */
  changedAt: string;
  /** Sent by a connector that confirms the account every few seconds. False: from an ordinary synchronization (older connectors). */
  streaming: boolean;
  terminalConnected: boolean;
  paused: boolean;
  figures: LiveFigures;
  positions: LivePosition[];
  orders: LiveOrder[];
  digits: Record<string, number>;
}

/** One message of the live stream. `versions` are counters: a page that sees another value than before reloads those saved records. */
export type LiveEvent =
  | { type: "start"; accounts: (LivePicture & { ageMs: number })[]; versions: LiveVersions }
  | { type: "live"; account: LivePicture; ageMs: number }
  | { type: "gone"; accountId: string }
  | { type: "versions"; versions: LiveVersions };
export interface LiveVersions { records: string; captures: string }

/** The connector confirms an unchanged account at least every 10 s, so this long without a message is no longer live. */
export const STALE_AFTER_MS = 20_000;
/** Without a price change for this long the page says so (closed or quiet market); the connection itself is still live. */
export const QUIET_AFTER_MS = 60_000;

export type LiveHealth = "live" | "stale" | "offline";
export const healthOf = (ageMs: number): LiveHealth => (ageMs > OFFLINE_AFTER_MS ? "offline" : ageMs > STALE_AFTER_MS ? "stale" : "live");

/**
 * The connection state a page shows: the saved state (`sync`) corrected by a streaming picture. "Live" needs a message within
 * STALE_AFTER_MS from a terminal that is connected to its broker. A failed, loading or disconnected synchronization stays visible: live
 * prices never hide it. A saved success well after the picture means this server process no longer receives the stream: the saved state counts.
 */
export function liveSync(sync: AccountSync, picture: LivePicture | undefined, health: LiveHealth | undefined): AccountSync {
  if (!picture?.streaming || !health) return sync;
  if (sync.lastSuccessAt !== null && Date.parse(sync.lastSuccessAt) - Date.parse(picture.receivedAt) > STALE_AFTER_MS) return sync;
  if (["failed", "synchronizing", "connecting", "disconnected", "not_connected"].includes(sync.state)) return sync;
  const out = (state: AccountSync["state"], label: string, detail: string | null = null): AccountSync =>
    ({ state, label, lastSuccessAt: picture.receivedAt, current: state === "connected", detail });
  if (picture.paused) return out("paused", SYNC_LABEL.paused, "Paused in TradeAxis Connector. Figures are from the last synchronization.");
  if (health === "offline") return out("offline", SYNC_LABEL.offline, "The connector has not reported recently. MT5 or the PC may be closed.");
  if (health === "stale") return out("stale", SYNC_LABEL.stale, "No new message from the connector for more than 20 seconds.");
  if (!picture.terminalConnected) return out("stale", SYNC_LABEL.stale, "MT5 reports no connection to the broker.");
  return out("connected", "Live");
}
