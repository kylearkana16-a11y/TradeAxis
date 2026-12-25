import { describe, expect, test } from "vitest";
import { flowStage, targetStates, timeline, type ConnectPhase } from "@/lib/connector/connect-flow";
import type { DeviceState } from "@/lib/connector/state";
import { pageButtons } from "@/lib/pages";

const NOW = Date.parse("2026-12-26T10:00:00Z");
const EXPIRES = "2026-12-26T10:08:00Z";
const device = (over: Partial<DeviceState> = {}): DeviceState & { id: string } => ({
  id: "d1", status: "active", pairingExpiresAt: null, lastSeenAt: null, lastSuccessAt: null, lastError: null, terminalConnected: null, backfillDone: false, pausedAt: null, ...over,
});
const target = { accountId: "a1", deviceId: "d1" };
const phase = (d: (DeviceState & { id: string }) | undefined, now = NOW) => targetStates([target], d ? [d] : [], EXPIRES, now)[0].phase;
const at = "2026-12-26T09:59:00Z";

describe("Connect MT5 phases come from the server's record only", () => {
  test("each recorded fact moves the account one phase on", () => {
    expect(phase(device({ status: "pairing", pairingExpiresAt: EXPIRES }))).toBe("waiting");
    expect(phase(device())).toBe("detecting");
    expect(phase(device({ lastSeenAt: at }))).toBe("connecting");
    expect(phase(device({ lastSeenAt: at, lastSuccessAt: at }))).toBe("synchronizing");
    expect(phase(device({ lastSeenAt: at, lastSuccessAt: at, backfillDone: true }))).toBe("synchronized");
  });
  test("success is never shown without a complete, accepted synchronization, however long it takes", () => {
    const later = NOW + 3_600_000;
    for (const d of [device(), device({ lastSeenAt: at }), device({ lastSeenAt: at, lastSuccessAt: at })]) expect(phase(d, later)).not.toBe("synchronized");
    expect(phase(device({ lastSeenAt: at, lastSuccessAt: at, backfillDone: true, lastError: "Another currency" }))).toBe("failed");
  });
  test("expired, cancelled, revoked and paused", () => {
    expect(phase(undefined)).toBe("ended");
    expect(phase(undefined, NOW + 600_000)).toBe("expired");
    expect(phase(device({ status: "revoked" }))).toBe("ended");
    expect(phase(device({ pausedAt: at }))).toBe("paused");
    expect(targetStates([target], [device({ lastError: "Wrong server" })], EXPIRES, NOW)[0].detail).toBe("Wrong server");
  });
  test("the window's stage and steps follow the slowest account", () => {
    const states = (...phases: ConnectPhase[]) => phases.map((p) => ({ ...target, phase: p, detail: "" }));
    expect(flowStage(states("waiting", "waiting"))).toBe("waiting");
    expect(flowStage(states("synchronized", "detecting"))).toBe("authorized");
    expect(flowStage(states("synchronized", "synchronized"))).toBe("finished");
    expect(flowStage(states("synchronized", "ended"))).toBe("finished");
    expect(flowStage(states("expired", "expired"))).toBe("stopped");
    expect(timeline(states("synchronized", "detecting")).map((s) => s.status)).toEqual(["done", "done", "active", "todo", "todo"]);
    expect(timeline(states("synchronized")).every((s) => s.status === "done")).toBe(true);
    expect(timeline(states("waiting"))[0].status).toBe("active");
  });
});

describe("page buttons", () => {
  test("the current page, its neighbours and both ends are always there", () => {
    expect(pageButtons(0, 1)).toEqual([0]);
    expect(pageButtons(0, 6)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(pageButtons(0, 12)).toEqual([0, 1, 2, 3, null, 11]);
    expect(pageButtons(5, 12)).toEqual([0, null, 4, 5, 6, null, 11]);
    expect(pageButtons(11, 12)).toEqual([0, null, 8, 9, 10, 11]);
    for (let pages = 1; pages < 30; pages++) for (let p = 0; p < pages; p++) {
      const shown = pageButtons(p, pages);
      expect(shown).toContain(p);
      expect(shown.length).toBeLessThanOrEqual(7);
    }
  });
});
