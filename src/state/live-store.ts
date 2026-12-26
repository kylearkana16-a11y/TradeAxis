import { useCallback, useSyncExternalStore } from "react";
import { healthOf, liveSync, type LiveEvent, type LiveHealth, type LivePicture, type LiveVersions } from "@/lib/connector/live";
import { expand, type WireEvent } from "@/lib/connector/live-wire";
import type { AccountSync } from "@/lib/connector/state";
import type { Account } from "@/lib/domain/types";

/**
 * P2J-R1-R: the live pictures the open page received. Separate from the workspace store on purpose: a price that moves every second must
 * re-render only the components that show it (`useLive` of that account), never the charts, tables and totals built from saved records.
 */
export interface LiveEntry { picture: LivePicture; health: LiveHealth }

const entries = new Map<string, LiveEntry & { seenAt: number }>();
let captures = "";
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function put(picture: LivePicture, ageMs: number) {
  // The age counts from here on with this browser's clock, so a clock that differs from the server's cannot make old figures look new.
  entries.set(picture.accountId, { picture, seenAt: Date.now() - ageMs, health: healthOf(ageMs) });
}

/** Applies one stream message. Returns the versions it carried, if any. */
export function receive(message: WireEvent): LiveVersions | null {
  const event: LiveEvent | null = expand(message, (id) => entries.get(id)?.picture);
  if (!event) return null;
  if (event.type === "live") put(event.account, event.ageMs);
  else if (event.type === "gone") entries.delete(event.accountId);
  else {
    if (event.type === "start") for (const { ageMs, ...picture } of event.accounts) put(picture, ageMs);
    captures = event.versions.captures;
  }
  changed();
  return event.type === "start" || event.type === "versions" ? event.versions : null;
}

/** Re-judges every picture's age; components re-render only when an account turned stale or offline. */
export function age() {
  let any = false;
  for (const [id, entry] of entries) {
    const health = healthOf(Date.now() - entry.seenAt);
    if (health === entry.health) continue;
    entries.set(id, { ...entry, health });
    any = true;
  }
  if (any) changed();
}

/** True while every one of these accounts is confirmed by a live message, so the slow refresh can rest. */
export const allStreaming = (ids: readonly string[]) => ids.every((id) => entries.get(id)?.picture.streaming && entries.get(id)?.health === "live");

export const useLive = (accountId: string): LiveEntry | undefined =>
  useSyncExternalStore(subscribe, useCallback(() => entries.get(accountId), [accountId]), () => undefined);

/** Changes when a screenshot arrived for publication. */
export const useCaptureVersion = () => useSyncExternalStore(subscribe, () => captures, () => "");

/** The account's connection state as the page should show it now; undefined without a connector. */
export function useSync(account: Pick<Account, "id" | "connection">): AccountSync | undefined {
  const live = useLive(account.id);
  const sync = account.connection?.sync;
  return sync && liveSync(sync, live?.picture, live?.health);
}

/** The account with the balance, equity, margin and floating P&L of its live picture, when that is newer than the saved snapshot. */
export function useLiveAccount(account: Account): Account {
  const picture = useLive(account.id)?.picture;
  if (!picture || (account.observedAt && Date.parse(picture.receivedAt) < Date.parse(account.observedAt))) return account;
  const number = (v: string | null) => (v === null ? null : Number(v));
  const f = picture.figures;
  return {
    ...account, observedAt: picture.receivedAt, balance: Number(f.balance), equity: number(f.equity), margin: number(f.margin), floating: number(f.floatingPl),
  };
}
