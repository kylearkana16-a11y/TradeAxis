import type { Strategy } from "@/lib/domain/types";
import type { TradeRiskInput } from "@/lib/finance/r-multiple";
import type { ManualTradeInput } from "@/lib/trades/manual-trade";
import type { Result } from "@/server/actions/results";
import {
  assignAccountStrategiesAction,
  correctManualTradeAction,
  createManualTradeAction,
  removeTradeAction,
  saveJournalAction,
  saveStrategyAction,
  saveTradeRiskAction,
  setStrategyArchivedAction,
  setTradeStrategyAction,
} from "@/server/actions/trading";
import { callServer } from "./saved-records";
import { dropSavedTrade, putSavedAssignments, putSavedJournal, putSavedStrategy, putSavedTrade } from "./workspace-store";

/**
 * Personal mode (P2F): every trading change is saved on the server first. The page changes only after the server's answer, with the
 * saved version, so nothing is shown as saved that was not.
 */
async function saved<T>(call: () => Promise<Result<T>>, put: (data: T) => void): Promise<Result<T>> {
  const result = await callServer(call);
  if (result.ok) put(result.data);
  return result;
}

/** A random id chosen when a form opens: the same submission sent twice saves one record. */
export const formId = () => crypto.randomUUID();

export const createTrade = (id: string, input: ManualTradeInput, strategyId: string | null) =>
  saved(() => createManualTradeAction(id, input, strategyId), (d) => putSavedTrade(d.trade));

export const correctTrade = (id: string, input: ManualTradeInput) => saved(() => correctManualTradeAction(id, input), (d) => putSavedTrade(d.trade));

export const removeSavedTrade = (id: string, phrase: string) => saved(() => removeTradeAction(id, phrase), (d) => dropSavedTrade(d.id));

export const saveRisk = (id: string, input: TradeRiskInput) => saved(() => saveTradeRiskAction(id, input), (d) => putSavedTrade(d.trade));

export const saveAttribution = (id: string, strategyId: string | null) =>
  saved(() => setTradeStrategyAction(id, strategyId), (d) => putSavedTrade(d.trade));

export const saveNotes = (tradeId: string, notes: string, lesson: string) =>
  saved(() => saveJournalAction(tradeId, { notes, lesson }), (d) => putSavedJournal(d.tradeId, d.entry));

export const saveStrategyRecord = (strategy: Strategy, accountIds: string[]) =>
  saved(() => saveStrategyAction(strategy.id, strategy, accountIds), (d) => putSavedStrategy(d.strategy, d.assignments));

export const archiveStrategy = (id: string, archived: boolean) => saved(() => setStrategyArchivedAction(id, archived), (d) => putSavedStrategy(d.strategy));

export const savePlans = (accountId: string, strategyIds: string[]) =>
  saved(() => assignAccountStrategiesAction(accountId, strategyIds), (d) => putSavedAssignments(d.assignments));
