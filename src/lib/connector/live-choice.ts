import type { Account } from "@/lib/domain/types";

/** Accounts the compact live section can show: active and with an MT5 connector, also when it is offline or paused now. */
export const liveChoices = <T extends Pick<Account, "id" | "archivedAt" | "connection">>(accounts: readonly T[]): T[] =>
  accounts.filter((a) => !a.archivedAt && a.connection?.sync !== undefined && a.connection.sync.state !== "not_connected");

/**
 * The account shown: the owner's choice while the page's filters still allow it, else the first allowed one. Never picked by connection
 * state, so an account going offline does not hand its place to another.
 */
export const liveChoice = <T extends { id: string }>(choices: readonly T[], chosen: string): T | undefined => choices.find((a) => a.id === chosen) ?? choices[0];
