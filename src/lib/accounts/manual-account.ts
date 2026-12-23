import { DEMO_TODAY, isValidIsoDate } from "@/lib/dates";
import type { Account, CashGroup, CashRecord, CashStatus } from "@/lib/domain/types";
import { parseCents } from "@/lib/finance/money";
import { environmentOf, fromStageChoice, stageError, type StageChoice } from "./environment";

export const PROP_FEES = ["Evaluation fee", "Activation fee", "Reset fee", "Subscription fee", "Other prop fee"];
export const LIVE_FEES = ["Account setup fee", "Broker platform fee", "Other account expense"];

export interface ManualAccountInput {
  type: "prop" | "live";
  provider: string;
  name: string;
  login: string;
  server: string;
  date: string;
  stage: StageChoice;
  /** "real" or "demo". Absent means real. */
  environment?: string;
  /** Nominal allocation; prop accounts only. */
  size: string;
  /** Initial broker deposit; live accounts only. */
  deposit: string;
  /** Balance before the first recorded trade or transfer. Optional; live accounts only. */
  openingBalance?: string;
  feeType: string;
  fee: string;
}

type Result = { error: string } | { account: Account; records: CashRecord[] };

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((word) => word[0])
    .join("")
    .slice(0, 3)
    .toUpperCase();

/** Validates the setup form and builds an unconnected account plus the cash records it implies. */
export function buildManualAccount(input: ManualAccountInput, existing: readonly Account[], newId: (prefix: string) => string): Result {
  const { provider, name, login, server, date } = input;
  const prop = input.type === "prop";
  const fee = parseCents(input.fee, true);
  const deposit = prop ? 0 : parseCents(input.deposit, true);
  const size = prop ? parseCents(input.size) : null;
  const opening = prop || !input.openingBalance?.trim() ? null : parseCents(input.openingBalance);
  const openingValid = prop || !input.openingBalance?.trim() || opening !== null;
  const identified = provider && name && /^\d+$/.test(login) && server && isValidIsoDate(date);
  const feeTypeKnown = (prop ? PROP_FEES : LIVE_FEES).includes(input.feeType);
  if (!identified || !feeTypeKnown || fee === null || deposit === null || !openingValid || (prop && !size)) {
    return { error: "Complete account details and enter valid non-negative amounts (two decimals maximum)." };
  }
  if (existing.some((a) => a.login === login && a.server.toLowerCase() === server.toLowerCase())) {
    return { error: "A matching MT5 account number and server already exists." };
  }
  const stage = prop ? fromStageChoice(input.stage) : null;
  const environment = environmentOf(input.environment ?? "real");
  if ((prop && !stage) || !environment) return { error: "Choose a valid environment and stage." };
  const type = stage?.type ?? "Personal Live";
  const mismatch = stageError(type, stage?.stage ?? null, environment);
  if (mismatch) return { error: mismatch };
  if (environment === "demo" && (fee > 0 || deposit > 0)) {
    return { error: "A demo account holds virtual money only, so it takes no fee or deposit. Record a real cost as a general expense." };
  }

  const id = newId("manual");
  const record = (kind: string, group: CashGroup, cents: number, status: CashStatus): CashRecord => ({
    id: newId("M"),
    account: id,
    date,
    kind,
    group,
    amount: cents / 100,
    status,
    source: "Manual preview",
  });
  return {
    account: {
      id,
      name: provider,
      label: name,
      type,
      environment,
      stage: stage?.stage ?? null,
      status: "Created",
      size: size === null ? null : size / 100,
      equity: null,
      balance: null,
      code: prop ? initials(provider) : "MT5",
      login,
      broker: provider,
      server,
      platform: "MT5",
      observedAt: null,
      addedAt: DEMO_TODAY,
      openedOn: date,
      ...(opening !== null && { openingBalance: opening / 100 }),
    },
    records: [
      ...(fee > 0 ? [record(input.feeType, prop ? "expense" : "liveExpense", fee, "Paid")] : []),
      ...(deposit > 0 ? [record("Deposit", "transfer", deposit, "Settled")] : []),
    ],
  };
}
