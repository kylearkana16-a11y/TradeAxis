"use server";

import { PERSONAL } from "@/lib/mode";
import { MANUAL_TRADE_KEYS } from "@/lib/trades/manual-trade";
import { publishCaptures } from "@/server/dal/captures";
import { RecordError } from "@/server/dal/core";
import * as dal from "@/server/dal/trading";
import { requireUser } from "@/server/session";
import { limitUser } from "@/server/user-limits";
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
  return run("load trading", async (viewer) => {
    await limitUser(viewer, "records");
    await publishCaptures(viewer).catch(() => undefined);
    return dal.listTrading(viewer);
  });
}

/*
 * P2F-R: TradeAxis creates no trade by hand. There is no action that inserts a trade: trades come only from authorized broker
 * synchronization (P2J) or supported broker CSV imports (P2I), each with its own validated ingestion path.
 */

/** Corrects an existing historical manual trade. A trade that does not exist is refused, never created. */
export async function correctManualTradeAction(id: string, input: unknown) {
  return run("correct trade", (viewer) => dal.correctManualTrade(viewer, knownId(id, "trade"), textFields(input, MANUAL_TRADE_KEYS)));
}

/** The audited net correction of an imported or synchronized trade. */
export async function correctTradeNetAction(id: string, net: unknown) {
  return run("correct trade net", (viewer) => dal.correctTradeNet(viewer, knownId(id, "trade"), typeof net === "string" ? net : ""));
}

export async function removeTradeAction(id: string, phrase: string) {
  return run("remove trade", (viewer) => dal.removeTrade(viewer, knownId(id, "trade"), String(phrase)));
}

const JOURNAL_KEYS = ["notes", "lesson", "improvements", "initialRisk", "plannedRr", "plannedRisk", "plannedReward"] as const;

/** One Save Journal: strategy, notes, lessons, improvements and risk annotations together. Execution fields are not accepted. */
export async function saveJournalEntryAction(tradeId: string, input: unknown, strategyId: unknown) {
  return run("save journal", (viewer) =>
    dal.saveJournalEntry(viewer, knownId(tradeId, "trade"), { ...textFields(input, JOURNAL_KEYS), strategyId: strategyOf(strategyId) }),
  );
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
