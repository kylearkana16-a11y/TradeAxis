import { isProp, type Account, type AccountStatus } from "@/lib/domain/types";
import { DEMO_TODAY, isValidIsoDate } from "@/lib/dates";
import { parseCents } from "@/lib/finance/money";
import { initials } from "./manual-account";

export const ACCOUNT_STATUSES: AccountStatus[] = ["Active", "Breached", "Created"];
export const PROP_STAGES = ["Prop Evaluation", "Prop Funded"] as const;

export interface AccountEditInput {
  provider: string;
  label: string;
  login: string;
  server: string;
  status: string;
  /** Prop accounts only. */
  stage: string;
  size: string;
  /** Optional. Absent keeps the account's value, empty clears it. */
  openedOn?: string;
  openingBalance?: string;
}

/** Identity fields an owner may correct. Balance and equity are snapshots, and the prop or live type decides how records are counted. */
export type AccountEdit = Pick<Account, "name" | "broker" | "code" | "label" | "login" | "server" | "status" | "type" | "size"> &
  Pick<Account, "openedOn" | "openingBalance">;

export function buildAccountEdit(
  input: AccountEditInput,
  account: Account,
  existing: readonly Account[],
): { error: string } | { edit: AccountEdit } {
  const { provider, label, login, server } = input;
  const prop = isProp(account);
  const status = ACCOUNT_STATUSES.find((s) => s === input.status);
  const stage = PROP_STAGES.find((s) => s === input.stage);
  const size = prop ? parseCents(input.size) : null;
  if (!provider || !label || !server) return { error: "Enter the firm or broker, the account name and the server." };
  if (!/^\d+$/.test(login)) return { error: "The account number must contain digits only." };
  if (!status || (prop && !stage)) return { error: "Choose a valid status and stage." };
  if (prop && !size) return { error: "Account size must be a USD amount greater than zero, with two decimals maximum." };
  if (existing.some((a) => a.id !== account.id && a.login === login && a.server.toLowerCase() === server.toLowerCase())) {
    return { error: "A matching MT5 account number and server already exists." };
  }
  const { openedOn, openingBalance } = input;
  const opening = openingBalance ? parseCents(openingBalance) : null;
  if (openingBalance && opening === null) return { error: "Opening balance must be a USD amount, with two decimals maximum." };
  if (openedOn && (!isValidIsoDate(openedOn) || openedOn > DEMO_TODAY)) return { error: `The opening date must be valid and not after ${DEMO_TODAY}.` };
  const renamed = provider !== account.name;
  return {
    edit: {
      name: provider,
      broker: renamed && account.broker === account.name ? provider : account.broker,
      code: renamed && prop ? initials(provider) : account.code,
      label,
      login,
      server,
      status,
      type: prop && stage ? stage : account.type,
      size: prop && size ? size / 100 : account.size,
      ...(openedOn !== undefined && { openedOn: openedOn || null }),
      ...(openingBalance !== undefined && { openingBalance: opening === null ? null : opening / 100 }),
    },
  };
}
