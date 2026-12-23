"use server";

import { PERSONAL } from "@/lib/mode";
import { MANUAL_TRADE_KEYS } from "@/lib/trades/manual-trade";
import { RecordError } from "@/server/dal/core";
import * as dal from "@/server/dal/trading";
import { requireUser } from "@/server/session";
import { describeFailure, type Result } from "./results";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Same rules as the other actions: the verified session first, the workspace found on the server, ids only select inside it. */
async function run<T>(name: string, work: (viewer: Awaited<ReturnType<typeof requireUser>>) => Promise<T>): Promise<Result<T>> {
  if (!PERSONAL) return { ok: false, code: "unavailable", error: "Saving needs the private workspace." };
  const viewer = await requireUser();
  try {
    return { ok: true, data: await work(viewer) };
  } catch (error) {
    return describeFailure(name, error);
  }
}

const invalid = (error: string): never => {
  throw new RecordError("invalid", error);
};
const knownId = (id: unknown, what = "record"): string => (typeof id === "string" && UUID.test(id) ? id : invalid(`This ${what} no longer exists.`));
/** A strategy id, or null for Unassigned. */
const strategyOf = (id: unknown): string | null => (id === null || id === "" || id === undefined ? null : knownId(id, "strategy"));
const idList = (raw: unknown, what: string): string[] => (Array.isArray(raw) ? raw.map((id) => knownId(id, what)) : invalid("Choose from the list."));

/** Reads only the expected text fields of an untrusted object. Anything else in it, an owner or workspace id included, is ignored. */
function textFields<K extends string>(raw: unknown, keys: readonly K[]): Record<K, string> {
  const source = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return Object.fromEntries(keys.map((key) => [key, typeof source[key] === "string" ? (source[key] as string) : ""])) as Record<K, string>;
}

export async function loadTradingAction() {
  return run("load trading", (viewer) => dal.listTrading(viewer));
}

/** `id` is chosen by the form when it opens, so the same submission sent twice saves one trade. */
export async function createManualTradeAction(id: string, input: unknown, strategyId: unknown) {
  return run("create trade", (viewer) => dal.createManualTrade(viewer, knownId(id, "trade"), textFields(input, MANUAL_TRADE_KEYS), strategyOf(strategyId)));
}

export async function correctManualTradeAction(id: string, input: unknown) {
  return run("correct trade", (viewer) => dal.correctManualTrade(viewer, knownId(id, "trade"), textFields(input, MANUAL_TRADE_KEYS)));
}

export async function saveTradeRiskAction(id: string, input: unknown) {
  return run("save trade risk", (viewer) =>
    dal.saveTradeRisk(viewer, knownId(id, "trade"), textFields(input, ["initialRisk", "plannedRr", "plannedRisk", "plannedReward", "net"])),
  );
}

export async function setTradeStrategyAction(id: string, strategyId: unknown) {
  return run("set trade strategy", (viewer) => dal.setTradeStrategy(viewer, knownId(id, "trade"), strategyOf(strategyId)));
}

export async function removeTradeAction(id: string, phrase: string) {
  return run("remove trade", (viewer) => dal.removeTrade(viewer, knownId(id, "trade"), String(phrase)));
}

export async function saveJournalAction(tradeId: string, input: unknown) {
  return run("save journal", (viewer) => dal.saveJournal(viewer, knownId(tradeId, "trade"), textFields(input, ["notes", "lesson"])));
}

export async function saveStrategyAction(id: string, input: unknown, accountIds: unknown) {
  return run("save strategy", (viewer) => dal.saveStrategy(viewer, knownId(id, "strategy"), textFields(input, dal.STRATEGY_KEYS), idList(accountIds, "account")));
}

export async function setStrategyArchivedAction(id: string, archived: boolean) {
  return run("archive strategy", (viewer) => dal.setStrategyArchived(viewer, knownId(id, "strategy"), archived === true));
}

export async function assignAccountStrategiesAction(accountId: string, strategyIds: unknown) {
  return run("assign strategies", (viewer) => dal.assignAccountStrategies(viewer, knownId(accountId, "account"), idList(strategyIds, "strategy")));
}
