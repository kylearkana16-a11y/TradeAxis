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
}
/** A device whose live messages are accepted without asking the database each time (rules: `receiveLive` in dal/connector.ts). */
export interface LiveDevice { workspaceId: string; accountId: string; login: string; serverKey: string; currency: string; zone: string }
interface Hub {
  boot: string;
  rooms: Map<string, Room>;
  devices: Map<string, { device: LiveDevice; at: number; checking: boolean }>;
  /** Counts `forgetDevices` calls, so a check that began before one is not kept. */
  epoch: number;
}

/** Open live streams per workspace: a few tabs; more are refused, and those pages use the slower refresh. */
export const MAX_STREAMS = 20;

// On `globalThis`: route handlers and server actions are separate bundles of one process and must share one hub.
const shared = globalThis as { tradeAxisLive?: Hub };
const hub = () => (shared.tradeAxisLive ??= { boot: randomUUID().slice(0, 8), rooms: new Map(), devices: new Map(), epoch: 0 });

export const trustedDevices = () => hub().devices;
export const deviceEpoch = () => hub().epoch;
/**
 * Every device is checked in the database again at its next live message. Called after the commit of anything that can end or change a
 * connection: revoke, disconnect, replace, archive, delete, edit.
 */
export function forgetDevices() {
  hub().epoch++;
  hub().devices.clear();
}

function room(workspaceId: string): Room {
  const { rooms } = hub();
  let found = rooms.get(workspaceId);
  if (!found) rooms.set(workspaceId, (found = { pictures: new Map(), listeners: new Set(), records: 0, captures: 0 }));
  return found;
}
const versions = (r: Room): LiveVersions => ({ records: `${hub().boot}:${r.records}`, captures: `${hub().boot}:${r.captures}` });
const send = (r: Room, event: LiveEvent) => {
  for (const listener of [...r.listeners]) listener(event);
};
const content = ({ figures, positions, orders }: LivePicture) => JSON.stringify([figures, positions, orders]);

/** Replaces an account's picture. `sentAt` (the connector's clock) orders messages: one older than the current picture is ignored. */
export function publishPicture(workspaceId: string, picture: Omit<LivePicture, "changedAt">, sentAt: number, now = Date.now()): boolean {
  const r = room(workspaceId);
  const old = r.pictures.get(picture.accountId);
  if (old && sentAt <= old.sentAt) return false;
  const next: LivePicture = { ...picture, digits: { ...old?.picture.digits, ...picture.digits }, changedAt: picture.receivedAt };
  if (old && content(old.picture) === content(next)) next.changedAt = old.picture.changedAt;
  // An ordinary synchronization between two live messages does not end the stream.
  if (old?.picture.streaming && now - old.at < STALE_AFTER_MS) next.streaming = true;
  r.pictures.set(picture.accountId, { picture: next, sentAt, at: now });
  send(r, { type: "live", account: next, ageMs: 0 });
  return true;
}

/** The pending orders of the current picture, for a message that says they did not change; null when unknown. */
export const ordersOf = (workspaceId: string, accountId: string) => room(workspaceId).pictures.get(accountId)?.picture.orders ?? null;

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
  r[what]++;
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
    stop: () => void r.listeners.delete(listener),
  };
}

/** Whether any page is open and visible. The connector reads and sends less often while nobody looks. */
export const watched = (workspaceId: string) => room(workspaceId).listeners.size > 0;
