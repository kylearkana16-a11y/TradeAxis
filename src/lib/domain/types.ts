import type { AccountSync } from "@/lib/connector/state";
export type AccountType = "Prop Funded" | "Prop Evaluation" | "Personal Live";
export type AccountStatus = "Active" | "Breached" | "Created";
export type AccountEnvironment = "real" | "demo";
export type AccountStage = "Free Trial";
/** Environment filter of trading views. "real" is the default; cash flow always counts real accounts only. */
export type EnvironmentScope = "real" | "demo" | "all";

/** Broker connection of a saved account. Separate from the lifecycle status; set only by the server. */
export interface AccountConnectionState {
  method: "manual" | "file" | "agent";
  status: "never" | "current" | "delayed" | "error" | "revoked";
  /** Last synchronization that succeeded. Null until a real one has. */
  lastSuccessAt: string | null;
  /** P2J: state derived on the server from the connector's real messages (src/lib/connector/state.ts). */
  sync?: AccountSync;
  /** P2J: the broker server time zone the owner confirmed when approving a connector; null before any approval. */
  brokerTimezone?: string | null;
  /** P2J-R1: automatic screenshot settings of this account (all off until explicit consent) and the connector's component status. */
  capture?: { enabled: boolean; entry: boolean; exit: boolean; consentAt: string | null; revokedAt: string | null; status: string | null };
}

export interface Account {
  id: string;
  /** Prop firm or broker display name. */
  name: string;
  /** Saved prop firm of a personal workspace. Absent in the demo, which groups firms by name. */
  firmId?: string | null;
  label: string;
  type: AccountType;
  status: AccountStatus;
  /** Nominal allocation in the account's currency. Never personal capital. */
  size: number | null;
  equity: number | null;
  balance: number | null;
  /** Short code shown in the firm icon. */
  code: string;
  login: string;
  broker: string;
  server: string;
  platform: "MT5";
  observedAt: string | null;
  /** P2I-R2: broker margin in use at the latest snapshot; absent or null when no snapshot reported it. */
  margin?: number | null;
  /** P2I-R2: MT5-reported floating P&L of the latest snapshot. Absent (sample data): equity minus balance. Null: unknown. */
  floating?: number | null;
  /** First day the account's capital was available. Absent: its first recorded trade or transfer. */
  openedOn?: string | null;
  /** Balance in USD before the first recorded trade or transfer. Used when there is no balance snapshot. */
  openingBalance?: number | null;
  /** Date the owner added the account. Absent on synthetic fixtures. */
  addedAt?: string;
  /** Date the owner archived the account. Its history still counts; it only leaves the lists used for new work. */
  archivedAt?: string;
  /** Demo or real. Absent on synthetic fixtures, which count as real. Demo results stay out of real portfolio totals. */
  environment?: AccountEnvironment;
  /** Evaluation stage. "Free Trial" is a demo Prop Evaluation. */
  stage?: AccountStage | null;
  /** Saved accounts only. */
  connection?: AccountConnectionState | null;
  /** Denomination (ISO 4217) of its trades, risk, size and balances. Absent means USD. Never changed by the reporting currency. */
  currency?: string;
}

/** Origin of a trade. Only Manual entry exists today; CSV and Sync are reserved for P2I and P2J. */
export type TradeSource = "Manual" | "CSV" | "Sync";

export interface Trade {
  id: string;
  date: string;
  account: string;
  symbol: string;
  /** Strategy recorded at source; owners may re-attribute it (see TradeAttribution). */
  strategyId: string | null;
  direction: "Buy" | "Sell";
  /** Realized net P&L in USD, after `fees`. */
  net: number;
  /** Null when the imported file supplied no execution costs. */
  fees: number | null;
  /** Broker ticket of a CSV-imported trade, unique per account. Absent on synthetic fixtures. */
  ticket?: string;
  /** UTC instants. `date` stays the closing day in Asia/Manila. */
  openedAt?: string;
  closedAt?: string;
  /** IANA time zone the source used before conversion to UTC, or `MT5/NewYork+7` (P2I broker convention). Never passed to Intl. */
  sourceTimezone?: string;
  entryPrice?: number;
  exitPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  lots?: number;
  pips?: number;
  /** Parts of `fees`, as costs above zero. A negative swap is interest received. */
  commission?: number;
  swap?: number;
  /** Execution fees other than commission and swap, as a cost above zero. Part of `fees`. */
  otherFees?: number;
  /** Saved trades only (personal workspace). Absent on synthetic fixtures and browser imports. */
  source?: TradeSource;
  /** Owner-entered USD risk at entry, above zero. Missing risk means realized R is N/A. */
  initialRisk?: number | null;
  /** Owner-entered planned reward per 1 of risk, e.g. 2 for 1:2. A plan only; averaged, never summed. */
  plannedRr?: number | null;
  /** Planned USD amounts behind the ratio. They never replace the initial risk or the actual result. */
  plannedRisk?: number | null;
  plannedReward?: number | null;
  /**
   * P2J: "mt5" when `initialRisk` (and the plan, when the target was known) is the money MT5 calculated to the original stop at entry.
   * The owner's own annotation is then kept apart in `annotation` and never replaces the broker value.
   */
  riskSource?: "mt5";
  annotation?: TradeRisk;
  /** Result of the source record, when the owner corrected `net`. */
  recordedNet?: number;
  /** Currency of the money fields (P2G-R). Absent: the reporting currency. A trade that could not be converted keeps its own. */
  currency?: string;
  /** How its money fields were converted to the reporting currency, when they were. */
  fx?: Conversion;
  /** The trade as recorded, in its account's currency, when it was converted. Realized R always uses it. */
  native?: Trade;
}

export interface TradeRisk {
  initialRisk: number | null;
  plannedRr: number | null;
  plannedRisk?: number | null;
  plannedReward?: number | null;
  /** Owner's correction of the net realized P&L, after costs. Absent: the recorded result counts. */
  net?: number | null;
}

/** Trade id -> owner-entered risk. */
export type TradeRisks = Record<string, TradeRisk>;

/**
 * Cash groups are deliberately distinct from trading P&L:
 * - expense / payout / refund: settled prop business cash
 * - pending: payout not yet received, excluded from every received total
 * - transfer: personal broker deposits and withdrawals
 * - liveExpense: costs of a personal live account, excluding execution fees
 * - overhead / overheadRefund: paid general operating expenses and their refunds; no account needed
 * - payable: general expense not paid yet, excluded from every paid total
 */
export type CashGroup =
  | "expense" | "payout" | "refund" | "pending" | "transfer" | "liveExpense" | "overhead" | "overheadRefund" | "payable";
export type CashStatus = "Paid" | "Received" | "Pending" | "Settled" | "Unpaid";

/** The owner's own review of an expense. Never a tax statement. */
export type Deductibility = "unreviewed" | "potential" | "partial" | "non";
export type Recurrence = "month" | "quarter" | "year";

/** Image or PDF: a data URL in the demo, a private file (`fileId`, empty `data`) in a personal workspace. */
export interface EvidenceFile {
  name: string;
  mime: string;
  data: string;
  fileId?: string;
  size?: number;
}

export interface CashRecord {
  id: string;
  date: string;
  /** Empty for a general record without a linked account. */
  account: string;
  /** Type of an account record, or category of a general one. */
  kind: string;
  group: CashGroup;
  /** Unsigned amount; the sign comes from `group` and `kind`. */
  amount: number;
  /** ISO currency code; absent means USD. Account records are always USD. */
  currency?: string;
  description?: string;
  recurring?: Recurrence;
  deductibility?: Deductibility;
  receipt?: EvidenceFile;
  status: CashStatus;
  /** "Manual" is a record saved on the server; "Manual preview" one of a demo visit. */
  source: "Synthetic" | "Manual preview" | "Manual";
  reference?: string;
  /** Original pending date of a payout that was settled later. */
  pendingSince?: string;
  /** Confirmed deductible part of a partially deductible expense, in its own currency. Absent: not quantified yet. */
  deductibleAmount?: number;
  /** Pending payout this received cash (or its reversal) belongs to. Shown, never edited, as a record of its own. */
  receiptOf?: string;
  /** Receipt that this negative received payout reverses: money returned after it was received. */
  reversalOf?: string;
  /** Shown from a receipt or its reversal, not a stored record: it is reviewed and reversed on its payout, never edited or deleted. */
  derived?: true;
  /** Requested amount of a partially received pending payout; `amount` is then the outstanding balance. */
  requested?: number;
  /** Saved rate locked when the record was saved (P2G-R). Only valid for its own currency pair and day. */
  fxRateId?: string;
  /** How the amount was converted to the reporting currency, or why it could not be (status "missing"). */
  fx?: Conversion;
  /** The record as saved, in its own currency, when it was converted. Forms always edit this one. */
  native?: CashRecord;
}

/** P2G-R: 1 unit of `base` = `rate` units of `quote` on `date`. Never changed: a correction is a new rate naming the one it replaces. */
export interface ExchangeRate {
  id: string;
  base: string;
  quote: string;
  date: string;
  /** Exact decimal text with 10 decimals. */
  rate: string;
  source: string;
  reference?: string;
  /** The rate this one corrects, and why. */
  supersedes?: string;
  reason?: string;
  /** When a correction replaced it. A superseded rate still explains the records locked to it. */
  supersededAt?: string;
  createdAt: string;
  /**
   * P2I-R2: a display-only provider rate, never saved or locked. "provisional": today before the day's publication, the latest
   * publication. "stale": the provider failed; a saved provider rate of the same pair from the 7 days before.
   */
  status?: "provisional" | "stale";
}

/** P2I-R2: automatic exchange rates, as the last workspace load found them. */
export interface FxStatus {
  provider: string;
  enabled: boolean;
  /** Newest saved provider rate (its saving time), or null. */
  lastFetchedAt: string | null;
  /** Rates saved by the last refresh. */
  fetched: number;
  /** The provider was needed and failed. */
  failed: boolean;
  /** Conversion days still without any rate. */
  missing: number;
}

/**
 * Conversion of one amount to the reporting currency. "same": no rate needed (rate 1). "converted": amount × rate, or ÷ the verified
 * rate of the same day when only the inverse pair was entered. "missing": no rate for that day, so the amount stays unconverted.
 */
export interface Conversion {
  status: "same" | "converted" | "missing";
  from: string;
  to: string;
  /** Event date whose rate applies. */
  date: string;
  originalAmount: number;
  /** Null when missing. */
  amount: number | null;
  rate?: string;
  inverse?: boolean;
  rateId?: string;
  source?: string;
  reference?: string;
  /** The record's own locked rate was used. */
  locked?: boolean;
  /** P2I-R2: converted with a display-only provisional or stale rate. */
  rateStatus?: "provisional" | "stale";
}

export type GoalKind =
  | "profit" | "gain" | "payout" | "minDays" | "targetR" | "adherence" | "journal" | "maxDailyLoss" | "maxLoss" | "maxTradesPerDay" | "maxRisk";

/** An owner-entered target or limit. Its progress is always calculated, never stored. */
export interface Goal {
  id: string;
  kind: GoalKind;
  /** "all", an account id, or "strategy:<id>". */
  scope: string;
  target: number;
  from: string;
  to: string;
  /** How a "maxLoss" limit is measured. Firms differ, so the owner states it. */
  lossBasis?: "start" | "peak";
  /** A rule of the prop firm behind one account, rather than a personal goal. */
  firmRule?: boolean;
}

/**
 * error: the receipt was recorded by mistake, so it never counts, in any period.
 * returned: the money was received and later went back; the receipt stays in its own month and the reversal counts on its own date.
 */
export type ReversalKind = "error" | "returned";

export interface SettlementReversal {
  kind: ReversalKind;
  reason: string;
  /** Day the money went back; only for a returned payment. */
  date?: string;
  /** When the reversal was recorded. */
  at: string;
}

/** One receipt of a pending payout. */
export interface Settlement {
  /** Stable receipt id. A complete settlement kept by a browser before P2E.1 has none: it is the payout's only receipt. */
  id?: string;
  receivedDate: string;
  /** Received amount. Absent only on such an earlier complete settlement, which received the whole requested amount. */
  amount?: number;
  /** Received payout already in the ledger that this receipt is; absent when the receipt itself is the cash. */
  recordId?: string;
  reference?: string;
  notes?: string;
  createdAt?: string;
  reversal?: SettlementReversal;
}

/** Pending payout id -> its receipts, oldest first. The pending entry keeps its original values. */
export type Settlements = Record<string, Settlement[]>;

/** Demo: `data` holds the image. Personal (P2H): `data` is empty and `fileId` names the private file; an address is requested to show it. */
export interface StoredImage {
  name: string;
  data: string;
  fileId?: string;
  mime?: string;
  size?: number;
}

export interface Strategy {
  id: string;
  name: string;
  description: string;
  instruments: string;
  timeframe: string;
  rr: string;
  target: string;
  maxTrades: string;
  risk: string;
  breakEven: string;
  entry: string;
  exit: string;
  session: string;
  images: StoredImage[];
  /** Date it was archived. Its trades, figures and attribution stay; it leaves the choices for new plans and tags. */
  archivedAt?: string;
}

/** Account id -> planned strategy ids. A plan only; it never classifies trades. */
export type StrategyAssignments = Record<string, string[]>;
/** Trade id -> its single primary strategy, or null for Unassigned. */
export type TradeAttribution = Record<string, string | null>;

export interface JournalImage extends StoredImage {
  id: string;
  source: string;
  category: string;
  time: string;
  /** P2J-R1: an automatic MT5 capture's own capture time, deal and chart timeframe. Never the broker execution time. */
  capture?: { capturedAt: string; deal: string | null; timeframe: string | null };
}

/** P2J-R1: an automatic screenshot that did not become an image, and why (shown instead of a missing or unrelated image). */
export interface CaptureNote {
  side: string;
  reason: string;
  capturedAt: string;
  /** P2J-R1 owner-facing stage: pending_upload, pending_publication, unavailable or failed (published captures are images, not notes). */
  stage?: string;
}

export interface JournalEntry {
  notes: string;
  /** Lessons learned. */
  lesson: string;
  /** What to change next time (P2F-R). Absent in older browser records: empty. */
  improvements?: string;
  images: JournalImage[];
  captureNotes?: CaptureNote[];
}

export interface Certificate {
  id: string;
  title: string;
  type: string;
  account: string;
  date: string;
  notes: string;
  filename: string;
  mime: string;
  data: string;
  /** Personal (P2H): the private file; `data` is then empty. */
  fileId?: string;
  size?: number;
}

export interface TraderProfile {
  name: string;
  email: string;
  displayName: string;
  bio: string;
  country: string;
  style: string;
  timezone: string;
  photo: string;
  /** Personal (P2H): the private profile photo; `photo` is then empty. */
  photoFileId?: string;
}

export type Period = "month" | "week" | "all";
/** "all", "prop", "live", or a specific account id. */
export type AccountScope = string;

export const isActive = (account: Account) => !account.archivedAt;
export const isLive = (account: Account) => account.type === "Personal Live";
export const isProp = (account: Account) => !isLive(account);
