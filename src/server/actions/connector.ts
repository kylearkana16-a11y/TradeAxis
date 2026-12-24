"use server";

import { PERSONAL } from "@/lib/mode";
import { RecordError } from "@/server/dal/core";
import * as dal from "@/server/dal/connector";
import { requireUser } from "@/server/session";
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

export async function createPairingAction() {
  return run("create pairing code", (viewer) => dal.createPairing(viewer));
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
  return run("request sync", (viewer) => dal.requestSync(viewer, id(accountId)));
}

export async function liveAccountAction(accountId: string) {
  return run("load live account", (viewer) => dal.liveAccount(viewer, id(accountId)));
}

export async function resolveCandidateAction(accountId: string, position: string, decision: string, manualTradeId?: string) {
  return run("resolve match", (viewer) => {
    if (typeof position !== "string" || !/^\d{1,20}$/.test(position)) throw new RecordError("invalid", "This match no longer exists.");
    if (decision !== "separate" && decision !== "same") throw new RecordError("invalid", "Choose what to do with this match.");
    return dal.resolveCandidate(viewer, id(accountId), position, decision, decision === "same" ? id(manualTradeId) : undefined);
  });
}
