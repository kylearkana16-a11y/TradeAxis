import "server-only";
import { randomUUID } from "node:crypto";
import { STALE_AFTER_MS, type LiveEvent, type LivePicture, type LiveVersions } from "@/lib/connector/live";

/**
 * P2J-R1-R live hub: the newest live picture of every synchronized account, in this server process only, and the open pages that follow
 * it. A picture replaces the one before; none is written to the database, so prices moving every second cost no database write and never
 * become history. The database keeps its own slower copy (sync messages), which pages use before the first picture, after a restart, and
 * wherever several server processes do not share this memory (public hosting: reviewed with P2K).
 *
 * Workspaces never mix: every read, listener and write names the workspace that the server resolved from a session or a device token.
 */

type Listener = (event: LiveEvent) => void;
interface Room {
  pictures: Map<string, { picture: LivePicture; sentAt: number; at: number }>;
  listeners: Set<Listener>;
  records: number;
  captures: number;
  /** When this workspace's connections last changed (`Hub.count`), so a check that began before is not kept. */
  forgotten: number;
  usedAt: number;
}
/** A device whose live messages are accepted without asking the database each time (rules: `receiveLive` in dal/connector.ts). */
export interface LiveDevice { workspaceId: string; accountId: string; login: string; serverKey: string; currency: string; zone: string }
interface Hub {
  boot: string;
  rooms: Map<string, Room>;
  devices: Map<string, { device: LiveDevice; at: number; checking: boolean }>;
  /** Counts every change, for all rooms: a room that was removed and made again never repeats a version. */
  count: number;
  sweptAt: number;
}

/** Open live streams per workspace: a few tabs; more are refused, and those pages use the slower refresh. */
export const MAX_STREAMS = 20;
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
  if (!found) rooms.set(workspaceId, (found = { pictures: new Map(), listeners: new Set(), records: count, captures: count, forgotten: 0, usedAt: now }));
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
const versions = (r: Room): LiveVersions => ({ records: `${hub().boot}:${r.records}`, captures: `${hub().boot}:${r.captures}` });
const send = (r: Room, event: LiveEvent) => {
  for (const listener of [...r.listeners]) listener(event);
};
const content = ({ figures, positions, orders }: LivePicture) => JSON.stringify([figures, positions, orders]);

/** Replaces an account's picture. `sentAt` (the connector's clock) orders messages: one older than the current picture is ignored. */
export function publishPicture(workspaceId: string, picture: Omit<LivePicture, "changedAt">, sentAt: number, now = Date.now()): boolean {
  const r = room(workspaceId, now);
  const old = r.pictures.get(picture.accountId);
  if (old && sentAt <= old.sentAt) return false;
  const next: LivePicture = { ...picture, digits: digitsOf(old?.picture, picture), changedAt: picture.receivedAt };
  if (old && content(old.picture) === content(next)) next.changedAt = old.picture.changedAt;
  // An ordinary synchronization between two live messages does not end the stream.
  if (old?.picture.streaming && now - old.at < STALE_AFTER_MS) next.streaming = true;
  r.pictures.set(picture.accountId, { picture: next, sentAt, at: now });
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

/** Saved records changed (deals, trades, balance) or a screenshot arrived: open pages reload them once. */
export function announce(workspaceId: string, what: "records" | "captures") {
  const r = room(workspaceId);
  r[what] = ++hub().count;
  send(r, { type: "versions", versions: versions(r) });
}

/** Follows a workspace; `start` holds what is known now. Returns null when too many streams are open. */
export function follow(workspaceId: string, listener: Listener): { start: LiveEvent; stop: () => void } | null {
  const r = room(workspaceId);
  if (r.listeners.size >= MAX_STREAMS) return null;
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

/** Whether any page is open and visible. The connector reads and sends less often while nobody looks. */
export const watched = (workspaceId: string) => (hub().rooms.get(workspaceId)?.listeners.size ?? 0) > 0;
