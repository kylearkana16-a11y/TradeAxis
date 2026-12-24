import { isValidIsoDate } from "@/lib/dates";
import { isCurrency, type CurrencyCode } from "@/lib/finance/currency";
import type { Account, AccountConnectionState, AccountEnvironment, AccountStage, AccountStatus, AccountType } from "@/lib/domain/types";
import { environmentOf, FREE_TRIAL, stageError } from "./environment";
import { ACCOUNT_STATUSES } from "./edit-account";
import { initials } from "./manual-account";

/**
 * What the account and prop firm forms send to the server, as typed. The server validates it again here and never trusts the browser's
 * check. Amounts stay text from the form to the database, so no floating-point value ever touches money.
 */
export interface AccountFields {
  type: string;
  provider: string;
  label: string;
  login: string;
  server: string;
  status: string;
  /** Nominal allocation, prop accounts only. Never personal capital. */
  size: string;
  openedOn: string;
  openingBalance: string;
  /** "real" or "demo". Absent means real, the column's default. */
  environment?: string;
  /** "Free Trial" or empty. */
  stage?: string;
  /** ISO 4217 denomination. Empty keeps the saved one (USD for a new account). */
  currency?: string;
}

/** Validated values, ready for the `accounts` columns. Amounts are exact decimal text with two places. */
export interface AccountValues {
  type: AccountType;
  providerName: string;
  label: string;
  login: string;
  server: string;
  serverKey: string;
  status: AccountStatus;
  size: string | null;
  openedOn: string | null;
  openingBalance: string | null;
  environment: AccountEnvironment;
  stage: AccountStage | null;
  /** Null: not sent, so a new account is USD and an existing one keeps its currency. */
  currency: CurrencyCode | null;
}

export interface FirmFields {
  name: string;
  code: string;
}

export interface FirmValues {
  name: string;
  nameKey: string;
  code: string;
}

export const ACCOUNT_TYPES: AccountType[] = ["Prop Evaluation", "Prop Funded", "Personal Live"];
const NAME_MAX = 80;
const SERVER_MAX = 120;

/** Collapses spaces, so "Alpha  Capital" and "alpha capital" are one firm. */
export const tidy = (text: string) => text.trim().replace(/\s+/g, " ");
export const firmKey = (name: string) => tidy(name).toLowerCase();
export const serverKey = (server: string) => tidy(server).toLowerCase();

/**
 * Exact decimal text with two places, or null when the text is not a non-negative amount of at most 18 whole digits and two decimals
 * (the `numeric(20, 2)` columns). Works on the characters only.
 */
export function exactMoney(value: string): string | null {
  const match = /^(\d{1,18})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const whole = match[1].replace(/^0+(?=\d)/, "");
  return `${whole}.${(match[2] ?? "").padEnd(2, "0")}`;
}

const isPositive = (money: string) => /[1-9]/.test(money);

/** Reads one text field from an untrusted object. */
const read = (raw: unknown, key: string) => {
  const value = raw && typeof raw === "object" ? (raw as Record<string, unknown>)[key] : undefined;
  return typeof value === "string" ? value : "";
};

/** Validates an account form on the server. `today` is the reporting day in Asia/Manila. */
export function parseAccountFields(raw: unknown, today: string): { error: string } | { value: AccountValues } {
  const type = ACCOUNT_TYPES.find((t) => t === read(raw, "type"));
  const status = ACCOUNT_STATUSES.find((s) => s === read(raw, "status"));
  const providerName = tidy(read(raw, "provider"));
  const label = tidy(read(raw, "label"));
  const login = read(raw, "login").trim();
  const server = tidy(read(raw, "server"));
  if (!type || !status) return { error: "Choose a valid account type, stage and status." };
  if (!providerName || !label || !server) return { error: "Enter the firm or broker, the account name and the server." };
  if (providerName.length > NAME_MAX || label.length > NAME_MAX || server.length > SERVER_MAX) {
    return { error: `Names have at most ${NAME_MAX} characters and the server at most ${SERVER_MAX}.` };
  }
  if (!/^\d{1,20}$/.test(login)) return { error: "The account number must contain digits only." };

  const prop = type !== "Personal Live";
  const size = prop ? exactMoney(read(raw, "size")) : null;
  if (prop && (!size || !isPositive(size))) return { error: "Account size must be an amount greater than zero, with two decimals maximum." };

  const openingText = read(raw, "openingBalance").trim();
  const openingBalance = openingText ? exactMoney(openingText) : null;
  if (openingText && !openingBalance) return { error: "Opening balance must be an amount, with two decimals maximum." };

  const currencyText = read(raw, "currency").trim();
  if (currencyText && !isCurrency(currencyText)) return { error: "Choose a supported account currency." };

  const openedText = read(raw, "openedOn").trim();
  if (openedText && (!isValidIsoDate(openedText) || openedText > today)) return { error: `The opening date must be valid and not after ${today}.` };

  const environmentText = read(raw, "environment");
  const environment = environmentText ? environmentOf(environmentText) : "real";
  const stageText = read(raw, "stage");
  const stage = stageText === FREE_TRIAL ? FREE_TRIAL : null;
  if (!environment || (stageText && !stage)) return { error: "Choose a valid environment and stage." };
  const mismatch = stageError(type, stage, environment);
  if (mismatch) return { error: mismatch };

  return {
    value: {
      type,
      providerName,
      label,
      login,
      server,
      serverKey: serverKey(server),
      status,
      size,
      openedOn: openedText || null,
      openingBalance,
      environment,
      stage,
      currency: isCurrency(currencyText) ? currencyText : null,
    },
  };
}

/** Validates a prop firm form on the server. An empty code becomes the firm's initials. */
export function parseFirmFields(raw: unknown): { error: string } | { value: FirmValues } {
  const name = tidy(read(raw, "name"));
  const code = tidy(read(raw, "code")).toUpperCase();
  if (!name) return { error: "Enter the prop firm name." };
  if (name.length > NAME_MAX) return { error: `The firm name has at most ${NAME_MAX} characters.` };
  if (code && !/^[A-Z0-9]{1,3}$/.test(code)) return { error: "The short code has at most 3 letters or digits." };
  return { value: { name, nameKey: firmKey(name), code: code || initials(name) } };
}

/** An account as the server returns it. Amounts are exact decimal text; the UI's numbers are made from them only for display. */
export interface AccountRecord {
  id: string;
  propFirmId: string | null;
  providerName: string;
  broker: string;
  label: string;
  code: string;
  type: AccountType;
  status: AccountStatus;
  size: string | null;
  login: string;
  server: string;
  platform: "MT5";
  openedOn: string | null;
  openingBalance: string | null;
  createdOn: string;
  archivedOn: string | null;
  environment: AccountEnvironment;
  stage: AccountStage | null;
  /** ISO 4217 denomination. */
  currency: string;
  /** Manual setup only; nothing is synchronized yet. */
  connection: AccountConnectionState | null;
  /** The newest recorded balance snapshot, when one exists. None is ever made up; P2J records them from the broker. */
  snapshot?: AccountSnapshotRecord;
}

/** A recorded balance snapshot. Equity is absent when the source did not report it. */
export interface AccountSnapshotRecord {
  observedAt: string;
  balance: string;
  equity: string | null;
  margin?: string | null;
  freeMargin?: string | null;
  /** P2J: ACCOUNT_PROFIT reported by MT5 through the connector. */
  floatingPl?: string | null;
  /** "import": printed in an MT5 report and checked at import (equity = balance + floating P/L, no credit). */
  source?: "manual" | "import" | "sync";
}

export interface FirmRecord {
  id: string;
  name: string;
  code: string;
}

/**
 * The UI's account. Balance and equity come only from the newest recorded snapshot; without one they stay unknown. A missing opening
 * balance stays missing, never zero.
 */
export function toAccount(record: AccountRecord): Account {
  return {
    id: record.id,
    firmId: record.propFirmId,
    name: record.providerName,
    label: record.label,
    type: record.type,
    status: record.status,
    size: record.size === null ? null : Number(record.size),
    equity: record.snapshot?.equity == null ? null : Number(record.snapshot.equity),
    balance: record.snapshot ? Number(record.snapshot.balance) : null,
    code: record.code,
    login: record.login,
    broker: record.broker,
    server: record.server,
    platform: record.platform,
    observedAt: record.snapshot?.observedAt ?? null,
    margin: record.snapshot?.margin == null ? null : Number(record.snapshot.margin),
    // MT5's floating P/L: only an import snapshot was checked to hold equity = balance + floating P/L. Otherwise unknown, never derived.
    // P2J: a sync snapshot carries MT5's own ACCOUNT_PROFIT.
    floating:
      record.snapshot?.source === "sync"
        ? record.snapshot.floatingPl == null ? null : Number(record.snapshot.floatingPl)
        : record.snapshot?.source === "import" && record.snapshot.equity != null
          ? Math.round((Number(record.snapshot.equity) - Number(record.snapshot.balance)) * 100) / 100
          : null,
    openedOn: record.openedOn,
    openingBalance: record.openingBalance === null ? null : Number(record.openingBalance),
    addedAt: record.createdOn,
    ...(record.archivedOn && { archivedAt: record.archivedOn }),
    environment: record.environment,
    stage: record.stage,
    connection: record.connection,
    currency: record.currency,
  };
}
