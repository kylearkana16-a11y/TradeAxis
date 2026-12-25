/**
 * P2J connection states, derived from what the server actually received. Connected is shown only after verified communication: an accepted
 * message within the offline threshold while the terminal reports its own broker link. Nothing here is ever set by the browser.
 */

export type SyncState = "not_connected" | "connecting" | "synchronizing" | "connected" | "paused" | "offline" | "stale" | "failed" | "disconnected";

export const SYNC_LABEL: Record<SyncState, string> = {
  not_connected: "Not connected",
  connecting: "Connecting",
  synchronizing: "Synchronizing",
  connected: "Connected",
  paused: "Paused",
  offline: "Offline",
  stale: "Stale",
  failed: "Sync failed",
  disconnected: "Disconnected",
};

/** No accepted message for this long = offline (the connector sends a heartbeat every 60 s). */
export const OFFLINE_AFTER_MS = 3 * 60_000;

export interface DeviceState {
  status: "pairing" | "pending" | "active" | "revoked";
  pairingExpiresAt: string | null;
  lastSeenAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  terminalConnected: boolean | null;
  backfillDone: boolean;
  /** P2J-R1: when the owner paused this account in TradeAxis Connector; null when not paused. */
  pausedAt?: string | null;
}

export interface AccountSync {
  state: SyncState;
  label: string;
  /** Time of the last accepted message from the connector; null when none. */
  lastSuccessAt: string | null;
  /** Figures are current only in the Connected state; anything else shows them as of `lastSuccessAt`. */
  current: boolean;
  detail: string | null;
}

const ms = (iso: string | null) => (iso ? Date.parse(iso) : null);

/** The state of one account from its devices (all of them, revoked included). */
export function accountSync(devices: readonly DeviceState[], now = Date.now()): AccountSync {
  const out = (state: SyncState, lastSuccessAt: string | null, detail: string | null = null): AccountSync => ({
    state, label: SYNC_LABEL[state], lastSuccessAt, current: state === "connected", detail,
  });
  const active = devices.find((d) => d.status === "active");
  const last = devices.map((d) => d.lastSuccessAt).filter((v): v is string => v !== null).sort().at(-1) ?? null;
  if (active) {
    const seen = ms(active.lastSeenAt);
    // P2J-R1: a pause the connector reported. Nothing is sent while paused, so the figures are the last synchronized ones, never live.
    if (active.pausedAt) return out("paused", last, `Paused in TradeAxis Connector since ${syncTime(active.pausedAt)}. Figures are from the last synchronization.`);
    if (active.lastError) return out("failed", last, active.lastError);
    if (seen === null) return out(active.lastSuccessAt ? "offline" : "connecting", last, active.lastSuccessAt ? null : "Waiting for the connector's first message.");
    if (now - seen > OFFLINE_AFTER_MS) return out("offline", last, "The connector has not reported recently. MT5 or the PC may be closed.");
    if (!active.backfillDone) return out("synchronizing", last, "Loading the account history.");
    if (active.terminalConnected === false) return out("stale", last, "MT5 reports no connection to the broker.");
    return out("connected", last);
  }
  const waiting = devices.some((d) => d.status === "pending" || (d.status === "pairing" && (ms(d.pairingExpiresAt) ?? 0) > now));
  if (waiting) return out("connecting", last, "Waiting for the connector to pair and for your approval.");
  if (devices.some((d) => d.status === "revoked")) return out("disconnected", last);
  return out("not_connected", null);
}

const SYNC_TIME = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** A sync time as the pages show it, in the reporting zone (Asia/Manila), the same on the server and in the browser. */
export const syncTime = (iso: string | null) => (iso ? `${SYNC_TIME.format(new Date(iso))} (Manila)` : "never");
