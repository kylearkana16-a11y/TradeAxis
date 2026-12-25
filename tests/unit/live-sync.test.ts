import { afterEach, describe, expect, test, vi } from "vitest";
import { healthOf, liveSync, STALE_AFTER_MS, type LiveEvent, type LivePicture } from "@/lib/connector/live";
import { OFFLINE_AFTER_MS, type AccountSync } from "@/lib/connector/state";
import { announce, dropPicture, follow, MAX_STREAMS, publishPicture, setPicturePaused, watched } from "@/server/live-hub";
import { age, allStreaming, receive } from "@/state/live-store";

/* P2J-R1-R: the live hub, the page's live store and the state rules. Synthetic values only. */

const T0 = Date.parse("2026-12-24T10:00:00.000Z");
const picture = (over: Partial<LivePicture> = {}, floating = "10.00"): LivePicture => ({
  accountId: "a", receivedAt: new Date(T0).toISOString(), changedAt: new Date(T0).toISOString(), streaming: true, terminalConnected: true, paused: false,
  figures: { balance: "50000.00", equity: "50010.00", floatingPl: floating, margin: "0.00", freeMargin: "50010.00", marginLevel: null, credit: "0.00" },
  positions: [], orders: [], digits: {}, ...over,
});
const saved = (over: Partial<AccountSync> = {}): AccountSync => ({ state: "connected", label: "Connected", lastSuccessAt: new Date(T0).toISOString(), current: true, detail: null, ...over });
const events = (workspace: string) => {
  const seen: LiveEvent[] = [];
  const followed = follow(workspace, (e) => seen.push(e))!;
  return { seen, ...followed };
};
afterEach(() => vi.useRealTimers());

describe("live hub", () => {
  test("a page gets the newest picture at once and every newer one; an older message never replaces it", () => {
    publishPicture("w1", picture(), T0, T0);
    const page = events("w1");
    expect(page.start).toMatchObject({ type: "start", accounts: [{ accountId: "a", figures: { floatingPl: "10.00" } }] });
    expect(publishPicture("w1", picture({}, "-5.00"), T0 + 1000, T0 + 1000)).toBe(true);
    expect(publishPicture("w1", picture({}, "99.00"), T0 + 500, T0 + 1200)).toBe(false);
    expect(page.seen).toHaveLength(1);
    expect(page.seen[0]).toMatchObject({ type: "live", account: { figures: { floatingPl: "-5.00" } } });
    page.stop();
    publishPicture("w1", picture({}, "1.00"), T0 + 2000, T0 + 2000);
    expect(page.seen).toHaveLength(1);
  });

  test("workspaces and accounts are separate: no event, picture or watcher crosses", () => {
    const mine = events("w2");
    const other = events("w3");
    publishPicture("w2", picture({ accountId: "a" }), T0, T0);
    publishPicture("w2", picture({ accountId: "b" }), T0, T0);
    announce("w2", "records");
    expect(mine.seen).toHaveLength(3);
    expect(other.seen).toHaveLength(0);
    dropPicture("w2", "a");
    const later = events("w2");
    expect((later.start as { accounts: LivePicture[] }).accounts.map((p) => p.accountId)).toEqual(["b"]);
    mine.stop();
    later.stop();
    expect(watched("w2")).toBe(false);
    expect(watched("w3")).toBe(true);
    other.stop();
  });

  test("an unchanged message confirms the account without moving the time of the last change", () => {
    const at = (ms: number) => new Date(T0 + ms).toISOString();
    publishPicture("w4", picture(), T0, T0);
    publishPicture("w4", picture({ receivedAt: at(5000) }), T0 + 5000, T0 + 5000);
    let start = events("w4");
    expect((start.start as { accounts: LivePicture[] }).accounts[0]).toMatchObject({ receivedAt: at(5000), changedAt: at(0) });
    start.stop();
    publishPicture("w4", picture({ receivedAt: at(6000) }, "11.00"), T0 + 6000, T0 + 6000);
    start = events("w4");
    expect((start.start as { accounts: LivePicture[] }).accounts[0]).toMatchObject({ changedAt: at(6000) });
    start.stop();
  });

  test("pause marks the picture; streams are bounded; versions change only when records do", () => {
    publishPicture("w5", picture(), T0, T0);
    const page = events("w5");
    setPicturePaused("w5", "a", true);
    setPicturePaused("w5", "a", true);
    expect(page.seen).toHaveLength(1);
    expect(page.seen[0]).toMatchObject({ type: "live", account: { paused: true } });
    const before = (page.start as { versions: { records: string } }).versions.records;
    announce("w5", "records");
    expect(page.seen[1]).toMatchObject({ type: "versions" });
    expect((page.seen[1] as { versions: { records: string } }).versions.records).not.toBe(before);
    const more = Array.from({ length: MAX_STREAMS }, () => follow("w5", () => {}));
    expect(more.filter((m) => m === null)).toHaveLength(1);
    more.forEach((m) => m?.stop());
    page.stop();
  });

  test("a synchronization between live messages does not end the stream; alone it never starts one", () => {
    publishPicture("w6", picture({ streaming: false }), T0, T0);
    const page = events("w6");
    expect((page.start as { accounts: LivePicture[] }).accounts[0].streaming).toBe(false);
    publishPicture("w6", picture(), T0 + 1000, T0 + 1000);
    publishPicture("w6", picture({ streaming: false }), T0 + 2000, T0 + 2000);
    expect(page.seen.at(-1)).toMatchObject({ account: { streaming: true } });
    publishPicture("w6", picture({ streaming: false }), T0 + 60_000, T0 + 60_000);
    expect(page.seen.at(-1)).toMatchObject({ account: { streaming: false } });
    page.stop();
  });
});

describe("Live, Paused, Stale and Offline", () => {
  test("Live needs a recent message from a terminal connected to its broker", () => {
    expect(healthOf(0)).toBe("live");
    expect(healthOf(STALE_AFTER_MS + 1)).toBe("stale");
    expect(healthOf(OFFLINE_AFTER_MS + 1)).toBe("offline");
    expect(liveSync(saved(), picture(), "live")).toMatchObject({ label: "Live", current: true });
    expect(liveSync(saved(), picture({ terminalConnected: false }), "live")).toMatchObject({ label: "Stale", current: false });
    expect(liveSync(saved(), picture(), "stale")).toMatchObject({ label: "Stale", current: false });
    expect(liveSync(saved(), picture(), "offline")).toMatchObject({ label: "Offline", current: false });
    expect(liveSync(saved(), picture({ terminalConnected: false }), "offline")).toMatchObject({ label: "Offline", current: false });
    expect(liveSync(saved(), picture({ paused: true }), "live")).toMatchObject({ label: "Paused", current: false });
  });

  test("a synchronization saved a moment after the last message does not hide that the stream went stale", () => {
    const sync = saved({ lastSuccessAt: new Date(T0 + 1500).toISOString() });
    expect(liveSync(sync, picture(), "stale").label).toBe("Stale");
  });

  test("the saved state counts without a stream, for older connectors, and when a synchronization fails", () => {
    expect(liveSync(saved(), undefined, undefined).label).toBe("Connected");
    expect(liveSync(saved(), picture({ streaming: false }), "stale").label).toBe("Connected");
    expect(liveSync(saved({ state: "failed", label: "Sync failed", current: false }), picture(), "live").label).toBe("Sync failed");
    expect(liveSync(saved({ state: "offline", label: "Offline", current: false }), picture(), "live").label).toBe("Live");
    const elsewhere = saved({ lastSuccessAt: new Date(T0 + STALE_AFTER_MS + 1000).toISOString() });
    expect(liveSync(elsewhere, picture(), "stale").label).toBe("Connected");
  });

  test("the page ages pictures with its own clock and drops a disconnected account", () => {
    vi.useFakeTimers({ now: T0 + 86_400_000 }); // this browser's clock is a day ahead of the server's
    receive({ type: "start", accounts: [{ ...picture(), ageMs: 1000 }], versions: { records: "x:0", captures: "x:0" } });
    expect(allStreaming(["a"])).toBe(true);
    vi.advanceTimersByTime(STALE_AFTER_MS);
    age();
    expect(allStreaming(["a"])).toBe(false);
    receive({ type: "live", account: picture(), ageMs: 0 });
    expect(allStreaming(["a"])).toBe(true);
    expect(allStreaming(["a", "b"])).toBe(false);
    receive({ type: "gone", accountId: "a" });
    expect(allStreaming(["a"])).toBe(false);
  });
});
