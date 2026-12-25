import type { DeviceState } from "./state";

/**
 * P2J-R2: what the Connect MT5 window shows after a connection code was made. Every phase is read from what the server recorded for the
 * account's device row (code redeemed, first message, first accepted synchronization, history complete, refusal). Nothing advances by time.
 */
export type ConnectPhase = "waiting" | "detecting" | "connecting" | "synchronizing" | "synchronized" | "paused" | "failed" | "expired" | "ended";

export interface ConnectTarget { accountId: string; deviceId: string }
export interface TargetState extends ConnectTarget { phase: ConnectPhase; detail: string }

const PHASE_TEXT: Record<Exclude<ConnectPhase, "failed">, string> = {
  waiting: "Waiting for the code in TradeAxis Connector.",
  detecting: "Authorized. Open this account in MT5, then click Sync This Account in the connector.",
  connecting: "MT5 account found. Connecting.",
  synchronizing: "Loading the account history from MT5.",
  synchronized: "Synchronized. TradeAxis received this account from MT5.",
  paused: "Paused in TradeAxis Connector. Resume it there to continue.",
  expired: "The code expired before it was used.",
  ended: "The code was cancelled or replaced, or the connector was disconnected.",
};

export const PHASE_LABEL: Record<ConnectPhase, string> = {
  waiting: "Waiting for connector",
  detecting: "Waiting for MT5",
  connecting: "Connecting",
  synchronizing: "Synchronizing",
  synchronized: "Synchronized",
  paused: "Paused",
  failed: "Failed",
  expired: "Expired",
  ended: "Cancelled",
};

function phaseOf(device: DeviceState | undefined, expiresAt: number, now: number): ConnectPhase {
  if (!device) return now >= expiresAt ? "expired" : "ended"; // an unused code disappears when it expires, is cancelled or replaced
  if (device.status === "revoked") return "ended";
  if (device.status === "pairing") return now >= expiresAt ? "expired" : "waiting";
  if (device.lastError) return "failed";
  if (device.pausedAt) return "paused";
  if (!device.lastSeenAt) return "detecting";
  if (!device.lastSuccessAt) return "connecting";
  return device.backfillDone ? "synchronized" : "synchronizing";
}

export function targetStates(targets: readonly ConnectTarget[], devices: readonly (DeviceState & { id: string })[], expiresAt: string, now = Date.now()): TargetState[] {
  const end = Date.parse(expiresAt);
  return targets.map((target) => {
    const device = devices.find((d) => d.id === target.deviceId);
    const phase = phaseOf(device, end, now);
    return { ...target, phase, detail: phase === "failed" ? device!.lastError! : PHASE_TEXT[phase] };
  });
}

export type FlowStage = "waiting" | "authorized" | "finished" | "stopped";

/** The window's own state: the code is still needed, the connector is working, everything is synchronized, or nothing will come any more. */
export function flowStage(states: readonly TargetState[]): FlowStage {
  const gone = (s: TargetState) => s.phase === "expired" || s.phase === "ended";
  if (states.every(gone)) return "stopped";
  if (states.some((s) => s.phase === "waiting")) return "waiting";
  const open = states.filter((s) => !gone(s));
  return open.every((s) => s.phase === "synchronized") ? "finished" : "authorized";
}

export type TimelineStatus = "done" | "active" | "todo";

/** The steps every account goes through, for the progress list. A step is done when at least the server says so for all accounts still connected. */
export function timeline(states: readonly TargetState[]): { label: string; status: TimelineStatus }[] {
  const order: Record<ConnectPhase, number> = { waiting: 0, expired: 0, ended: 0, detecting: 2, paused: 2, failed: 3, connecting: 3, synchronizing: 4, synchronized: 5 };
  const reached = Math.min(...states.map((s) => order[s.phase]));
  return ["Waiting for connector", "Verifying authorization", "Detecting MT5 account", "Connecting", "Synchronizing"].map((label, i) => ({
    label, status: i < reached ? "done" : i === reached ? "active" : "todo",
  }));
}
