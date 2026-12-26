"use client";

import { useEffect, useRef } from "react";
import type { WireEvent } from "@/lib/connector/live-wire";
import { loadSyncedRecordsAction } from "@/server/actions/live";
import { age, allStreaming, receive } from "@/state/live-store";
import { putSaved, putSavedTrades, useWorkspace } from "@/state/workspace-store";

/**
 * Without a stream, saved records are asked for this often; with one, which announces every change of them, only as a safety net (P2K.7),
 * unless an account is still loading its history. Never while the tab is hidden.
 */
const REFRESH_MS = 15_000;
const SAFETY_MS = 60_000;
/** Exponential, and spread out: after a server restart the open pages do not all come back in the same moment. */
const RETRY_MS = [1_000, 2_000, 5_000, 10_000, 30_000];
const spread = (ms: number) => ms * (0.75 + Math.random() / 2);

/**
 * P2J-R1-R: one live connection per visible tab, for every synchronized account and every page. Live pictures go to the live store. When
 * the server announces new broker deals, accounts and trades are loaded once, so a closed trade appears in Journal, calendars and
 * analytics by itself. Nothing is open while the tab is hidden or no account has a connector. Renders nothing.
 */
export function LiveStream() {
  const { accounts } = useWorkspace();
  const ids = accounts.filter((a) => a.connection?.sync && !["not_connected", "disconnected"].includes(a.connection.sync.state)).map((a) => a.id).sort().join(",");

  const shown = useRef("");
  /** An account that is connecting or loading its history: its progress is saved without an announcement. */
  const loading = useRef(false);
  useEffect(() => {
    loading.current = accounts.some((a) => ids.split(",").includes(a.id) && ["connecting", "synchronizing"].includes(a.connection?.sync?.state ?? ""));
    shown.current = JSON.stringify(accounts.filter((a) => ids.split(",").includes(a.id)).map((a) => [a.id, a.balance]));
  }, [accounts, ids]);

  useEffect(() => {
    if (!ids) return;
    const list = ids.split(",");
    let source: EventSource | null = null;
    let up = false;
    let retry: number | undefined;
    let failures = 0;
    let records: string | null = null;
    let loadedAt = Date.now();
    let busy = false;
    let again = false;
    let ended = false;

    // One request at a time; an announcement during it is followed by exactly one more.
    async function load(trades: boolean) {
      if (busy) {
        again ||= trades;
        return;
      }
      busy = true;
      loadedAt = Date.now();
      const result = await loadSyncedRecordsAction(trades).catch(() => null);
      busy = false;
      if (ended) return;
      if (result?.ok) {
        const before = shown.current;
        const now = JSON.stringify(result.data.accounts.accounts.filter((a) => list.includes(a.id)).map((a) => [a.id, a.snapshot ? Number(a.snapshot.balance) : null]));
        putSaved(result.data.accounts);
        if (result.data.trades) putSavedTrades(result.data.trades);
        // A balance that moved without an announcement (it was made before this page connected) also means new trades.
        if (now !== before && !trades) again = true;
      } else if (trades) {
        // Still owed: the slow refresh below asks again.
        records = null;
      }
      if (again) {
        again = false;
        void load(true);
      }
    }

    function open() {
      window.clearTimeout(retry);
      if (source || document.visibilityState !== "visible") return;
      const stream = (source = new EventSource("/api/live"));
      let first = true;
      stream.onmessage = (message: MessageEvent<string>) => {
        const versions = receive(JSON.parse(message.data) as WireEvent);
        failures = 0;
        up = true;
        if (!versions) return;
        // The page's own load is the baseline of the first stream; after a gap (hidden tab, restart) the version says what was missed.
        const missed = records === null ? !first : versions.records !== records;
        first = false;
        records = versions.records;
        if (missed) void load(true);
      };
      stream.onerror = () => {
        stream.close();
        if (source === stream) {
          source = null;
          up = false;
        }
        window.clearTimeout(retry);
        if (!ended) retry = window.setTimeout(open, spread(RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]));
      };
    }
    function shut() {
      window.clearTimeout(retry);
      source?.close();
      source = null;
      up = false;
    }
    const visibility = () => {
      if (document.visibilityState !== "visible") return shut();
      failures = 0;
      open();
    };

    open();
    document.addEventListener("visibilitychange", visibility);
    const clock = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      age();
      if (Date.now() - loadedAt >= (up && (allStreaming(list) || !loading.current) ? SAFETY_MS : REFRESH_MS)) void load(records === null && source !== null);
    }, 1_000);
    return () => {
      ended = true;
      shut();
      window.clearInterval(clock);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [ids]);
  return null;
}
