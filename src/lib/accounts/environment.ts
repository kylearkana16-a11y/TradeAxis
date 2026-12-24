import type { Account, AccountEnvironment, AccountStage, AccountType } from "@/lib/domain/types";

/**
 * Demo or real, and the Free Trial stage of an evaluation. One rule set for the forms, the server and the database check
 * `accounts_stage_check`: a Free Trial is a demo Prop Evaluation.
 */
export const ENVIRONMENTS: readonly (readonly [AccountEnvironment, string])[] = [
  ["real", "Real"],
  ["demo", "Demo"],
];
export const FREE_TRIAL: AccountStage = "Free Trial";

/** Stages a prop account form offers. "Free Trial" is saved as a Prop Evaluation with the Free Trial stage. */
export const STAGE_CHOICES = ["Prop Evaluation", "Free Trial", "Prop Funded"] as const;
export type StageChoice = (typeof STAGE_CHOICES)[number];

export const stageChoiceOf = (account: Pick<Account, "type" | "stage">): string => account.stage ?? account.type;

/** The stored type and stage of a stage choice, or null when the choice is unknown. */
export function fromStageChoice(choice: string): { type: Exclude<AccountType, "Personal Live">; stage: AccountStage | null } | null {
  if (choice === FREE_TRIAL) return { type: "Prop Evaluation", stage: FREE_TRIAL };
  if (choice === "Prop Evaluation" || choice === "Prop Funded") return { type: choice, stage: null };
  return null;
}

export const environmentOf = (text: string): AccountEnvironment | null => ENVIRONMENTS.find(([value]) => value === text)?.[0] ?? null;

/** The error of an impossible combination, or null. */
export function stageError(type: AccountType, stage: AccountStage | null, environment: AccountEnvironment): string | null {
  if (stage === FREE_TRIAL && (type !== "Prop Evaluation" || environment !== "demo")) return "A Free Trial is a demo evaluation account. Choose Demo.";
  return null;
}

/** Demo results never count in real portfolio totals. Accounts without a classification (the synthetic preview) are real. */
export const isDemo = (account: Pick<Account, "environment">) => account.environment === "demo";

/**
 * Broker connection state, separate from the account's lifecycle status. Only a real synchronization that succeeded sets
 * `lastSuccessAt`; until then a manually registered account is "Manual / Not connected", whatever its lifecycle status.
 */
export function connectionLabel(account: Pick<Account, "connection">): { label: string; synced: boolean; current?: boolean; at?: string | null } {
  const connection = account.connection;
  // P2J: the connector's real state. Figures are current only while Connected; otherwise they are as of the last accepted message.
  const sync = connection?.sync;
  if (sync && sync.state !== "not_connected") return { label: sync.label, synced: sync.lastSuccessAt !== null, current: sync.current, at: sync.lastSuccessAt };
  if (connection?.lastSuccessAt && connection.status !== "revoked" && connection.status !== "never") {
    const label = { current: "Synchronized", delayed: "Sync delayed", error: "Sync error" }[connection.status];
    if (label) return { label, synced: true };
  }
  return { label: connection?.method === "manual" ? "Manual / Not connected" : "Not connected", synced: false };
}
