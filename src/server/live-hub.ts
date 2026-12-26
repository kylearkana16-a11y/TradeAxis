import "server-only";
import { randomUUID } from "node:crypto";
import { STALE_AFTER_MS, type LiveEvent, type LivePicture, type LiveVersions } from "@/lib/connector/live";

/**
 * P2J-R1-R live hub: the newest live picture of every synchronized account in this server process, and the open pages that follow it. A
 * picture replaces the one before and never becomes history. P2K.7: `live-shared.ts` keeps the hubs of all server processes equal through
 * PostgreSQL; without it (database unreachable) this memory goes on alone.
 *
 * Workspaces never mix: every read, listener and write names the workspace that the server resolved from a session or a device token.
 */

type Listener = (event: LiveEvent) => void;
/** `version`: the shared row this entry was last compared with. `fed`: when another process last had something newer than this one. */
interface Entry { picture: LivePicture; sentAt: number; at: number; version?: string; fed: number }
interface Room {
  pictures: Map<string, Entry>;
  listeners: Set<Listener>;
  /** What pages compare: counted here until the shared counter is known. */
  records: string;
  captures: string;
  /** The shared counter of connection changes, once known. */
  connections: string | null;
  /** When this workspace's connections last changed (`Hub.count`), so a check that began before is not kept. */
  forgotten: number;
  usedAt: number;
}
/** A device whose live messages are accepted without asking the database each time (rules: `receiveLive` in dal/connector.ts). */
/** `connections`: the shared counter of connection changes that the check was based on. */
export interface LiveDevice { connections: string; workspaceId: string; accountId: string; login: string; serverKey: string; currency: string; zone: string }
/** `put`: the last message written for the other processes. `elsewhere`, `watched`: whether pages were open then, there or anywhere. */
export interface TrustedDevice { device: LiveDevice; at: number; checking: boolean; put?: { at: number; content: string; elsewhere: boolean; watched: boolean } }
interface Hub {
  boot: string;
  rooms: Map<string, Room>;
  devices: Map<string, TrustedDevice>;
  /** Counts every change, for all rooms: a room that was removed and made again never repeats a version. */
  count: number;
  sweptAt: number;
}

/** Open live streams per workspace: a few tabs; more are refused, and those pages use the slower refresh. */
export const MAX_STREAMS = 20;
/** Open live streams of this whole process: a last stop far above normal use. */
export const MAX_PROCESS_STREAMS = 2_000;
/** After this long without a message an earlier clock is accepted: the PC's clock was corrected. The same rule is in `app.live_put`. */
export const CLOCK_CHANGED_MS = 60_000;
/** Symbols whose price digits one account's picture keeps: more than one message can hold open positions and orders for. */
export const MAX_DIGITS = 1_000;
/** Without a message, an open page or a change for this long, a workspace leaves this memory; the saved copy stays in the database. */
export const IDLE_ROOM_MS = 30 * 60_000;
const SWEEP_MS = 60_000;

// On `globalThis`: route handlers and server actions are separate bundles of one process and must share one hub.
const shared = globalThis as { tradeAxisLive?: Hub };
const hub = () => (shared.tradeAxisLive ??= { boot: randomUUID().slice(0, 8), rooms: new Map(), devices: new Map(), count: 0, sweptAt: 0 });

export const trustedDevices = () => hub().devices;
export const changeCount = () => hub().count;
/** Whether a connection of this workspace ended or changed after `count`. */
export const changedSince = (workspaceId: string, count: number) => (hub().rooms.get(workspaceId)?.forgotten ?? 0) > count;
/**
 * Every device of the workspace is checked in the database again at its next live message; other workspaces are not touched. Called after the commit of anything that can end or change a
 * connection: revoke, disconnect, replace, archive, delete, edit.
 */
export function forgetDevices(workspaceId: string) {
  const { devices } = hub();
  room(workspaceId).forgotten = ++hub().count;
  for (const [hash, entry] of devices) if (entry.device.workspaceId === workspaceId) devices.delete(hash);
}

function room(workspaceId: string, now = Date.now()): Room {
  const { rooms, count } = hub();
  sweep(now, workspaceId);
  let found = rooms.get(workspaceId);
  if (!found) rooms.set(workspaceId, (found = { pictures: new Map(), listeners: new Set(), records: `${hub().boot}:${count}`, captures: `${hub().boot}:${count}`, connections: null, forgotten: 0, usedAt: now }));
  found.usedAt = now;
  return found;
}
/** Removes what nobody used for `IDLE_ROOM_MS`, at most once a minute, but never the workspace asked for now. */
function sweep(now: number, asked: string) {
  const h = hub();
  if (now - h.sweptAt < SWEEP_MS) return;
  h.sweptAt = now;
  for (const [id, r] of h.rooms) if (id !== asked && !r.listeners.size && now - r.usedAt > IDLE_ROOM_MS) h.rooms.delete(id);
  for (const [hash, entry] of h.devices) if (now - entry.at > IDLE_ROOM_MS) h.devices.delete(hash);
}
export const roomCount = () => hub().rooms.size;

/** The digits of the symbols shown now, then as many earlier ones as fit: a symbol that comes back is not reported again by the connector. */
function digitsOf(old: LivePicture | undefined, next: Pick<LivePicture, "positions" | "orders" | "digits">): Record<string, number> {
  const all = { ...old?.digits, ...next.digits };
  const symbols = Object.keys(all);
  if (symbols.length <= MAX_DIGITS) return all;
  const shown = new Set([...next.positions, ...next.orders].map((x) => x.symbol).filter((s) => Object.hasOwn(all, s)));
  const kept = [...shown, ...symbols.reverse().filter((s) => !shown.has(s))].slice(0, MAX_DIGITS);
  return Object.fromEntries(kept.reverse().map((s) => [s, all[s]]));
}
const versions = (r: Room): LiveVersions => ({ records: r.records, captures: r.captures });
const send = (r: Room, event: LiveEvent) => {
  for (const listener of [...r.listeners]) listener(event);
};
export const content = ({ figures, positions, orders }: Pick<LivePicture, "figures" | "positions" | "orders">) => JSON.stringify([figures, positions, orders]);

const follows = (old: Entry, sentAt: number, now: number) => sentAt > old.sentAt || (now - old.at > CLOCK_CHANGED_MS && sentAt !== old.sentAt);

/** Replaces an account's picture. `sentAt` (the connector's clock) orders messages: one older than the current picture is ignored. */
export function publishPicture(workspaceId: string, picture: Omit<LivePicture, "changedAt">, sentAt: number, now = Date.now()): boolean {
  const r = room(workspaceId, now);
  const old = r.pictures.get(picture.accountId);
  if (old && !follows(old, sentAt, now)) return false;
  const next: LivePicture = { ...picture, digits: digitsOf(old?.picture, picture), changedAt: picture.receivedAt };
  if (old && content(old.picture) === content(next)) next.changedAt = old.picture.changedAt;
  // An ordinary synchronization between two live messages does not end the stream.
  if (old?.picture.streaming && now - old.at < STALE_AFTER_MS) next.streaming = true;
  r.pictures.set(picture.accountId, { picture: next, sentAt, at: now, version: old?.version, fed: old?.fed ?? 0 });
  send(r, { type: "live", account: next, ageMs: 0 });
  return true;
}

/** The pending orders of the current picture, for a message that says they did not change; null when unknown. */
export const ordersOf = (workspaceId: string, accountId: string) => hub().rooms.get(workspaceId)?.pictures.get(accountId)?.picture.orders ?? null;

/** The owner paused or resumed the account in the connector. */
export function setPicturePaused(workspaceId: string, accountId: string, paused: boolean) {
  const r = room(workspaceId);
  const old = r.pictures.get(accountId);
  if (!old || old.picture.paused === paused) return;
  old.picture = { ...old.picture, paused };
  send(r, { type: "live", account: old.picture, ageMs: Date.now() - old.at });
}

/** A disconnected or removed account has no live picture. */
export function dropPicture(workspaceId: string, accountId: string) {
  const r = room(workspaceId);
  if (r.pictures.delete(accountId)) send(r, { type: "gone", accountId });
}

/** Saved records changed (deals, trades, balance) or a screenshot arrived: open pages reload them once. `version`: the shared counter. */
export function announce(workspaceId: string, what: "records" | "captures", version?: string) {
  const r = room(workspaceId);
  const next = version ?? `${hub().boot}:${++hub().count}`;
  if (r[what] === next) return;
  r[what] = next;
  send(r, { type: "versions", versions: versions(r) });
}

/* ---------------- P2K.7: what the other processes know (`live-shared.ts`) ---------------- */

export interface SharedPicture { accountId: string; version: string; sentAt: number; ageMs: number; digits: Record<string, number>; picture: Omit<LivePicture, "digits"> | null }
export interface SharedRoom { records: string; captures: string; connections: string; pictures: SharedPicture[] }

/** The shared version of every picture this process holds of these workspaces. */
export function knownVersions(workspaceIds: Iterable<string>): Record<string, string> {
  const known: Record<string, string> = {};
  for (const id of workspaceIds) for (const [accountId, e] of hub().rooms.get(id)?.pictures ?? []) if (e.version) known[accountId] = e.version;
  return known;
}

/** The database keeps JSON in an order of its own; pictures are compared as text, so they get the order of `pictureOf` back. */
const ordered = (p: SharedPicture["picture"] & object, digits: Record<string, number>): LivePicture => ({
  accountId: p.accountId, receivedAt: p.receivedAt, changedAt: p.changedAt, streaming: p.streaming, terminalConnected: p.terminalConnected, paused: p.paused,
  figures: {
    balance: p.figures.balance, equity: p.figures.equity, floatingPl: p.figures.floatingPl, margin: p.figures.margin, freeMargin: p.figures.freeMargin,
    marginLevel: p.figures.marginLevel, credit: p.figures.credit,
  },
  positions: p.positions.map((x) => ({
    ticket: x.ticket, symbol: x.symbol, direction: x.direction, volume: x.volume, openPrice: x.openPrice, openedAt: x.openedAt, currentPrice: x.currentPrice,
    stopLoss: x.stopLoss, takeProfit: x.takeProfit, profit: x.profit, swap: x.swap,
  })),
  orders: p.orders.map((x) => ({
    ticket: x.ticket, symbol: x.symbol, type: x.type, volume: x.volume, price: x.price, stopLoss: x.stopLoss, takeProfit: x.takeProfit, placedAt: x.placedAt, expiresAt: x.expiresAt,
  })),
  digits,
});

/** Takes over what the other processes received. The connector's own order of messages decides, wherever each one arrived. */
export function applyShared(workspaceId: string, shared: SharedRoom, now = Date.now()) {
  const r = room(workspaceId, now);
  if (r.connections !== null && r.connections !== shared.connections) forgetDevices(workspaceId);
  r.connections = shared.connections;
  for (const s of shared.pictures) {
    const old = r.pictures.get(s.accountId);
    if (!s.picture) {
      if (r.pictures.delete(s.accountId)) send(r, { type: "gone", accountId: s.accountId });
      continue;
    }
    const at = now - s.ageMs;
    if (old && s.sentAt !== old.sentAt && !follows(old, s.sentAt, now)) {
      old.version = s.version;
      continue;
    }
    const picture = ordered(s.picture, digitsOf(old?.picture, { ...s.picture, digits: s.digits }));
    const same = old !== undefined && s.sentAt === old.sentAt;
    r.pictures.set(s.accountId, { picture, sentAt: s.sentAt, at: same ? old.at : at, version: s.version, fed: same ? old.fed : now });
    if (!same || JSON.stringify(ordered(old.picture, old.picture.digits)) !== JSON.stringify(picture)) send(r, { type: "live", account: picture, ageMs: Math.max(0, s.ageMs) });
  }
  if (r.records === shared.records && r.captures === shared.captures) return;
  Object.assign(r, { records: shared.records, captures: shared.captures });
  send(r, { type: "versions", versions: versions(r) });
}

/** The shared row that now holds the message sent at `sentAt`, and digits reported to another process. */
export function noteShared(workspaceId: string, accountId: string, sentAt: number, version: string, digits: Record<string, number> | null) {
  const e = hub().rooms.get(workspaceId)?.pictures.get(accountId);
  if (!e || e.sentAt !== sentAt) return;
  e.version = version;
  if (digits) e.picture = { ...e.picture, digits: { ...digits, ...e.picture.digits } };
}

/** True while another process receives an account of this workspace, alone or in turns with this one. */
export function fedElsewhere(workspaceId: string, now = Date.now()): boolean {
  const pictures = [...(hub().rooms.get(workspaceId)?.pictures.values() ?? [])];
  return pictures.some((e) => now - e.at < 30_000 && now - e.fed < 30_000);
}

/** Follows a workspace; `start` holds what is known now. Returns null when too many streams are open. */
export function follow(workspaceId: string, listener: Listener): { start: LiveEvent; stop: () => void } | null {
  const r = room(workspaceId);
  if (r.listeners.size >= MAX_STREAMS || streamCount() >= MAX_PROCESS_STREAMS) return null;
  r.listeners.add(listener);
  const now = Date.now();
  return {
    start: { type: "start", accounts: [...r.pictures.values()].map(({ picture, at }) => ({ ...picture, ageMs: now - at })), versions: versions(r) },
    stop: () => {
      r.listeners.delete(listener);
      r.usedAt = Date.now();
    },
  };
}

export const streamCount = () => [...hub().rooms.values()].reduce((n, r) => n + r.listeners.size, 0);

/** Whether any page is open and visible. The connector reads and sends less often while nobody looks. */
export const watched = (workspaceId: string) => (hub().rooms.get(workspaceId)?.listeners.size ?? 0) > 0;
