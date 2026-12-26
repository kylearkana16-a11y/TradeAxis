"use server";

import { CONNECT_CODE, DESKTOP, parseDetected } from "@/lib/connector/protocol";
import { PERSONAL } from "@/lib/mode";
import { RecordError } from "@/server/dal/core";
import * as captures from "@/server/dal/captures";
import * as dal from "@/server/dal/connector";
import { installerInfo } from "@/server/installer";
import { requireUser } from "@/server/session";
import { limitUser } from "@/server/user-limits";
import { describeFailure, type Result } from "./results";

/**
 * P2J owner actions for MT5 connectors. The workspace always comes from the verified session; ids from the browser only select inside it.
 * None of these creates a trade: trades come from the connector's broker deals (src/server/dal/connector.ts).
 */

async function run<T>(name: string, work: (viewer: Awaited<ReturnType<typeof requireUser>>) => Promise<T>): Promise<Result<T>> {
  if (!PERSONAL) return { ok: false, code: "unavailable", error: "MT5 connections need the private workspace." };
  const viewer = await requireUser();
  try {
    return { ok: true, data: await work(viewer) };
  } catch (error) {
    return describeFailure(name, error);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (value: unknown) => {
  if (typeof value !== "string" || !UUID.test(value)) throw new RecordError("invalid", "This item no longer exists. Reload the page.");
  return value;
};

export async function loadConnectorsAction() {
  return run("load connectors", (viewer) => dal.listConnectorData(viewer));
}

/** Version, size and SHA-256 of the connector installer this server offers; null when it cannot vouch for one. */
export async function installerInfoAction() {
  return run("read the connector installer", () => installerInfo());
}

export async function createPairingAction() {
  return run("create pairing code", async (viewer) => {
    await limitUser(viewer, "authorize");
    return dal.createPairing(viewer);
  });
}

export async function approveDeviceAction(deviceId: string, zone: string) {
  return run("approve connector", (viewer) => dal.approveDevice(viewer, id(deviceId), typeof zone === "string" ? zone.slice(0, 64) : ""));
}

export async function revokeDeviceAction(deviceId: string) {
  return run("revoke connector", (viewer) => dal.revokeDevice(viewer, id(deviceId)));
}

export async function disconnectAccountAction(accountId: string) {
  return run("disconnect account", (viewer) => dal.disconnectAccount(viewer, id(accountId)));
}

export async function requestSyncAction(accountId: string) {
  return run("request sync", async (viewer) => {
    await limitUser(viewer, "authorize");
    return dal.requestSync(viewer, id(accountId));
  });
}

export async function liveAccountAction(accountId: string) {
  return run("load live account", async (viewer) => {
    await limitUser(viewer, "account");
    // P2J-R1: while Live MT5 Data is open it refreshes every 15 s; each refresh also publishes held screenshots in the owner's own
    // session (the only identity allowed to write Storage), so they appear within seconds instead of at the next page load.
    await captures.publishCaptures(viewer).catch((error: unknown) => describeFailure("publish screenshots", error));
    return dal.liveAccount(viewer, id(accountId));
  });
}

export async function resolveCandidateAction(accountId: string, position: string, decision: string, manualTradeId?: string) {
  return run("resolve match", (viewer) => {
    if (typeof position !== "string" || !/^\d{1,20}$/.test(position)) throw new RecordError("invalid", "This match no longer exists.");
    if (decision !== "separate" && decision !== "same") throw new RecordError("invalid", "Choose what to do with this match.");
    return dal.resolveCandidate(viewer, id(accountId), position, decision, decision === "same" ? id(manualTradeId) : undefined);
  });
}

/** P2J-R: the owner approves accounts a TradeAxis Connector detected. The link's accounts are parsed again; matches are found on the server. */
export async function authorizeDesktopAction(challenge: string, encoded: string, picks: unknown) {
  return run("authorize connector", async (viewer) => {
    await limitUser(viewer, "authorize");
    const detected = parseDetected(typeof encoded === "string" ? encoded : "");
    if ("error" in detected) throw new RecordError("invalid", detected.error);
    if (!Array.isArray(picks)) throw new RecordError("invalid", "Choose at least one account to connect.");
    const list = picks.slice(0, DESKTOP.maxAccounts).map((p: unknown) => {
      const pick = (typeof p === "object" && p !== null ? p : {}) as Record<string, unknown>;
      return { key: String(pick.key ?? "").slice(0, 160), accountId: id(pick.accountId), zone: String(pick.zone ?? "").slice(0, 64) };
    });
    return dal.authorizeDesktop(viewer, typeof challenge === "string" ? challenge : "", detected, list);
  });
}

/** P2J-R2: one short-lived connection code for the accounts the owner selected; it replaces any code still waiting. */
export async function createConnectCodeAction(picks: unknown) {
  return run("create connection code", async (viewer) => {
    await limitUser(viewer, "authorize");
    if (!Array.isArray(picks)) throw new RecordError("invalid", "Select at least one account.");
    // One more than allowed, so a longer list is refused instead of shortened.
    const list = picks.slice(0, CONNECT_CODE.maxAccounts + 1).map((p: unknown) => {
      const pick = (typeof p === "object" && p !== null ? p : {}) as Record<string, unknown>;
      return { accountId: id(pick.accountId), zone: String(pick.zone ?? "").slice(0, 64) };
    });
    return dal.createConnectCode(viewer, list);
  });
}

export async function cancelConnectCodeAction() {
  return run("cancel connection code", (viewer) => dal.cancelConnectCode(viewer));
}

/**
 * P2J-R1: per-account automatic screenshot settings. Switching capture on needs the owner's explicit consent (`consent`), recorded with its
 * time and audited; revoking stops future capture and upload for the account and keeps saved files.
 */
export async function setCaptureSettingsAction(accountId: string, settings: unknown) {
  return run("save screenshot settings", (viewer) => {
    const s = (settings && typeof settings === "object" ? settings : {}) as Record<string, unknown>;
    const flag = (v: unknown) => v === true;
    return captures.setCaptureSettings(viewer, id(accountId), { enabled: flag(s.enabled), entry: flag(s.entry), exit: flag(s.exit), consent: flag(s.consent) });
  });
}

export async function revokeCaptureConsentAction(accountId: string) {
  return run("revoke screenshot consent", (viewer) => captures.revokeCaptureConsent(viewer, id(accountId)));
}

/** P2J-R1: how many of this account's captures are in each stage (Pending upload, Pending publication, Published, Unavailable, Failed). */
export async function captureCountsAction(accountId: string) {
  return run("load screenshot status", (viewer) => captures.captureCounts(viewer, id(accountId)));
}
