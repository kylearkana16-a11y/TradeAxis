import "server-only";
import {
  CADENCE, CHALLENGE, CONNECT_CODE, DESKTOP, PAIRING, brokerInstant, mt5Wall, serverKeyOf, suggestZone, toTradeDealRow, type DesktopClaim, type DetectedAccount, type PairRequest,
  type SyncBatch, type SyncDeal,
} from "@/lib/connector/protocol";
import type { LiveOrder, LivePicture } from "@/lib/connector/live";
import {
  changeCount, changedSince, content, dropPicture, ordersOf, publishPicture, trustedDevices, watched, type LiveDevice, type TrustedDevice,
} from "@/server/live-hub";
import { announce, forgetDevices, pause, put, PUT_MS } from "@/server/live-shared";
import { accountSync, OFFLINE_AFTER_MS, type AccountSync, type DeviceState } from "@/lib/connector/state";
import { isSupportedZone, parseDecimal, reviewDeals, type ExistingRecords, type PositionItem, type TradeDealRow } from "@/lib/mt5-import";
import { detectAccount } from "@/lib/mt5-report";
import { Prisma } from "@/generated/prisma/client";
import { challengeOf, connectCodeHash, desktopClaimHash, newConnectCode, newDeviceToken, newPairingCode, sha256 } from "@/server/connector-auth";
import { type ConnectorOwner, livePairings, liveStore, type VerifiedClaims, withConnector } from "@/server/db";
import { effectiveSwitches, expireCaptures, withdrawRevokedDevices } from "./captures";
import { audit, type Db, EXPIRED, idleTooLong, inWorkspace, inWorkspaceThenRecheck, RecordError } from "./core";
import { requireSyncConsent } from "./identity";
import { accountPlaces, accountsFull } from "./usage";

/**
 * P2J automatic MT5 synchronization (docs/backend/mt5-integration.md "P2J"). Owner functions run in the owner's session (`inWorkspace`);
 * connector functions run through `withConnector`, as the device's workspace owner under row level security. The connector only reports:
 * no function here returns an instruction to trade, and none accepts one.
 *
 * Broker deals are stored first, exactly as reported and insert-only (`trade_deals`); closed positions are then rebuilt from the stored deals
 * with the P2I position builder, so a file import and a synchronization produce the same trade under the same key `POSITION:<id>`.
 * Journal entries, strategies, corrections and files are separate rows that no synchronization writes.
 */

const STALE_SNAPSHOT_MS = 15 * 60_000;
/**
 * P2J-R: with open positions equity and floating P&L change on every price, and the desktop connector reports every few seconds. A change
 * of those figures alone adds a snapshot row at most every 30 seconds (about 2,900 rows a day per account with positions open all day,
 * none while flat beyond the 15-minute series); a balance or credit change is always stored at once. Prices are never stored per tick.
 */
const FLOATING_SNAPSHOT_MS = 30_000;
const MAX_PENDING_CODES = 3;
const BALANCE_TYPES = new Set(["balance", "credit", "charge", "correction", "bonus", "commission", "commission_daily", "commission_monthly",
  "agent_commission_daily", "agent_commission_monthly", "interest", "dividend", "dividend_franked", "tax"]);

type Row = Record<string, unknown>;
const now = () => new Date();
const iso = (d: Date | null) => d?.toISOString() ?? null;

/* ---------------- owner: pairing, approval, actions ---------------- */

export interface DeviceSummary extends DeviceState {
  id: string;
  accountId: string | null;
  login: string | null;
  server: string | null;
  company: string | null;
  currency: string | null;
  tradeMode: string | null;
  marginMode: string | null;
  terminalBuild: number | null;
  createdAt: string;
  pairedAt: string | null;
  approvedAt: string | null;
  revokedAt: string | null;
  /** For a paired device awaiting approval: the account it matches, or why none can be used. */
  match: { accountId: string; label: string; environment: string } | { problem: string } | null;
  suggestedZone: string | null;
}

const DEVICE = {
  id: true, accountId: true, status: true, pairingExpiresAt: true, mt5Login: true, mt5Server: true, mt5Company: true, mt5Currency: true,
  mt5TradeMode: true, mt5MarginMode: true, serverOffsetMinutes: true, terminalBuild: true, terminalConnected: true, lastSeenAt: true,
  lastSuccessAt: true, lastError: true, backfillDone: true, pairedAt: true, approvedAt: true, revokedAt: true, pausedAt: true, createdAt: true,
} as const satisfies Prisma.ConnectorDeviceSelect;
type DeviceRow = Prisma.ConnectorDeviceGetPayload<{ select: typeof DEVICE }>;

interface MatchAccount { id: string; label: string; login: string; server: string; currency: string; environment: string; archived: boolean }

function matchOf(device: DeviceRow, accounts: readonly MatchAccount[]): DeviceSummary["match"] {
  if (device.status !== "pending" || !device.mt5Login || !device.mt5Server || !device.mt5Currency) return null;
  const found = detectAccount({ login: device.mt5Login, server: device.mt5Server, currency: device.mt5Currency, environment: device.mt5TradeMode }, accounts);
  if (found.kind === "found") return { accountId: found.account.id, label: found.account.label, environment: found.account.environment };
  const id = `MT5 login ${device.mt5Login} on ${device.mt5Server} (${device.mt5Currency})`;
  if (found.kind === "none") return { problem: `No account in your workspace matches ${id}. Add it under Accounts with this login, server and currency, choosing Real or Demo, then approve.` };
  if (found.kind === "ambiguous") return { problem: `More than one account uses ${id}. Keep one, then approve.` };
  return { problem: found.message.replace(/ Nothing was imported\.$/, "").replace("before importing into it", "before connecting it") };
}

const toState = (d: DeviceRow): DeviceState => ({
  status: d.status as DeviceState["status"], pairingExpiresAt: iso(d.pairingExpiresAt), lastSeenAt: iso(d.lastSeenAt),
  lastSuccessAt: iso(d.lastSuccessAt), lastError: d.lastError, terminalConnected: d.terminalConnected, backfillDone: d.backfillDone,
  pausedAt: iso(d.pausedAt),
});

async function matchAccounts(db: Db, workspaceId: string): Promise<MatchAccount[]> {
  const rows = await db.account.findMany({ where: { workspaceId }, select: { id: true, label: true, login: true, server: true, currency: true, environment: true, archivedAt: true } });
  return rows.map(({ archivedAt, ...a }) => ({ ...a, archived: archivedAt !== null }));
}

export interface ConnectorData {
  devices: DeviceSummary[];
  /** Per account: the derived connection state. Accounts without any device are Not connected. */
  sync: Record<string, AccountSync>;
}

export async function connectorDataOf(db: Db, workspaceId: string): Promise<ConnectorData> {
  const [rows, accounts] = await Promise.all([
    db.connectorDevice.findMany({ where: { workspaceId }, orderBy: { createdAt: "desc" }, take: 100, select: DEVICE }),
    matchAccounts(db, workspaceId),
  ]);
  const t = Date.now();
  const live = rows.filter((d) => d.status !== "pairing" || (d.pairingExpiresAt?.getTime() ?? 0) > t);
  const devices = live.map((d) => ({
    ...toState(d), id: d.id, accountId: d.accountId, login: d.mt5Login, server: d.mt5Server, company: d.mt5Company, currency: d.mt5Currency,
    tradeMode: d.mt5TradeMode, marginMode: d.mt5MarginMode, terminalBuild: d.terminalBuild, createdAt: d.createdAt.toISOString(), pairedAt: iso(d.pairedAt), approvedAt: iso(d.approvedAt),
    revokedAt: iso(d.revokedAt), match: matchOf(d, accounts),
    suggestedZone: d.status === "pending" && d.serverOffsetMinutes !== null ? suggestZone(d.serverOffsetMinutes) : null,
  }));
  const sync: Record<string, AccountSync> = {};
  for (const account of accounts) {
    const own = rows.filter((d) => d.accountId === account.id).map(toState);
    if (own.length) sync[account.id] = accountSync(own, t);
  }
  return { devices, sync };
}

export const listConnectorData = (viewer: VerifiedClaims) => inWorkspace(viewer, connectorDataOf);

/** A new one-time pairing code. Only its hash is stored; the code is returned once and never again. */
export function createPairing(viewer: VerifiedClaims) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    await requireSyncConsent(db, viewer);
    await db.connectorDevice.deleteMany({ where: { workspaceId, status: "pairing", pairingExpiresAt: { lte: now() } } });
    const open = await db.connectorDevice.count({ where: { workspaceId, status: "pairing", accountId: null } });
    if (open >= MAX_PENDING_CODES) throw new RecordError("invalid", `At most ${MAX_PENDING_CODES} pairing codes can wait at once. Use or cancel one first.`);
    const code = newPairingCode();
    const expiresAt = new Date(Date.now() + PAIRING.minutes * 60_000);
    const device = await db.connectorDevice.create({ data: { workspaceId, status: "pairing", pairingCodeHash: sha256(code), pairingExpiresAt: expiresAt }, select: { id: true } });
    await audit(db, viewer, workspaceId, "connector.pairing_created", "connector_device", device.id, {});
    return { deviceId: device.id, code, expiresAt: expiresAt.toISOString() };
  });
}

/** The accounts whose connection a transaction ended; their pictures are removed once it is committed. */
type Ended = { workspaceId: string; accountId: string }[];
const dropEnded = (ended: Ended) => ended.forEach((e) => dropPicture(e.workspaceId, e.accountId));

/**
 * The owner approves a paired connector for the account that matches its MT5 login, server and currency (detected again here, never taken
 * from the browser) and confirms the broker's server time zone. Any other connector of that account is revoked: one reporter per account.
 */
export function approveDevice(viewer: VerifiedClaims, deviceId: string, zone: string) {
  return inWorkspaceThenRecheck(viewer, async (db, workspaceId) => {
    if (!isSupportedZone(zone)) throw new RecordError("invalid", "Choose the broker server time zone.");
    const device = await db.connectorDevice.findFirst({ where: { id: deviceId, workspaceId }, select: DEVICE });
    if (!device || device.status !== "pending") throw new RecordError("changed", "This connector is no longer waiting for approval. Reload the page.");
    const match = matchOf(device, await matchAccounts(db, workspaceId));
    if (!match || "problem" in match) throw new RecordError("invalid", match?.problem ?? "This connector reported no account.");
    const places = await accountPlaces(db, workspaceId);
    if (!places.take(match.accountId)) throw new RecordError("limited", accountsFull(places.limit));
    const at = now();
    const others = await db.connectorDevice.findMany({ where: { workspaceId, accountId: match.accountId, status: { in: ["pending", "active"] }, id: { not: deviceId } }, select: { id: true } });
    if (others.length) {
      await db.connectorDevice.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { status: "revoked", tokenHash: null, revokedAt: at } });
    }
    await db.connectorDevice.update({ where: { id: deviceId }, data: { status: "active", accountId: match.accountId, approvedAt: at, lastError: null } });
    await db.accountConnection.upsert({
      where: { workspaceId_accountId: { workspaceId, accountId: match.accountId } },
      create: { workspaceId, accountId: match.accountId, method: "agent", status: "never", brokerTimezone: zone },
      update: { method: "agent", brokerTimezone: zone, status: "never" },
    });
    await audit(db, viewer, workspaceId, "connector.approved", "connector_device", deviceId, { accountId: match.accountId, zone, replaced: others.length });
    return connectorDataOf(db, workspaceId);
  });
}

/** Revokes one connector (any state). Its token stops working at once; every synchronized record stays. */
export function revokeDevice(viewer: VerifiedClaims, deviceId: string) {
  const ended: Ended = [];
  return inWorkspaceThenRecheck(viewer, async (db, workspaceId) => {
    const device = await db.connectorDevice.findFirst({ where: { id: deviceId, workspaceId }, select: { id: true, status: true, accountId: true } });
    if (!device) throw new RecordError("missing", "This connector no longer exists.");
    if (device.status !== "revoked") {
      await db.connectorDevice.update({ where: { id: deviceId }, data: { status: "revoked", tokenHash: null, pairingCodeHash: null, revokedAt: now() } });
      if (device.accountId) await markDisconnected(db, workspaceId, device.accountId);
      // P2J-R1: screenshots this connector uploaded but that are not published yet are withdrawn: nothing publishes after revocation.
      await withdrawRevokedDevices(db, workspaceId, [deviceId]);
      await audit(db, viewer, workspaceId, "connector.revoked", "connector_device", deviceId, {});
      if (device.status === "active" && device.accountId) ended.push({ workspaceId, accountId: device.accountId });
    }
    return connectorDataOf(db, workspaceId);
  }).then((data) => (dropEnded(ended), data));
}

async function markDisconnected(db: Db, workspaceId: string, accountId: string) {
  const live = await db.connectorDevice.count({ where: { workspaceId, accountId, status: "active" } });
  if (!live) await db.accountConnection.updateMany({ where: { workspaceId, accountId, method: "agent" }, data: { status: "revoked" } });
}

/** Disconnects an account: every connector of it is revoked. Trades, journal, snapshots and history stay. */
export function disconnectAccount(viewer: VerifiedClaims, accountId: string) {
  const ended: Ended = [];
  return inWorkspaceThenRecheck(viewer, async (db, workspaceId) => {
    ended.push({ workspaceId, accountId });
    const at = now();
    const { count } = await db.connectorDevice.updateMany({
      where: { workspaceId, accountId, status: { not: "revoked" } },
      data: { status: "revoked", tokenHash: null, pairingCodeHash: null, revokedAt: at },
    });
    await markDisconnected(db, workspaceId, accountId);
    await withdrawRevokedDevices(db, workspaceId);
    await audit(db, viewer, workspaceId, "connector.disconnected", "account", accountId, { revoked: count });
    return connectorDataOf(db, workspaceId);
  }).then((data) => (dropEnded(ended), data));
}

/** Every connector of the workspace, for a withdrawn consent. Records stay. */
export function disconnectAll(viewer: VerifiedClaims) {
  const ended: Ended = [];
  return inWorkspaceThenRecheck(viewer, async (db, workspaceId) => {
    const live = await db.connectorDevice.findMany({ where: { workspaceId, status: { not: "revoked" } }, select: { accountId: true } });
    if (!live.length) return;
    await db.connectorDevice.updateMany({ where: { workspaceId, status: { not: "revoked" } }, data: { status: "revoked", tokenHash: null, pairingCodeHash: null, revokedAt: now() } });
    for (const accountId of new Set(live.flatMap((d) => d.accountId ?? []))) {
      await markDisconnected(db, workspaceId, accountId);
      ended.push({ workspaceId, accountId });
    }
    await withdrawRevokedDevices(db, workspaceId);
    await audit(db, viewer, workspaceId, "connector.disconnected", "workspace", workspaceId, { revoked: live.length });
  }).then(() => dropEnded(ended));
}

/** Asks the account's connector for a full resend at its next message (within about a minute). */
export function requestSync(viewer: VerifiedClaims, accountId: string) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const { count } = await db.connectorDevice.updateMany({ where: { workspaceId, accountId, status: "active" }, data: { syncRequestedAt: now() } });
    if (!count) throw new RecordError("invalid", "This account has no approved connector. Connect it first.");
    return connectorDataOf(db, workspaceId);
  });
}

/* ---------------- account details: live broker state ---------------- */

export interface LiveAccount {
  positions: { ticket: string; symbol: string; direction: string; volume: string; openPrice: string; openedAt: string; currentPrice: string | null; stopLoss: string | null; takeProfit: string | null; profit: string | null; swap: string | null }[];
  orders: { ticket: string; symbol: string; type: string; volume: string; price: string; stopLoss: string | null; takeProfit: string | null; placedAt: string; expiresAt: string | null }[];
  observedAt: string | null;
  snapshot: { observedAt: string; balance: string; equity: string | null; floatingPl: string | null; margin: string | null; freeMargin: string | null; marginLevel: string | null; credit: string | null } | null;
  /**
   * P2J-R1: the account figures of the newest connector message (null before the first one), with `positionsAt`, the newest message that
   * carried the complete position list. `observedAt === positionsAt` means the figures and the positions come from the same message.
   */
  live: { observedAt: string; positionsAt: string | null; balance: string; equity: string | null; floatingPl: string | null; margin: string | null; freeMargin: string | null; marginLevel: string | null; credit: string | null } | null;
  balanceHistory: { ticket: string; type: string; executedAt: string; amount: string }[];
  candidates: { position: string; symbol: string; direction: string; closedAt: string; net: string; manualTradeIds: string[] }[];
  /** P2J-R1: broker price precision (MT5 SYMBOL_DIGITS) per symbol as the connector reported it; absent symbols use the display fallback. */
  digits: Record<string, number>;
}

const text8 = (v: Prisma.Decimal | null) => (v === null ? null : v.toString());

export function liveAccount(viewer: VerifiedClaims, accountId: string): Promise<LiveAccount> {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const where = { workspaceId, accountId };
    const [positions, orders, snapshot, balance, connection, symbols] = await Promise.all([
      db.openPosition.findMany({ where, orderBy: { openedAt: "asc" } }),
      db.pendingOrder.findMany({ where, orderBy: { placedAt: "asc" } }),
      db.accountSnapshot.findFirst({ where: { ...where, source: "sync" }, orderBy: { observedAt: "desc" } }),
      db.tradeDeal.findMany({ where: { ...where, type: { in: [...BALANCE_TYPES] } }, orderBy: { executedAt: "desc" }, take: 50 }),
      db.accountConnection.findUnique({
        where: { workspaceId_accountId: where },
        select: {
          lastSuccessAt: true, liveObservedAt: true, livePositionsAt: true, liveBalance: true, liveEquity: true, liveFloatingPl: true, liveMargin: true,
          liveFreeMargin: true, liveMarginLevel: true, liveCredit: true,
        },
      }),
      db.accountSymbol.findMany({ where, select: { symbol: true, digits: true } }),
    ]);
    return {
      positions: positions.map((p) => ({
        ticket: p.ticket, symbol: p.symbol, direction: p.direction, volume: p.volume.toString(), openPrice: p.openPrice.toString(), openedAt: p.openedAt.toISOString(),
        currentPrice: text8(p.currentPrice), stopLoss: text8(p.stopLoss), takeProfit: text8(p.takeProfit), profit: p.profit?.toFixed(2) ?? null, swap: p.swap?.toFixed(2) ?? null,
      })),
      orders: orders.map((o) => ({
        ticket: o.ticket, symbol: o.symbol, type: o.type, volume: o.volume.toString(), price: o.price.toString(), stopLoss: text8(o.stopLoss),
        takeProfit: text8(o.takeProfit), placedAt: o.placedAt.toISOString(), expiresAt: iso(o.expiresAt),
      })),
      // Rows are rewritten only when a value changes, so "as of" is the last accepted message, which carried the complete lists.
      observedAt: iso(connection?.lastSuccessAt ?? null),
      snapshot: snapshot && {
        observedAt: snapshot.observedAt.toISOString(), balance: snapshot.balance.toFixed(2), equity: snapshot.equity?.toFixed(2) ?? null,
        floatingPl: snapshot.floatingPl?.toFixed(2) ?? null, margin: snapshot.margin?.toFixed(2) ?? null, freeMargin: snapshot.freeMargin?.toFixed(2) ?? null,
        marginLevel: snapshot.marginLevel?.toFixed(2) ?? null, credit: snapshot.credit?.toFixed(2) ?? null,
      },
      balanceHistory: balance.map((d) => ({ ticket: d.dealTicket, type: d.type, executedAt: d.executedAt.toISOString(), amount: d.profit.toFixed(2) })),
      candidates: (await pendingCandidates(db, workspaceId, accountId)).map((p) => ({
        position: p.position, symbol: p.symbol, direction: p.trade!.direction, closedAt: p.trade!.closedAt, net: p.trade!.recordedNet, manualTradeIds: p.candidates,
      })),
      digits: Object.fromEntries(symbols.map((s) => [s.symbol, s.digits])),
      live: connection?.liveObservedAt && connection.liveBalance ? {
        observedAt: connection.liveObservedAt.toISOString(), positionsAt: connection.livePositionsAt?.toISOString() ?? null, balance: connection.liveBalance.toFixed(2),
        equity: connection.liveEquity?.toFixed(2) ?? null, floatingPl: connection.liveFloatingPl?.toFixed(2) ?? null, margin: connection.liveMargin?.toFixed(2) ?? null,
        freeMargin: connection.liveFreeMargin?.toFixed(2) ?? null, marginLevel: connection.liveMarginLevel?.toFixed(2) ?? null, credit: connection.liveCredit?.toFixed(2) ?? null,
      } : null,
    };
  });
}

/**
 * The owner's answer for a synchronized position that resembles a historical manual trade: "separate" saves it as its own trade, "same"
 * links its broker deals to that manual trade, which keeps its values, journal and strategy. Never decided automatically.
 */
export function resolveCandidate(viewer: VerifiedClaims, accountId: string, position: string, decision: "separate" | "same", manualTradeId?: string) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const item = (await pendingCandidates(db, workspaceId, accountId)).find((p) => p.position === position);
    if (!item) throw new RecordError("changed", "This match was already resolved. Reload the page.");
    if (decision === "same") {
      if (!manualTradeId || !item.candidates.includes(manualTradeId)) throw new RecordError("invalid", "Choose one of the listed manual trades.");
      await db.tradeDeal.updateMany({ where: { workspaceId, accountId, positionTicket: position, tradeId: null, type: { in: ["buy", "sell"] } }, data: { tradeId: manualTradeId } });
    } else {
      const zone = await zoneOf(db, workspaceId, accountId);
      await rebuild(db, workspaceId, accountId, zone, [position], new Set([item.key]));
    }
    await db.auditEvent.create({
      data: { workspaceId, actorId: viewer.sub, actorType: "user", action: "connector.match_resolved", entityType: "account", entityId: accountId, changes: { decision, position: item.key } },
    });
    return liveAccountOf(db, workspaceId, accountId);
  });
}

async function liveAccountOf(db: Db, workspaceId: string, accountId: string) {
  return { candidates: (await pendingCandidates(db, workspaceId, accountId)).length };
}

async function zoneOf(db: Db, workspaceId: string, accountId: string): Promise<string> {
  const connection = await db.accountConnection.findUnique({ where: { workspaceId_accountId: { workspaceId, accountId } }, select: { brokerTimezone: true } });
  if (!connection?.brokerTimezone) throw new RecordError("invalid", "This account has no confirmed broker time zone.");
  return connection.brokerTimezone;
}

/* ---------------- rebuilding trades from stored deals ---------------- */

const big = (v: Prisma.Decimal | null): bigint | null => {
  if (v === null) return null;
  const parsed = parseDecimal(v.toFixed(8), ".");
  if (typeof parsed === "string") throw new Error(parsed);
  return parsed;
};
const cents = (v: bigint) => {
  const sign = v < 0n ? "-" : "";
  const abs = v < 0n ? -v : v;
  return `${sign}${abs / 100n}.${(abs % 100n).toString().padStart(2, "0")}`;
};

async function storedRows(db: Db, workspaceId: string, accountId: string, positions: string[]) {
  const deals = await db.tradeDeal.findMany({
    where: { workspaceId, accountId, positionTicket: { in: positions }, type: { in: ["buy", "sell"] } },
    orderBy: [{ executedAt: "asc" }, { dealTicket: "asc" }],
  });
  const rows: TradeDealRow[] = deals.map((d, i) => ({
    line: i + 1, kind: "trade", deal: d.dealTicket, order: d.orderTicket, position: d.positionTicket!, symbol: d.symbol ?? "", side: d.type as "buy" | "sell",
    entry: (d.entry ?? "in") as TradeDealRow["entry"], executedAt: d.executedAt.getTime(), rawTime: d.rawTime, volume: big(d.volume)!, price: big(d.price)!,
    stopLoss: big(d.stopLoss), takeProfit: big(d.takeProfit), profit: big(d.profit)!, commission: big(d.commission)!, swap: big(d.swap)!, fee: big(d.fee)!,
  }));
  return { deals, rows };
}

/**
 * P2I's existing records (same rules as `existingOf` in imports.ts), read only for the positions in question: their own keys, the account's
 * historical manual trades (candidates), import decisions on those keys, and deals the owner linked to a manual trade. Proportional to the
 * message, not to the account's history.
 */
async function existingFor(db: Db, workspaceId: string, accountId: string, positions: readonly string[]): Promise<ExistingRecords> {
  const keys = positions.map((p) => `POSITION:${p}`);
  const [trades, kept, linked] = await Promise.all([
    db.trade.findMany({
      where: { workspaceId, accountId, OR: [{ externalKey: { in: keys } }, { externalKey: null, importBatchId: null }] },
      select: { id: true, externalKey: true, importBatchId: true, voidedAt: true, symbol: true, direction: true, tradingDay: true, recordedNet: true },
    }),
    db.importRow.findMany({ where: { workspaceId, outcome: "possible", message: { in: keys }, batch: { accountId } }, select: { message: true, tradeId: true } }),
    db.tradeDeal.findMany({
      where: { workspaceId, accountId, positionTicket: { in: [...positions] }, trade: { externalKey: null, importBatchId: null } },
      select: { positionTicket: true, tradeId: true },
    }),
  ]);
  const keptManual = new Map(kept.map((k) => [k.message!, k.tradeId ?? ""]));
  for (const l of linked) keptManual.set(`POSITION:${l.positionTicket}`, l.tradeId!);
  return {
    trades: trades.map((t) => ({
      id: t.id, externalKey: t.externalKey, manual: !t.externalKey && !t.importBatchId, voided: t.voidedAt !== null, symbol: t.symbol, direction: t.direction,
      day: t.tradingDay.toISOString().slice(0, 10), net: t.recordedNet.toFixed(2),
    })),
    dealTickets: new Set(),
    keptManual,
  };
}

/** Closed synchronized positions that resemble a historical manual trade and wait for the owner. */
async function pendingCandidates(db: Db, workspaceId: string, accountId: string): Promise<PositionItem[]> {
  const unlinked = await db.tradeDeal.findMany({ where: { workspaceId, accountId, tradeId: null, source: "sync", type: { in: ["buy", "sell"] } }, distinct: ["positionTicket"], select: { positionTicket: true } });
  const positions = unlinked.map((u) => u.positionTicket).filter((p): p is string => p !== null);
  if (!positions.length) return [];
  const { rows } = await storedRows(db, workspaceId, accountId, positions);
  return reviewDeals(rows, await existingFor(db, workspaceId, accountId, positions), true).positions.filter((p) => p.status === "ambiguous");
}

export interface RebuildCounts {
  created: number;
  linked: number;
  open: number;
  incomplete: number;
  invalid: number;
  candidates: number;
  conflicts: number;
  /** Positions closed by a trade after the rebuild: created now, or recorded earlier by an import or a sync. */
  closedKeys: string[];
}

/** Rebuilds the given positions from their stored deals. `force` holds keys the owner chose to save despite a manual look-alike. */
async function rebuild(
  db: Db, workspaceId: string, accountId: string, zone: string, positions: string[], force = new Set<string>(),
  /** Money the connector reported for deals stored earlier without it (a deal first saved by a file import). Fills empty values only. */
  reported = new Map<string, { risk: string | null; reward: string | null }>(),
): Promise<RebuildCounts> {
  const counts: RebuildCounts = { created: 0, linked: 0, open: 0, incomplete: 0, invalid: 0, candidates: 0, conflicts: 0, closedKeys: [] };
  if (!positions.length) return counts;
  const { deals, rows } = await storedRows(db, workspaceId, accountId, positions);
  const money = new Map(deals.map((d) => {
    const extra = reported.get(d.dealTicket);
    const value = (stored: Prisma.Decimal | null, sent: string | null | undefined) => stored ?? (sent ? new Prisma.Decimal(sent) : null);
    return [d.dealTicket, { risk: value(d.riskMoney, extra?.risk), reward: value(d.rewardMoney, extra?.reward) }];
  }));
  const review = reviewDeals(rows, await existingFor(db, workspaceId, accountId, positions), true);
  const trades = await db.trade.findMany({ where: { workspaceId, accountId, externalKey: { in: review.positions.map((p) => p.key) } }, select: { id: true, externalKey: true, originalRisk: true, originalReward: true, stopLoss: true, takeProfit: true } });
  const byKey = new Map(trades.map((t) => [t.externalKey!, t]));

  const planned = (p: PositionItem, field: "risk" | "reward") => {
    const ins = p.deals.filter((d) => d.entry === "in").map((d) => money.get(d.deal)?.[field] ?? null);
    if (!ins.length || ins.some((v) => v === null)) return null;
    return cents(ins.reduce((sum: bigint, v) => sum + (big(v)! / 1_000_000n), 0n));
  };

  // Set-based, so a page of 1,000 deals costs a handful of round trips (the database may be on another continent).
  const toCreate = review.positions.filter((p) => p.status === "new" || (p.status === "ambiguous" && force.has(p.key)));
  if (toCreate.length) {
    const created = await db.trade.createManyAndReturn({
      data: toCreate.map((p) => {
        const t = p.trade!;
        return {
          workspaceId, accountId, externalKey: t.externalKey, ticket: t.ticket, tradingDay: new Date(`${t.tradingDay}T00:00:00Z`), openedAt: new Date(t.openedAt),
          closedAt: new Date(t.closedAt), sourceTimezone: zone, symbol: t.symbol, direction: t.direction, entryPrice: t.entryPrice, exitPrice: t.exitPrice,
          stopLoss: t.stopLoss, takeProfit: t.takeProfit, lots: t.lots, commission: t.commission, swap: t.swap, fees: t.fees, recordedNet: t.recordedNet,
          originalRisk: planned(p, "risk"), originalReward: planned(p, "reward"),
          // Never inferred: a synchronized trade starts Unassigned, with no owner risk annotation and no plan of the owner's.
          strategyId: null, initialRisk: null, plannedRr: null,
        };
      }),
      skipDuplicates: true,
      select: { id: true, externalKey: true },
    });
    counts.created = created.length;
    counts.closedKeys.push(...created.map((t) => t.externalKey!));
    for (const t of created) byKey.set(t.externalKey!, { id: t.id, externalKey: t.externalKey, originalRisk: null, originalReward: null, stopLoss: null, takeProfit: null });
  }
  for (const p of review.positions) {
    if (p.status === "duplicate") {
      const recorded = byKey.get(p.key);
      if (!recorded) continue;
      // A recorded trade means the position is closed: a deal stored now (one a file import could not keep) is its full close, not a partial.
      counts.closedKeys.push(p.key);
      // Only empty broker fields are filled. A recorded value is never replaced, and a difference is reported.
      const fill: Prisma.TradeUpdateInput = {};
      if (recorded.originalRisk === null && planned(p, "risk")) fill.originalRisk = planned(p, "risk");
      if (recorded.originalReward === null && planned(p, "reward")) fill.originalReward = planned(p, "reward");
      if (recorded.stopLoss === null && p.trade?.stopLoss) fill.stopLoss = p.trade.stopLoss;
      if (recorded.takeProfit === null && p.trade?.takeProfit) fill.takeProfit = p.trade.takeProfit;
      if (Object.keys(fill).length) await db.trade.update({ where: { id: recorded.id }, data: fill });
      if (p.note.startsWith("Already recorded with different values")) counts.conflicts++;
    } else if (p.status === "ambiguous" && !force.has(p.key)) counts.candidates++;
    else if (p.status === "open") counts.open++;
    else if (p.status === "incomplete") counts.incomplete++;
    else if (p.status === "invalid") counts.invalid++;
  }
  // Every unlinked trade deal of a position that now has its trade (new, or recorded earlier by an import or a sync) is linked at once.
  // The pairs are resolved here, not by joining trades in SQL: a join would run the trades policy for every candidate row.
  const links = review.positions.filter((p) => byKey.has(p.key)).map((p) => [p.position, byKey.get(p.key)!.id] as const);
  if (links.length) {
    counts.linked = await db.$executeRaw`
      UPDATE app.trade_deals d SET trade_id = v.trade_id
      FROM unnest(${links.map((l) => l[0])}::text[], ${links.map((l) => l[1])}::uuid[]) AS v(position_ticket, trade_id)
      WHERE d.workspace_id = ${workspaceId}::uuid AND d.account_id = ${accountId}::uuid AND d.trade_id IS NULL AND d.type IN ('buy', 'sell')
        AND d.position_ticket = v.position_ticket`;
  }
  return counts;
}

/* ---------------- connector: pairing and synchronization ---------------- */

export type ConnectorAnswer =
  | { status: 200 | 202; body: Row }
  | { status: 401 | 409 | 422; body: { ok: false; code: string; error: string } };

const refuse = (status: 401 | 409 | 422, code: string, error: string): ConnectorAnswer => ({ status, body: { ok: false, code, error } });

/** Pairs a connector with a live code. The device token is returned once; only its hash is kept. Nothing syncs before approval. */
export async function pairConnector(request: PairRequest): Promise<ConnectorAnswer> {
  const token = newDeviceToken();
  const result = await withConnector("pairing", sha256(request.code), async (db, owner) => {
    const { identity, terminal } = request;
    await db.connectorDevice.update({
      where: { id: owner.deviceId },
      data: {
        status: "pending", pairingCodeHash: null, pairingExpiresAt: null, tokenHash: sha256(token), mt5Login: identity.login, mt5Server: identity.server,
        mt5ServerKey: serverKeyOf(identity.server), mt5Company: identity.company || null, mt5Currency: identity.currency, mt5TradeMode: identity.tradeMode,
        mt5MarginMode: identity.marginMode, serverOffsetMinutes: terminal.offsetMinutes, terminalBuild: terminal.build, terminalConnected: terminal.connected,
        pairedAt: now(), lastSeenAt: now(),
      },
    });
    await systemAudit(db, owner, "connector.paired", "connector_device", owner.deviceId, { tradeMode: identity.tradeMode, marginMode: identity.marginMode });
    return true;
  });
  if (!result) return refuse(401, "pairing", "This pairing code is not valid or has expired. Create a new code in TradeAxis.");
  return { status: 200, body: { ok: true, status: "pending", token, poll: CADENCE.heartbeat } };
}

const systemAudit = (db: Db, owner: ConnectorOwner, action: string, entityType: string, entityId: string, changes: object) =>
  db.auditEvent.create({ data: { workspaceId: owner.workspaceId, actorId: owner.ownerId, actorType: "system", action, entityType, entityId, changes } });

interface SyncCounts {
  deals: number;
  newDeals: number;
  balanceDeals: number;
  invalidDeals: number;
  dealConflicts: number;
  positions: number | null;
  orders: number | null;
  snapshot: number;
  rebuild?: Omit<RebuildCounts, "closedKeys">;
}

const exact = (v: string): bigint => {
  const parsed = parseDecimal(v, ".");
  if (typeof parsed === "string") throw new Error(parsed);
  return parsed;
};
/** Exact text of an amount with at most two decimals (validated by the protocol), as numeric(20,2) prints it. */
const money2 = (v: string) => cents(exact(v) / 1_000_000n);
const sameDeal = (stored: Prisma.TradeDealGetPayload<object>, d: SyncDeal) =>
  stored.type === d.type && (stored.positionTicket ?? null) === d.position && stored.rawTime === d.time &&
  big(stored.volume) === exact(d.volume) && big(stored.price) === exact(d.price) && big(stored.profit) === exact(d.profit) &&
  big(stored.commission) === exact(d.commission) && big(stored.swap) === exact(d.swap) && big(stored.fee) === exact(d.fee);

/**
 * One connector message. Everything happens in one transaction as the device's workspace owner: identity and sequence checks, snapshot,
 * open positions and orders, insert-only deals, trade rebuild, events and the connection status. A refused message writes only the refusal
 * on the device (so the page can show Sync failed); it stores no broker data.
 */
export async function ingestBatch(tokenHash: string, batch: SyncBatch | { error: string }): Promise<ConnectorAnswer> {
  let after = async () => {}; // what open pages are told, only once the transaction is committed
  const result = await withConnector("device", tokenHash, async (db, owner) => {
    const [device] = await db.$queryRaw<{ id: string }[]>`SELECT id FROM app.connector_devices WHERE id = ${owner.deviceId}::uuid FOR UPDATE`;
    if (!device) return refuse(401, "revoked", "This connector was revoked. Pair it again in TradeAxis.");
    const d = await db.connectorDevice.findUniqueOrThrow({ where: { id: owner.deviceId } });
    const at = now();
    if (idleTooLong(d, at)) {
      await db.connectorDevice.update({ where: { id: d.id }, data: { status: "revoked", tokenHash: null, revokedAt: at } });
      if (d.accountId) await markDisconnected(db, owner.workspaceId, d.accountId);
      await systemAudit(db, owner, "connector.expired", "connector_device", d.id, { idleDays: DESKTOP.idleDays });
      return refuse(401, "expired", EXPIRED);
    }
    const fail = async (status: 409 | 422, code: string, error: string) => {
      await db.connectorDevice.update({ where: { id: d.id }, data: { lastError: error, lastSeenAt: at } });
      if (d.accountId) await failRun(db, owner, d.accountId, code, at);
      // Open pages show Sync failed once, not at every retry.
      if (d.status === "active" && d.lastError !== error) after = () => announce(owner.workspaceId, "records");
      return refuse(status, code, error);
    };
    if ("error" in batch) return fail(422, "invalid", batch.error);
    // Account switching in the terminal: the message must come from the exact login and server this connector was paired with.
    if (batch.identity.login !== d.mt5Login || serverKeyOf(batch.identity.server) !== d.mt5ServerKey) {
      return fail(409, "identity", `MT5 is signed in to login ${batch.identity.login} on ${batch.identity.server}, not the paired account. Nothing was synchronized.`);
    }
    if (batch.identity.currency !== d.mt5Currency) return fail(409, "identity", "The account currency differs from the paired account. Nothing was synchronized.");
    if (batch.seq <= Number(d.lastSeq)) {
      if (batch.batchId === d.lastBatchId) return { status: 200, body: { ok: true, status: d.status, ack: batch.seq, duplicate: true, poll: CADENCE.heartbeat } } as ConnectorAnswer;
      return refuse(409, "sequence", "This message is older than one already received. It was ignored.");
    }
    if (Math.abs(Date.parse(batch.sentAt) - at.getTime()) > 24 * 3_600_000) return fail(422, "clock", "The PC clock is more than a day off. Correct it; nothing was synchronized.");

    const terminalFields = { terminalBuild: batch.terminal.build, terminalConnected: batch.terminal.connected, serverOffsetMinutes: batch.terminal.offsetMinutes };
    if (d.status === "pending") {
      const throttle = d.lastSeenAt && at.getTime() - d.lastSeenAt.getTime() < CADENCE.heartbeatWrite * 1000;
      if (!throttle) await db.connectorDevice.update({ where: { id: d.id }, data: { lastSeenAt: at, ...terminalFields } });
      return { status: 202, body: { ok: true, status: "pending", ack: 0, poll: CADENCE.heartbeat } } as ConnectorAnswer;
    }
    const accountId = d.accountId!;
    const account = await db.account.findFirst({ where: { id: accountId, workspaceId: owner.workspaceId }, select: { login: true, server: true, currency: true, archivedAt: true, environment: true } });
    if (!account || account.archivedAt) return fail(409, "account", "The TradeAxis account is archived or deleted. Nothing was synchronized.");
    if (account.login.trim() !== d.mt5Login || serverKeyOf(account.server) !== d.mt5ServerKey || account.currency !== d.mt5Currency) {
      return fail(409, "account", "The TradeAxis account's login, server or currency no longer matches this connector. Nothing was synchronized.");
    }
    const connection = await db.accountConnection.findUnique({ where: { workspaceId_accountId: { workspaceId: owner.workspaceId, accountId } } });
    const zone = connection?.brokerTimezone;
    if (!zone) return fail(409, "zone", "The broker time zone is not confirmed. Approve the connector again in TradeAxis.");
    // P2J-R2: a connection code authorizes a saved account before any terminal was seen. Its first message is checked against what the
    // owner chose, before anything is stored: Real/Demo and the broker's clock.
    if (d.mt5TradeMode === null) {
      const problem = firstContactProblem(batch, account.environment, zone, at.getTime());
      if (problem) return fail(409, problem.code, problem.error);
      await db.connectorDevice.update({
        where: { id: d.id },
        data: { mt5TradeMode: batch.identity.tradeMode, mt5MarginMode: batch.identity.marginMode, mt5Company: batch.identity.company || null, mt5Server: batch.identity.server },
      });
    }

    const where = { workspaceId: owner.workspaceId, accountId };
    const counts: SyncCounts = { deals: batch.deals.length, newDeals: 0, balanceDeals: 0, invalidDeals: 0, dealConflicts: 0, positions: null, orders: null, snapshot: 0 };
    const events: Prisma.TradingEventCreateManyInput[] = [];
    const event = (kind: string, key: string, occurredAt: Date, extra: Partial<Prisma.TradingEventCreateManyInput> = {}) =>
      events.push({ ...where, kind, eventKey: key, occurredAt, ...extra });

    // Connection events, from what was actually observed: a gap since the last message, or the terminal's own broker link.
    const gap = d.lastSeenAt && at.getTime() - d.lastSeenAt.getTime() > OFFLINE_AFTER_MS;
    if (gap) {
      const lost = new Date(d.lastSeenAt!.getTime() + OFFLINE_AFTER_MS);
      event("connection_lost", `conn:${d.id}:lost:${lost.toISOString()}`, lost);
      event("connection_restored", `conn:${d.id}:restored:${at.toISOString()}`, at);
    }
    if (!batch.terminal.connected && d.terminalConnected !== false) event("sync_stale", `conn:${d.id}:stale:${at.toISOString()}`, at, { reason: "terminal_disconnected" });
    // P2J-R1: an accepted message means the account is no longer paused (a Resume whose state report was lost still ends the pause).
    if (d.pausedAt) event("sync_resumed", `conn:${d.id}:sync_resumed:${at.toISOString()}`, at);

    // P2J-R1: broker symbol precision, only as MT5 reported it; written only when new or changed.
    if (batch.symbols.length) {
      const known = new Map((await db.accountSymbol.findMany({ where: { ...where, symbol: { in: batch.symbols.map((x) => x.symbol) } } })).map((r) => [r.symbol, r]));
      const fresh = batch.symbols.filter((x) => !known.has(x.symbol));
      if (fresh.length) await db.accountSymbol.createMany({ data: fresh.map((x) => ({ ...where, symbol: x.symbol, digits: x.digits, observedAt: at })), skipDuplicates: true });
      for (const x of batch.symbols) {
        const old = known.get(x.symbol);
        if (old && old.digits !== x.digits) await db.accountSymbol.update({ where: { id: old.id }, data: { digits: x.digits, observedAt: at } });
      }
    }

    // 1. Account snapshot: a new row only when a figure changed or the last one is 15 minutes old (a series for later equity charts).
    if (batch.account) {
      const a = batch.account;
      const last = await db.accountSnapshot.findFirst({ where: { ...where, source: "sync" }, orderBy: { observedAt: "desc" } });
      const same = last && last.balance.toFixed(2) === money2(a.balance) && last.equity?.toFixed(2) === money2(a.equity) && last.floatingPl?.toFixed(2) === money2(a.profit)
        && last.margin?.toFixed(2) === money2(a.margin) && last.freeMargin?.toFixed(2) === money2(a.freeMargin) && last.credit?.toFixed(2) === money2(a.credit)
        && (last.marginLevel?.toFixed(2) ?? null) === (a.marginLevel === null ? null : money2(a.marginLevel));
      const age = last ? at.getTime() - last.observedAt.getTime() : Infinity;
      const floatingOnly = last && last.balance.toFixed(2) === money2(a.balance) && last.credit?.toFixed(2) === money2(a.credit);
      if ((!same && !(floatingOnly && age < FLOATING_SNAPSHOT_MS)) || age > STALE_SNAPSHOT_MS) {
        counts.snapshot = (await db.accountSnapshot.createMany({
          data: [{ ...where, observedAt: at, balance: a.balance, equity: a.equity, floatingPl: a.profit, margin: a.margin, freeMargin: a.freeMargin, marginLevel: a.marginLevel, credit: a.credit, source: "sync" }],
          skipDuplicates: true,
        })).count;
      }
    }

    // 1b. P2J-R1 Live MT5 Data: the account figures of this message, overwritten (never a history row), so the live page shows figures from
    // the same message as the open positions it lists whenever the connector sent both together. live_positions_at marks the newest
    // message that carried the complete position list; account figures sampled in a later message keep their own time. Written only
    // when a figure changed, the message carried positions, or the stored time is older than the heartbeat write interval.
    if (batch.account && connection) {
      const a = batch.account;
      const eq = (v: Prisma.Decimal | null, w: string | null) => (v === null ? w === null : w !== null && v.toFixed(2) === money2(w));
      const same = connection.liveBalance !== null && eq(connection.liveBalance, a.balance) && eq(connection.liveEquity, a.equity)
        && eq(connection.liveFloatingPl, a.profit) && eq(connection.liveMargin, a.margin) && eq(connection.liveFreeMargin, a.freeMargin)
        && eq(connection.liveMarginLevel, a.marginLevel) && eq(connection.liveCredit, a.credit);
      const fresh = connection.liveObservedAt && at.getTime() - connection.liveObservedAt.getTime() < CADENCE.heartbeatWrite * 1000;
      if (!same || batch.positions || !fresh) {
        await db.accountConnection.update({
          where: { id: connection.id },
          data: {
            liveBalance: a.balance, liveEquity: a.equity, liveFloatingPl: a.profit, liveMargin: a.margin, liveFreeMargin: a.freeMargin,
            liveMarginLevel: a.marginLevel, liveCredit: a.credit, liveObservedAt: at, ...(batch.positions && { livePositionsAt: at }),
          },
        });
      }
    }

    // 2. Open positions and pending orders: the message holds the complete list; only differences are written.
    if (batch.positions) {
      counts.positions = batch.positions.length;
      const converted = batch.positions.map((p) => ({ p, at: brokerInstant(p.time, zone) }));
      const stored = new Map((await db.openPosition.findMany({ where })).map((r) => [r.ticket, r]));
      const keep = new Set(batch.positions.map((p) => p.ticket));
      if ([...stored.keys()].some((t) => !keep.has(t))) await db.openPosition.deleteMany({ where: { ...where, ticket: { notIn: [...keep] } } });
      const fresh: Prisma.OpenPositionCreateManyInput[] = [];
      const moved: { id: string; values: PositionValues }[] = [];
      for (const { p, at: openedAt } of converted) {
        if (typeof openedAt === "string") continue;
        const values: PositionValues = {
          symbol: p.symbol, direction: p.type === "buy" ? "Buy" : "Sell", volume: p.volume, openPrice: p.priceOpen, openedAt: new Date(openedAt), rawTime: p.time,
          currentPrice: p.priceCurrent, stopLoss: p.sl, takeProfit: p.tp, profit: p.profit, swap: p.swap, observedAt: at,
        };
        const old = stored.get(p.ticket);
        if (!old) {
          fresh.push({ ...where, ticket: p.ticket, ...values });
          event("position_opened", `position:${p.ticket}:opened`, new Date(openedAt), { positionTicket: p.ticket });
        } else if (changed(old, { ...values })) moved.push({ id: old.id, values });
      }
      if (moved.length) await updatePositions(db, owner.workspaceId, accountId, moved);
      if (fresh.length) await db.openPosition.createMany({ data: fresh, skipDuplicates: true });
    }
    if (batch.orders) {
      counts.orders = batch.orders.length;
      const stored = new Map((await db.pendingOrder.findMany({ where })).map((r) => [r.ticket, r]));
      const kept = new Set(batch.orders.map((o) => o.ticket));
      if ([...stored.keys()].some((t) => !kept.has(t))) await db.pendingOrder.deleteMany({ where: { ...where, ticket: { notIn: [...kept] } } });
      const placedNow: Prisma.PendingOrderCreateManyInput[] = [];
      for (const o of batch.orders) {
        const placed = brokerInstant(o.time, zone);
        const expires = o.expiration ? brokerInstant(o.expiration, zone) : null;
        if (typeof placed === "string" || typeof expires === "string") continue;
        const values = {
          symbol: o.symbol, type: o.type, volume: o.volume, price: o.price, stopLimit: o.stopLimit, stopLoss: o.sl, takeProfit: o.tp, state: o.state,
          placedAt: new Date(placed), rawTime: o.time, expiresAt: expires === null ? null : new Date(expires), observedAt: at,
        };
        const old = stored.get(o.ticket);
        if (!old) placedNow.push({ ...where, ticket: o.ticket, ...values });
        else if (changed(old, values)) await db.pendingOrder.update({ where: { id: old.id }, data: values });
      }
      if (placedNow.length) await db.pendingOrder.createMany({ data: placedNow, skipDuplicates: true });
    }

    // 3. Deals, insert-only. A ticket already stored with different values keeps the stored deal and is reported.
    const tickets = batch.deals.map((x) => x.ticket);
    const known = new Map((tickets.length ? await db.tradeDeal.findMany({ where: { ...where, dealTicket: { in: tickets } } }) : []).map((r) => [r.dealTicket, r]));
    const fresh: Prisma.TradeDealCreateManyInput[] = [];
    const touched = new Set<string>();
    for (const x of batch.deals) {
      if (x.type === "buy_canceled" || x.type === "sell_canceled") continue;
      const old = known.get(x.ticket);
      if (old) {
        if (!sameDeal(old, x)) counts.dealConflicts++;
        if (old.positionTicket && (old.type === "buy" || old.type === "sell")) touched.add(old.positionTicket);
        continue;
      }
      const executed = brokerInstant(x.time, zone);
      if (typeof executed === "string") {
        counts.invalidDeals++;
        continue;
      }
      const trade = x.type === "buy" || x.type === "sell";
      if (trade) {
        const row = toTradeDealRow(x, zone, 1);
        if (typeof row === "string") {
          counts.invalidDeals++;
          continue;
        }
        touched.add(x.position!);
      } else counts.balanceDeals++;
      fresh.push({
        ...where, dealTicket: x.ticket, orderTicket: x.order, positionTicket: x.position, type: x.type, entry: x.entry, executedAt: new Date(executed), symbol: x.symbol,
        volume: x.volume, price: x.price, profit: x.profit, commission: x.commission, swap: x.swap, fee: x.fee, rawTime: x.time, source: "sync", reason: x.reason,
        stopLoss: x.sl, takeProfit: x.tp, riskMoney: x.riskMoney, rewardMoney: x.rewardMoney,
      });
    }
    if (fresh.length) counts.newDeals = (await db.tradeDeal.createMany({ data: fresh, skipDuplicates: true })).count;

    // 4. Trades rebuilt from every stored deal of the touched positions (late, repeated and out-of-order deals included).
    const reported = new Map(batch.deals.filter((x) => x.riskMoney || x.rewardMoney).map((x) => [x.ticket, { risk: x.riskMoney, reward: x.rewardMoney }]));
    const rebuilt = await rebuild(db, owner.workspaceId, accountId, zone, [...touched], new Set(), reported);
    const { closedKeys, ...rebuildCounts } = rebuilt;
    counts.rebuild = rebuildCounts;
    const closed = new Set(closedKeys.map((k) => k.slice("POSITION:".length)));
    for (const x of fresh) {
      if (x.type !== "buy" && x.type !== "sell") continue;
      const base = { dealTicket: x.dealTicket, positionTicket: x.positionTicket ?? null, reason: x.reason ?? null };
      const when = x.executedAt as Date;
      if (x.entry === "in") event("position_opened", `position:${x.positionTicket}:opened`, when, base);
      else {
        if (x.reason === "tp") event("tp_executed", `deal:${x.dealTicket}:tp`, when, base);
        if (x.reason === "sl") event("sl_executed", `deal:${x.dealTicket}:sl`, when, base);
        if (x.reason === "so") event("stop_out", `deal:${x.dealTicket}:so`, when, base);
        const full = closed.has(x.positionTicket!) && !fresh.some((y) => y.positionTicket === x.positionTicket && y.entry !== "in" && (y.executedAt as Date) > when);
        event(full ? "full_close" : "partial_close", `deal:${x.dealTicket}:${full ? "full" : "partial"}`, when, base);
      }
    }
    if (events.length) await db.tradingEvent.createMany({ data: events, skipDuplicates: true });

    // 5. Status. A pure heartbeat writes the device at most once per 50 seconds and creates no sync run.
    const data = batch.deals.length > 0 || batch.positions !== null || batch.orders !== null || counts.snapshot > 0 || batch.history !== null;
    const requested = d.syncRequestedAt !== null;
    const cursor = batch.history?.to && (!connection.cursor || batch.history.to > connection.cursor) ? batch.history.to : connection.cursor;
    const backfillDone = d.backfillDone || (batch.history?.complete ?? false);
    const throttle = !data && !gap && !d.pausedAt && d.lastSeenAt && at.getTime() - d.lastSeenAt.getTime() < CADENCE.heartbeatWrite * 1000 && d.lastError === null
      && d.terminalConnected === batch.terminal.connected;
    if (!throttle) {
      await db.connectorDevice.update({
        where: { id: d.id },
        data: {
          lastSeq: batch.seq, lastBatchId: batch.batchId, lastSeenAt: at, lastSuccessAt: at, lastError: null, backfillDone, ...terminalFields, pausedAt: null,
          ...(requested && batch.history?.complete && { syncRequestedAt: null }),
        },
      });
      await db.accountConnection.update({ where: { id: connection.id }, data: { status: "current", lastSuccessAt: at, cursor } });
    } else {
      await db.connectorDevice.update({ where: { id: d.id }, data: { lastSeq: batch.seq, lastBatchId: batch.batchId } });
    }
    // P2J-R: a run is recorded for history (deals or a history window), not for every few-second refresh of prices and figures.
    if (batch.deals.length > 0 || batch.history !== null) {
      await db.syncRun.create({ data: { workspaceId: owner.workspaceId, connectionId: connection.id, startedAt: at, finishedAt: now(), status: "succeeded", counts: counts as unknown as Prisma.InputJsonValue } });
    }
    // P2J-R1 durable cleanup: held screenshot bytes past their deadline are dropped on every accepted message too, not only when the
    // owner opens TradeAxis (two indexed updates; usually nothing matches).
    await expireCaptures(db, owner.workspaceId);
    after = async () => {
      if ("error" in batch) return;
      const picture = pictureOf(accountId, zone, batch, at.getTime(), false, ordersOf(owner.workspaceId, accountId));
      if (picture) {
        publishPicture(owner.workspaceId, picture, Date.parse(batch.sentAt));
        await put(tokenHash, null, picture, owner.workspaceId, Date.parse(batch.sentAt));
      } else await pause(tokenHash, owner.workspaceId, accountId, false);
      // New deals, and a synchronization that works again after a failure: the page still shows Sync failed.
      if (counts.newDeals > 0 || d.lastError !== null) await announce(owner.workspaceId, "records");
    };
    return {
      status: 200,
      body: {
        ok: true, status: "active", ack: batch.seq, cursor: cursor ?? "", syncRequested: requested && !batch.history?.complete, backfillDone, poll: CADENCE.heartbeat,
        // P2J-R1: the screenshot switches the owner consented to for this account; the connector captures nothing else.
        capture: await effectiveSwitches(db, owner.workspaceId, accountId, connection),
      },
    } as ConnectorAnswer;
  });
  if (result) await after();
  return result ?? refuse(401, "revoked", "This connector is not paired or was revoked. Pair it again in TradeAxis.");
}

/* ---------------- P2J-R1-R: live pictures (never history) ---------------- */

/** The live picture of a message, or null when it does not carry the account figures and positions together. */
function pictureOf(accountId: string, zone: string, batch: SyncBatch, received: number, streaming: boolean, unchanged: LiveOrder[] | null = null): Omit<LivePicture, "changedAt"> | null {
  if (!batch.account || !batch.positions || !(batch.orders || unchanged)) return null;
  const a = batch.account;
  const time = (wall: string) => {
    const at = brokerInstant(wall, zone);
    return typeof at === "string" ? null : new Date(at).toISOString();
  };
  return {
    accountId, receivedAt: new Date(received).toISOString(), streaming, terminalConnected: batch.terminal.connected, paused: false,
    figures: {
      balance: money2(a.balance), equity: money2(a.equity), floatingPl: money2(a.profit), margin: money2(a.margin), freeMargin: money2(a.freeMargin),
      marginLevel: a.marginLevel === null ? null : money2(a.marginLevel), credit: money2(a.credit),
    },
    // A position whose time the zone cannot resolve is left out, as in the saved list.
    positions: batch.positions.flatMap((p) => {
      const openedAt = time(p.time);
      return openedAt === null ? [] : [{
        ticket: p.ticket, symbol: p.symbol, direction: p.type === "buy" ? "Buy" : "Sell", volume: p.volume, openPrice: p.priceOpen, openedAt, currentPrice: p.priceCurrent,
        stopLoss: p.sl, takeProfit: p.tp, profit: p.profit === null ? null : money2(p.profit), swap: p.swap === null ? null : money2(p.swap),
      }];
    }),
    orders: batch.orders === null ? unchanged! : batch.orders.flatMap((o) => {
      const placedAt = time(o.time);
      return placedAt === null ? [] : [{
        ticket: o.ticket, symbol: o.symbol, type: o.type, volume: o.volume, price: o.price, stopLoss: o.sl, takeProfit: o.tp, placedAt,
        expiresAt: o.expiration ? time(o.expiration) : null,
      }];
    }),
    digits: Object.fromEntries(batch.symbols.map((x) => [x.symbol, x.digits])),
  };
}

/**
 * A live message comes every second; its device is not looked up every second. A checked device is checked again after `checkMs` (the
 * current message does not wait for it) and never trusted beyond `trustMs`. Whatever ends or changes a connection calls `forgetDevices`
 * after its commit: this process checks at the next live message, every other one at its next shared write, at most `PUT_MS` later (P2K.7).
 */
const LIVE_TRUST = { checkMs: 30_000, trustMs: 60_000 } as const;

async function checkLiveDevice(tokenHash: string): Promise<LiveDevice | ConnectorAnswer> {
  const before = changeCount();
  const found = await withConnector("device", tokenHash, async (db, owner): Promise<LiveDevice | ConnectorAnswer | null> => {
    const connections = await liveStore.connections(db, owner.workspaceId);
    const d = await db.connectorDevice.findUniqueOrThrow({ where: { id: owner.deviceId } });
    // Revoked between finding its token and reading its row.
    if (d.status === "revoked") return null;
    if (idleTooLong(d, now())) return refuse(401, "expired", EXPIRED);
    const account = d.accountId ? await db.account.findFirst({
      where: { id: d.accountId, workspaceId: owner.workspaceId },
      select: { archivedAt: true, login: true, server: true, currency: true, connection: { select: { brokerTimezone: true } } },
    }) : null;
    const zone = account?.connection?.brokerTimezone;
    if (d.status !== "active" || !d.accountId || !account || account.archivedAt || !zone
      || account.login.trim() !== d.mt5Login || serverKeyOf(account.server) !== d.mt5ServerKey || account.currency !== d.mt5Currency) {
      return refuse(409, "account", "This connector's account is not ready for live figures.");
    }
    return { connections, workspaceId: owner.workspaceId, accountId: d.accountId, login: d.mt5Login, serverKey: d.mt5ServerKey, currency: d.mt5Currency, zone };
  });
  // A connection of this workspace changed meanwhile: what was read may be from before it.
  if (found && "workspaceId" in found && changedSince(found.workspaceId, before)) return checkLiveDevice(tokenHash);
  const result = found ?? refuse(401, "revoked", "This connector is not paired or was revoked. Pair it again in TradeAxis.");
  if ("body" in result) trustedDevices().delete(tokenHash);
  else trustedDevices().set(tokenHash, { device: result, at: Date.now(), checking: false, put: trustedDevices().get(tokenHash)?.put });
  return result;
}

async function trustedLive(tokenHash: string, received: number): Promise<LiveDevice | ConnectorAnswer> {
  const entry = trustedDevices().get(tokenHash);
  if (!entry || received - entry.at >= LIVE_TRUST.trustMs) return checkLiveDevice(tokenHash);
  if (received - entry.at > LIVE_TRUST.checkMs && !entry.checking) {
    entry.checking = true;
    void checkLiveDevice(tokenHash).catch(() => { entry.checking = false; });
  }
  return entry.device;
}

/** One live message: authorized and identity-checked like a synchronization, shown on open pages, never kept as history. */
export async function receiveLive(tokenHash: string, batch: SyncBatch, again = false): Promise<ConnectorAnswer> {
  const received = Date.now();
  const device = await trustedLive(tokenHash, received);
  if ("body" in device) return device;
  if (batch.identity.login !== device.login || serverKeyOf(batch.identity.server) !== device.serverKey || batch.identity.currency !== device.currency) {
    return refuse(409, "identity", "MT5 is signed in to another account than the paired one. Nothing was shown.");
  }
  const sentAt = Date.parse(batch.sentAt);
  if (Math.abs(sentAt - received) > 24 * 3_600_000) return refuse(422, "clock", "The PC clock is more than a day off. Correct it.");
  const picture = pictureOf(device.accountId, device.zone, batch, received, true);
  if (!picture) return refuse(422, "invalid", "A live message needs the account figures, positions and orders.");
  const shown = publishPicture(device.workspaceId, picture, sentAt);

  // P2K.7: the pages open on other server processes. Written when something changed and one of them has such a page, else now and then.
  const entry: TrustedDevice | undefined = trustedDevices().get(tokenHash);
  const now = content(picture);
  const last = entry?.put;
  if (!last || received - last.at >= PUT_MS || (last.elsewhere && last.content !== now)) {
    const answer = await put(tokenHash, device.connections, picture, device.workspaceId, sentAt);
    if (answer.outcome === "recheck" || answer.outcome === "revoked") {
      trustedDevices().delete(tokenHash);
      // The full check says why, or finds that this account's connection is still good. Never more than once per message.
      const checked = await checkLiveDevice(tokenHash);
      if ("body" in checked || again) {
        dropPicture(device.workspaceId, device.accountId);
        return "body" in checked ? checked : refuse(409, "account", "This connector's account is changing. It tries again.");
      }
      return receiveLive(tokenHash, { ...batch }, true);
    }
    if (entry) entry.put = { at: received, content: now, elsewhere: answer.elsewhere, watched: answer.watched };
    return { status: 200, body: { ok: true, shown: shown || again, watched: answer.watched || watched(device.workspaceId) } };
  }
  return { status: 200, body: { ok: true, shown, watched: watched(device.workspaceId) || last.watched } };
}

/** The signed-in owner's workspace, for the live stream. */
export const workspaceIdOf = (viewer: VerifiedClaims) => inWorkspace(viewer, async (_db, workspaceId) => workspaceId);

interface PositionValues {
  symbol: string; direction: string; volume: string; openPrice: string; openedAt: Date; rawTime: string; currentPrice: string | null; stopLoss: string | null;
  takeProfit: string | null; profit: string | null; swap: string | null; observedAt: Date;
}
/** P2J-R1-R: every changed position in one statement. With the database far away, one round trip per position made each message take seconds. */
async function updatePositions(db: Db, workspaceId: string, accountId: string, moved: readonly { id: string; values: PositionValues }[]) {
  const of = <K extends keyof PositionValues>(key: K) => moved.map((m) => m.values[key]);
  await db.$executeRaw`
    UPDATE app.open_positions p SET symbol = v.symbol, direction = v.direction, volume = v.volume, open_price = v.open_price, opened_at = v.opened_at,
      raw_time = v.raw_time, current_price = v.current_price, stop_loss = v.stop_loss, take_profit = v.take_profit, profit = v.profit, swap = v.swap,
      observed_at = ${moved[0].values.observedAt}::timestamptz, updated_at = now()
    FROM unnest(${moved.map((m) => m.id)}::uuid[], ${of("symbol")}::text[], ${of("direction")}::text[], ${of("volume")}::numeric[], ${of("openPrice")}::numeric[],
      ${of("openedAt").map((d) => d.toISOString())}::timestamptz[], ${of("rawTime")}::text[], ${of("currentPrice")}::numeric[], ${of("stopLoss")}::numeric[],
      ${of("takeProfit")}::numeric[], ${of("profit")}::numeric[], ${of("swap")}::numeric[])
      AS v(id, symbol, direction, volume, open_price, opened_at, raw_time, current_price, stop_loss, take_profit, profit, swap)
    WHERE p.id = v.id AND p.workspace_id = ${workspaceId}::uuid AND p.account_id = ${accountId}::uuid`;
}

/** True when any reported value differs from the stored row (observation time aside), so unchanged rows are not rewritten. */
function changed(old: Record<string, unknown>, values: Record<string, unknown>): boolean {
  const norm = (v: unknown) => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : typeof v === "object" ? String(v) : String(v));
  const same = (a: unknown, b: unknown) => {
    const [x, y] = [norm(a), norm(b)];
    if (x === null || y === null) return x === y;
    return /^-?\d+(\.\d+)?$/.test(x) && /^-?\d+(\.\d+)?$/.test(y) ? exact(x) === exact(y) : x === y;
  };
  return Object.entries(values).some(([key, value]) => key !== "observedAt" && !same(old[key], value));
}

async function failRun(db: Db, owner: ConnectorOwner, accountId: string, code: string, at: Date) {
  const connection = await db.accountConnection.findUnique({ where: { workspaceId_accountId: { workspaceId: owner.workspaceId, accountId } }, select: { id: true } });
  if (!connection) return;
  await db.accountConnection.update({ where: { id: connection.id }, data: { status: "error" } });
  await db.syncRun.create({ data: { workspaceId: owner.workspaceId, connectionId: connection.id, startedAt: at, finishedAt: at, status: "failed", errorCode: code } });
}

/* ---------------- P2J-R: TradeAxis Connector (desktop) authorization ---------------- */

export interface DesktopReviewItem {
  /** login|server key: how the browser refers to a detected account. */
  key: string;
  detected: DetectedAccount;
  /** The saved account this MT5 account is, or why none can be connected (with `create` when it simply does not exist yet). */
  match: { accountId: string; label: string; environment: string; type: string } | { problem: string; create: boolean };
  /** The account's confirmed broker zone, else the zone suggested by the observed server time, else none. */
  zone: string | null;
  zoneConfirmed: boolean;
  /** The account already reports through another connector, which this authorization replaces once claimed. */
  replaces: boolean;
  /** MT5 reports Real while TradeAxis says Demo, or the reverse. Shown; the saved classification is never changed. */
  modeMismatch: boolean;
}

export const desktopKey = (identity: { login: string; server: string }) => `${identity.login}|${serverKeyOf(identity.server)}`;

/** What the authorization page shows for the accounts the connector detected: matches are found here, never taken from the link. */
export function reviewDesktop(viewer: VerifiedClaims, detected: readonly DetectedAccount[]): Promise<DesktopReviewItem[]> {
  return inWorkspace(viewer, async (db, workspaceId) => {
    const accounts = await matchAccounts(db, workspaceId);
    const types = new Map((await db.account.findMany({ where: { workspaceId }, select: { id: true, type: true } })).map((a) => [a.id, a.type]));
    const [connections, devices] = await Promise.all([
      db.accountConnection.findMany({ where: { workspaceId }, select: { accountId: true, brokerTimezone: true } }),
      db.connectorDevice.findMany({ where: { workspaceId, status: { in: ["pending", "active"] } }, select: { accountId: true } }),
    ]);
    const zones = new Map(connections.map((c) => [c.accountId, c.brokerTimezone]));
    return detected.map((item) => {
      const { identity } = item;
      const found = detectAccount({ login: identity.login, server: identity.server, currency: identity.currency, environment: identity.tradeMode }, accounts);
      const id = `MT5 login ${identity.login} on ${identity.server} (${identity.currency})`;
      let match: DesktopReviewItem["match"];
      if (found.kind === "found") match = { accountId: found.account.id, label: found.account.label, environment: found.account.environment, type: types.get(found.account.id) ?? "" };
      else if (found.kind === "none") match = { problem: `No saved account is ${id}. Add it under Accounts (choosing Real or Demo and its type), then check again.`, create: true };
      else if (found.kind === "ambiguous") match = { problem: `More than one saved account uses ${id}. Keep one in Accounts, then check again.`, create: false };
      else match = { problem: found.message.replace(/ Nothing was imported\.$/, "").replace("before importing into it", "before connecting it"), create: false };
      const accountId = "accountId" in match ? match.accountId : null;
      const confirmed = accountId ? zones.get(accountId) ?? null : null;
      return {
        key: desktopKey(identity), detected: item, match, zone: confirmed ?? suggestZone(item.offsetMinutes), zoneConfirmed: confirmed !== null,
        replaces: accountId !== null && devices.some((d) => d.accountId === accountId),
        modeMismatch: accountId !== null && (identity.tradeMode === "real") !== ("environment" in match && match.environment === "real"),
      };
    });
  });
}

export interface DesktopPick { key: string; accountId: string; zone: string }

/**
 * The owner approves detected MT5 accounts for one connector request. For each: the saved account is matched again here (the browser's id
 * only confirms which one the owner saw), the broker zone is confirmed, and a one-time claim is stored as a `pairing` device bound to that
 * account and exact identity, valid DESKTOP.claimMinutes. Only the hash of challenge + identity is kept. No data is accepted until the
 * connector claims it, and no account is created or reclassified here.
 */
export function authorizeDesktop(viewer: VerifiedClaims, challenge: string, detected: readonly DetectedAccount[], picks: readonly DesktopPick[]) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    await requireSyncConsent(db, viewer);
    if (!CHALLENGE.test(challenge)) throw new RecordError("invalid", "This authorization link is damaged. Start again in TradeAxis Connector.");
    if (!picks.length) throw new RecordError("invalid", "Choose at least one account to connect.");
    if (new Set(picks.map((p) => p.key)).size !== picks.length) throw new RecordError("invalid", "An account is chosen twice.");
    const accounts = await matchAccounts(db, workspaceId);
    const places = await accountPlaces(db, workspaceId);
    const at = now();
    const expiresAt = new Date(at.getTime() + DESKTOP.claimMinutes * 60_000);
    await db.connectorDevice.deleteMany({ where: { workspaceId, status: "pairing", pairingExpiresAt: { lte: at } } });
    const approved: { accountId: string; label: string }[] = [];
    for (const pick of picks) {
      const item = detected.find((d) => desktopKey(d.identity) === pick.key);
      if (!item) throw new RecordError("invalid", "An account was not in the connector's request. Start again in TradeAxis Connector.");
      if (!isSupportedZone(pick.zone)) throw new RecordError("invalid", `Choose the broker server time zone for MT5 login ${item.identity.login}.`);
      const { identity } = item;
      const found = detectAccount({ login: identity.login, server: identity.server, currency: identity.currency, environment: identity.tradeMode }, accounts);
      if (found.kind !== "found" || found.account.id !== pick.accountId) {
        throw new RecordError("changed", `The saved account for MT5 login ${identity.login} changed. Reload this page and check again.`);
      }
      const accountId = found.account.id;
      if (!places.take(accountId)) throw new RecordError("limited", accountsFull(places.limit));
      // An earlier approval for this account that was never claimed is replaced by this one.
      await db.connectorDevice.deleteMany({ where: { workspaceId, accountId, status: "pairing" } });
      const device = await db.connectorDevice.create({
        data: {
          workspaceId, accountId, status: "pairing", pairingCodeHash: desktopClaimHash(challenge, identity.login, serverKeyOf(identity.server), identity.currency),
          pairingExpiresAt: expiresAt, mt5Login: identity.login, mt5Server: identity.server, mt5ServerKey: serverKeyOf(identity.server),
          mt5Company: identity.company || null, mt5Currency: identity.currency, mt5TradeMode: identity.tradeMode, mt5MarginMode: identity.marginMode,
          serverOffsetMinutes: item.offsetMinutes, approvedAt: at,
        },
        select: { id: true },
      });
      await db.accountConnection.upsert({
        where: { workspaceId_accountId: { workspaceId, accountId } },
        create: { workspaceId, accountId, method: "manual", status: "never", brokerTimezone: pick.zone },
        update: { brokerTimezone: pick.zone },
      });
      await audit(db, viewer, workspaceId, "connector.desktop_approved", "connector_device", device.id, { accountId, zone: pick.zone });
      approved.push({ accountId, label: found.account.label });
    }
    return { approved, expiresAt: expiresAt.toISOString() };
  });
}

export type DesktopClaimResult =
  | { login: string; server: string; status: "active"; token: string; account: { id: string; label: string; environment: string } }
  | { login: string; server: string; status: "waiting" }
  | { login: string; server: string; status: "refused"; error: string };

/**
 * The connector claims its approved accounts with the verifier. Each terminal is claimed in its own transaction, as the workspace owner under
 * row level security: the stored identity must equal what the terminal reports now, the saved account must still match, and the approval
 * becomes an active device with a fresh token (returned once, stored as a hash). Any other connector of that account is revoked.
 */
export async function claimDesktop(request: DesktopClaim): Promise<DesktopClaimResult[]> {
  const challenge = challengeOf(request.verifier);
  const results: DesktopClaimResult[] = [];
  const hashOf = (i: DesktopClaim["terminals"][number]["identity"]) => desktopClaimHash(challenge, i.login, serverKeyOf(i.server), i.currency);
  // The app asks every few seconds until the owner approves: one statement answers for all its terminals.
  const approved = await livePairings(request.terminals.map((t) => hashOf(t.identity)));
  for (const { identity, terminal } of request.terminals) {
    const base = { login: identity.login, server: identity.server };
    const hash = hashOf(identity);
    if (!approved.has(hash)) {
      results.push({ ...base, status: "waiting" });
      continue;
    }
    const token = newDeviceToken();
    let workspaceId = "";
    const outcome = await withConnector("pairing", hash, async (db, owner): Promise<DesktopClaimResult> => {
      workspaceId = owner.workspaceId;
      const d = await db.connectorDevice.findUniqueOrThrow({ where: { id: owner.deviceId } });
      if (!d.accountId || d.mt5Login !== identity.login || d.mt5ServerKey !== serverKeyOf(identity.server) || d.mt5Currency !== identity.currency) {
        return { ...base, status: "waiting" };
      }
      const refuse = async (error: string): Promise<DesktopClaimResult> => {
        await db.connectorDevice.delete({ where: { id: d.id } });
        await systemAudit(db, owner, "connector.desktop_refused", "account", d.accountId!, { reason: error.slice(0, 120) });
        return { ...base, status: "refused", error };
      };
      if (d.mt5TradeMode !== identity.tradeMode) return refuse("MT5 now reports a different account type (Real/Demo) than the one approved. Authorize it again.");
      const account = await db.account.findFirst({ where: { id: d.accountId, workspaceId: owner.workspaceId }, select: { id: true, label: true, login: true, server: true, currency: true, environment: true, archivedAt: true } });
      if (!account || account.archivedAt || account.login.trim() !== identity.login || serverKeyOf(account.server) !== serverKeyOf(identity.server) || account.currency !== identity.currency) {
        return refuse("The saved TradeAxis account no longer matches this MT5 account. Check it under Accounts, then authorize again.");
      }
      const places = await accountPlaces(db, owner.workspaceId);
      if (!places.take(account.id)) return refuse(accountsFull(places.limit));
      const at = now();
      const others = await db.connectorDevice.updateMany({
        where: { workspaceId: owner.workspaceId, accountId: account.id, status: { in: ["pending", "active"] }, id: { not: d.id } },
        data: { status: "revoked", tokenHash: null, revokedAt: at },
      });
      await db.connectorDevice.update({
        where: { id: d.id },
        data: {
          status: "active", pairingCodeHash: null, pairingExpiresAt: null, tokenHash: sha256(token), mt5Server: identity.server, mt5Company: identity.company || null,
          mt5MarginMode: identity.marginMode, serverOffsetMinutes: terminal.offsetMinutes ?? d.serverOffsetMinutes, terminalBuild: terminal.build,
          terminalConnected: terminal.connected, pairedAt: at, lastSeenAt: at, lastError: null,
        },
      });
      await db.accountConnection.update({
        where: { workspaceId_accountId: { workspaceId: owner.workspaceId, accountId: account.id } },
        data: { method: "agent", status: "never" },
      });
      await systemAudit(db, owner, "connector.desktop_claimed", "connector_device", d.id, { accountId: account.id, replaced: others.count });
      return { ...base, status: "active", token, account: { id: account.id, label: account.label, environment: account.environment } };
    });
    if (outcome?.status === "active") await forgetDevices(workspaceId); // a claim replaces the account's earlier connector
    results.push(outcome ?? { ...base, status: "waiting" });
  }
  return results;
}

/* ---------------- P2J-R2: the dashboard's connection code ---------------- */

export interface ConnectPick { accountId: string; zone: string }

const onlyDigits = /^\d{1,20}$/;
/** Serializes creating, cancelling and redeeming connection codes of one workspace, so a code is replaced or used, never both. */
const lockCodes = (db: Db, workspaceId: string) =>
  db.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtextextended(${`connect_code:${workspaceId}`}, 0))) AS l`;
/** Rows of a connection code nobody redeemed: they name an account but, unlike a browser authorization, no detected MT5 login. */
const unredeemed = (workspaceId: string) => ({ workspaceId, status: "pairing", accountId: { not: null }, mt5Login: null }) as const;

/**
 * One connection code for the accounts the owner selected. Only per-account hashes are stored; the code is returned once. Every earlier
 * code of the workspace that was not redeemed stops working. A connection that works now is kept until the code is redeemed.
 */
export function createConnectCode(viewer: VerifiedClaims, picks: readonly ConnectPick[]) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    await requireSyncConsent(db, viewer);
    if (!picks.length) throw new RecordError("invalid", "Select at least one account.");
    if (picks.length > CONNECT_CODE.maxAccounts) throw new RecordError("invalid", `Select at most ${CONNECT_CODE.maxAccounts} accounts for one code.`);
    if (new Set(picks.map((p) => p.accountId)).size !== picks.length) throw new RecordError("invalid", "An account is selected twice.");
    await lockCodes(db, workspaceId);
    const accounts = await db.account.findMany({ where: { workspaceId }, select: { id: true, label: true, login: true, server: true, currency: true, platform: true, archivedAt: true } });
    const zones = new Map((await db.accountConnection.findMany({ where: { workspaceId }, select: { accountId: true, brokerTimezone: true, lastSuccessAt: true } })).map((c) => [c.accountId, c]));
    const at = now();
    const expiresAt = new Date(at.getTime() + CONNECT_CODE.minutes * 60_000);
    const places = await accountPlaces(db, workspaceId);
    if (picks.some((p) => !places.take(p.accountId))) throw new RecordError("limited", accountsFull(places.limit));
    await db.connectorDevice.deleteMany({ where: { OR: [unredeemed(workspaceId), { workspaceId, status: "pairing", pairingExpiresAt: { lte: at } }] } });
    const code = newConnectCode();
    const devices: { deviceId: string; accountId: string }[] = [];
    for (const [slot, pick] of picks.entries()) {
      const account = accounts.find((a) => a.id === pick.accountId);
      if (!account || account.archivedAt) throw new RecordError("changed", "A selected account is archived or no longer exists. Reload the page.");
      const same = accounts.filter((a) => !a.archivedAt && a.login.trim() === account.login.trim() && serverKeyOf(a.server) === serverKeyOf(account.server));
      if (account.platform !== "MT5" || !onlyDigits.test(account.login.trim()) || !serverKeyOf(account.server)) {
        throw new RecordError("invalid", `${account.label} has no complete MT5 login and server. Correct it in Accounts first.`);
      }
      if (same.length > 1) throw new RecordError("invalid", `More than one saved account uses the MT5 login of ${account.label}. Keep one in Accounts first.`);
      // A zone that already dated synchronized records is never changed here: those times would no longer agree with new ones.
      const known = zones.get(account.id);
      const zone = known?.lastSuccessAt && known.brokerTimezone ? known.brokerTimezone : pick.zone;
      if (!isSupportedZone(zone)) throw new RecordError("invalid", `Choose the broker server time zone of ${account.label}.`);
      // An older browser authorization of this account that was never claimed is replaced as well.
      await db.connectorDevice.deleteMany({ where: { workspaceId, accountId: account.id, status: "pairing" } });
      const device = await db.connectorDevice.create({
        data: { workspaceId, accountId: account.id, status: "pairing", pairingCodeHash: connectCodeHash(code, slot), pairingExpiresAt: expiresAt, approvedAt: at },
        select: { id: true },
      });
      await db.accountConnection.upsert({
        where: { workspaceId_accountId: { workspaceId, accountId: account.id } },
        create: { workspaceId, accountId: account.id, method: "manual", status: "never", brokerTimezone: zone },
        update: { brokerTimezone: zone },
      });
      await audit(db, viewer, workspaceId, "connector.code_created", "connector_device", device.id, { accountId: account.id, zone });
      devices.push({ deviceId: device.id, accountId: account.id });
    }
    return { code, expiresAt: expiresAt.toISOString(), devices };
  });
}

/** The owner cancels the waiting code. A code that was redeemed meanwhile is not touched. */
export function cancelConnectCode(viewer: VerifiedClaims) {
  return inWorkspace(viewer, async (db, workspaceId) => {
    await lockCodes(db, workspaceId);
    const { count } = await db.connectorDevice.deleteMany({ where: unredeemed(workspaceId) });
    if (count) await audit(db, viewer, workspaceId, "connector.code_cancelled", "workspace", workspaceId, { accounts: count });
    return connectorDataOf(db, workspaceId);
  });
}

export interface ConnectedAccount { id: string; label: string; environment: string; login: string; server: string; currency: string; token: string }
export interface Redeemed { accounts: ConnectedAccount[]; refused: { label: string; error: string }[] }

/**
 * TradeAxis Connector redeems a connection code: in one transaction every account of the code becomes an active device with its own token
 * (returned once, stored as a hash) and its earlier connector is revoked; or, for a wrong, expired, replaced or used code, nothing happens
 * and the answer is null for all four alike. An account that changed since the code was made is refused by name; the others connect.
 */
export async function redeemConnectCode(code: string): Promise<Redeemed | null> {
  const hashes = Array.from({ length: CONNECT_CODE.maxAccounts }, (_, slot) => connectCodeHash(code, slot));
  let owner: ConnectorOwner | null = null;
  const result = await withConnector("pairing", hashes[0], async (db, found): Promise<Redeemed | null> => {
    owner = found;
    const { workspaceId } = found;
    await lockCodes(db, workspaceId);
    // Read again under the lock: a second redemption or a new code may have won meanwhile.
    const rows = await db.connectorDevice.findMany({ where: { ...unredeemed(workspaceId), pairingCodeHash: { in: hashes }, pairingExpiresAt: { gt: now() } } });
    if (!rows.length) return null;
    rows.sort((a, b) => hashes.indexOf(a.pairingCodeHash!) - hashes.indexOf(b.pairingCodeHash!));
    const all = await db.account.findMany({ where: { workspaceId, archivedAt: null }, select: { id: true, label: true, login: true, server: true, currency: true, environment: true } });
    const out: Redeemed = { accounts: [], refused: [] };
    const places = await accountPlaces(db, workspaceId);
    const at = now();
    for (const row of rows) {
      const account = all.find((a) => a.id === row.accountId);
      const login = account?.login.trim() ?? "";
      const twins = all.filter((a) => a.login.trim() === login && serverKeyOf(a.server) === serverKeyOf(account?.server ?? ""));
      if (!account || !onlyDigits.test(login) || twins.length !== 1) {
        await db.connectorDevice.delete({ where: { id: row.id } });
        out.refused.push({ label: account?.label ?? "An archived account", error: "It changed in TradeAxis after the code was made. Check it under Accounts, then make a new code." });
        continue;
      }
      if (!places.take(account.id)) {
        await db.connectorDevice.delete({ where: { id: row.id } });
        out.refused.push({ label: account.label, error: accountsFull(places.limit) });
        continue;
      }
      const token = newDeviceToken();
      const others = await db.connectorDevice.updateMany({
        where: { workspaceId, accountId: account.id, status: { in: ["pending", "active"] }, id: { not: row.id } },
        data: { status: "revoked", tokenHash: null, revokedAt: at },
      });
      // No terminal was seen yet: trade mode, company and last_seen_at stay empty until the account's first message (ingestBatch).
      await db.connectorDevice.update({
        where: { id: row.id },
        data: {
          status: "active", pairingCodeHash: null, pairingExpiresAt: null, tokenHash: sha256(token), pairedAt: at, lastError: null,
          mt5Login: login, mt5Server: account.server, mt5ServerKey: serverKeyOf(account.server), mt5Currency: account.currency,
        },
      });
      await db.accountConnection.update({ where: { workspaceId_accountId: { workspaceId, accountId: account.id } }, data: { method: "agent", status: "never" } });
      await systemAudit(db, found, "connector.code_redeemed", "connector_device", row.id, { accountId: account.id, replaced: others.count });
      out.accounts.push({ id: account.id, label: account.label, environment: account.environment, login, server: account.server, currency: account.currency, token });
    }
    return out;
  });
  if (result && owner) {
    const { workspaceId } = owner as ConnectorOwner;
    await forgetDevices(workspaceId); // the accounts' earlier connectors are replaced
    await announce(workspaceId, "records");
  }
  return result;
}

/** Why the first message of an account authorized by a connection code cannot be accepted; null when it matches what the owner chose. */
function firstContactProblem(batch: SyncBatch, environment: string, zone: string, at: number): { code: string; error: string } | null {
  const real = batch.identity.tradeMode === "real";
  if (real !== (environment === "real")) {
    return { code: "mode", error: `MT5 reports a ${real ? "Real" : "Demo"} account, but it is saved as ${real ? "Demo" : "Real"} in TradeAxis. Correct it under Accounts, then sync again. Nothing was synchronized.` };
  }
  const { offsetMinutes } = batch.terminal;
  if (offsetMinutes === null) return null; // closed market: the clock cannot be observed, so the owner's choice stands
  const shown = brokerInstant(mt5Wall(at + offsetMinutes * 60_000), zone);
  if (typeof shown === "number" && Math.abs(shown - at) <= 10 * 60_000) return null;
  const hours = `UTC${offsetMinutes < 0 ? "-" : "+"}${Math.abs(offsetMinutes) / 60}`;
  return { code: "zone", error: `The MT5 server clock is at ${hours}, which is not the broker time zone chosen in TradeAxis. Make a new connection code and choose another time zone. Nothing was synchronized.` };
}

/** The connector disconnects itself ("Disconnect" in the app): its token stops working at once; every synchronized record stays. */
export async function revokeSelf(tokenHash: string): Promise<boolean> {
  const ended: Ended = [];
  let workspaceId = "";
  const done = await withConnector("device", tokenHash, async (db, owner) => {
    workspaceId = owner.workspaceId;
    const d = await db.connectorDevice.findUniqueOrThrow({ where: { id: owner.deviceId }, select: { id: true, accountId: true } });
    await db.connectorDevice.update({ where: { id: d.id }, data: { status: "revoked", tokenHash: null, pairingCodeHash: null, revokedAt: now() } });
    if (d.accountId) await markDisconnected(db, owner.workspaceId, d.accountId);
    await systemAudit(db, owner, "connector.revoked_by_device", "connector_device", d.id, {});
    if (d.accountId) ended.push({ workspaceId: owner.workspaceId, accountId: d.accountId });
    return true;
  });
  if (done) {
    await forgetDevices(workspaceId);
    dropEnded(ended);
  }
  return done === true;
}
