import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, test, vi } from "vitest";
import { firmKey, parseAccountFields } from "@/lib/accounts/account-input";
import { CONNECT_CODE, parseBatch } from "@/lib/connector/protocol";

/*
 * P2J-R2 database tests: the dashboard's connection code. Creation, hashing, expiry, single use, replacement, concurrency, workspace
 * isolation, account scope, first contact, sequential switching and several terminals, as the restricted app role under row level security
 * on a disposable database. Synthetic accounts only.
 */

type Connector = typeof import("@/server/dal/connector");
const admin = new Client(inject("adminUrl"));
let connector: Connector;
let auth: typeof import("@/server/connector-auth");
let accounts: typeof import("@/server/dal/accounts");
let openWorkspace: typeof import("@/server/dal/workspace").openWorkspace;

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("TRADEAXIS_OWNER_ID", randomUUID());
  vi.stubEnv("DATABASE_URL", inject("appUrl"));
  connector = await import("@/server/dal/connector");
  auth = await import("@/server/connector-auth");
  accounts = await import("@/server/dal/accounts");
  ({ openWorkspace } = await import("@/server/dal/workspace"));
  await admin.connect();
});
afterAll(() => admin.end());

type Viewer = { sub: string };
type Account = { id: string; login: string; server: string; label: string };
const rowsOf = async (accountId: string) => (await admin.query("SELECT * FROM app.connector_devices WHERE account_id = $1 ORDER BY created_at", [accountId])).rows;
const count = async (table: string, accountId: string) => Number((await admin.query(`SELECT count(*) AS n FROM app.${table} WHERE account_id = $1`, [accountId])).rows[0].n);

async function newUser() {
  const viewer = { sub: randomUUID() };
  await openWorkspace(viewer);
  return viewer;
}
async function addAccount(viewer: Viewer, raw: Record<string, string> = {}): Promise<Account> {
  const parsed = parseAccountFields(
    {
      type: "Prop Evaluation", provider: "Synthetic Prop", label: `Synthetic ${Math.random()}`, login: String(100_000 + Math.floor(Math.random() * 1e8)),
      server: "Synthetic-Demo", status: "Active", size: "50000", openedOn: "2026-11-01", openingBalance: "", environment: "demo", stage: "Free Trial", ...raw,
    },
    "2026-12-23",
  );
  if ("error" in parsed) throw new Error(parsed.error);
  return (await accounts.createAccount(viewer, parsed.value, firmKey(parsed.value.providerName))).account;
}
const pick = (a: Account, zone = "UTC") => ({ accountId: a.id, zone });
const money = { balance: "50000.00", equity: "50010.00", profit: "10.00", margin: "120.00", freeMargin: "49890.00", marginLevel: "41675.00", credit: "0.00" };
const seqs = new Map<string, number>();
function send(token: string, a: Account, over: Record<string, unknown> = {}, tradeMode = "demo", offsetMinutes: number | null = 0) {
  const seq = (seqs.get(token) ?? 0) + 1;
  seqs.set(token, seq);
  return connector.ingestBatch(auth.sha256(token), parseBatch({
    v: 1, batchId: randomUUID(), seq, sentAt: new Date().toISOString(),
    identity: { login: a.login, server: a.server, company: "Synthetic Broker Ltd", currency: "USD", tradeMode, marginMode: "hedging" },
    terminal: { build: 5100, connected: true, offsetMinutes }, account: money, deals: [], ...over,
  }));
}
const history = { history: { from: "1970.01.01 00:00:00", to: "2026.12.20 09:00:00", complete: true } };
const position = (ticket: string) => ({
  positions: [{ ticket, symbol: "EURUSD", type: "buy", volume: "1", priceOpen: "1.1", time: "2026.12.20 08:00:00", priceCurrent: "1.1002", sl: null, tp: null, profit: "20.00", swap: "0.00" }],
  orders: [],
});

describe("creating a connection code", () => {
  test("one code for several accounts; only hashes are stored, never the code", async () => {
    const viewer = await newUser();
    const [a, b] = [await addAccount(viewer), await addAccount(viewer)];
    const made = await connector.createConnectCode(viewer, [pick(a), pick(b, "MT5/NewYork+7")]);
    expect(made.code).toMatch(/^[A-HJ-KM-NP-Z2-9]{12}$/);
    const life = Date.parse(made.expiresAt) - Date.now();
    expect(life).toBeGreaterThan(9 * 60_000);
    expect(life).toBeLessThanOrEqual(CONNECT_CODE.minutes * 60_000);
    const rows = [...(await rowsOf(a.id)), ...(await rowsOf(b.id))];
    expect(rows.map((r) => r.status)).toEqual(["pairing", "pairing"]);
    expect(rows.map((r) => r.pairing_code_hash)).toEqual([auth.connectCodeHash(made.code, 0), auth.connectCodeHash(made.code, 1)]);
    const audits = (await admin.query("SELECT changes FROM app.audit_events WHERE action = 'connector.code_created'")).rows;
    expect(JSON.stringify([rows, audits])).not.toContain(made.code);
  });

  test("codes do not repeat", () => {
    const codes = new Set(Array.from({ length: 2_000 }, () => auth.newConnectCode()));
    expect(codes.size).toBe(2_000);
  });

  test("another workspace's, archived, repeated or incomplete choices are refused and nothing is stored", async () => {
    const [viewer, other] = [await newUser(), await newUser()];
    const [mine, theirs] = [await addAccount(viewer), await addAccount(other)];
    await expect(connector.createConnectCode(viewer, [])).rejects.toThrow("at least one");
    await expect(connector.createConnectCode(viewer, [pick(mine), pick(theirs)])).rejects.toThrow("no longer exists");
    await expect(connector.createConnectCode(viewer, [pick(mine), pick(mine)])).rejects.toThrow("twice");
    await expect(connector.createConnectCode(viewer, [pick(mine, "")])).rejects.toThrow("time zone");
    await expect(connector.createConnectCode(viewer, Array.from({ length: CONNECT_CODE.maxAccounts + 1 }, () => ({ accountId: randomUUID(), zone: "UTC" })))).rejects.toThrow("at most");
    await admin.query("UPDATE app.accounts SET archived_at = now() WHERE id = $1", [mine.id]);
    await expect(connector.createConnectCode(viewer, [pick(mine)])).rejects.toThrow("archived");
    expect(await rowsOf(mine.id)).toEqual([]);
    expect(await rowsOf(theirs.id)).toEqual([]);
  });

  test("a zone that dated synchronized records is kept", async () => {
    const viewer = await newUser();
    const a = await addAccount(viewer);
    const first = (await connector.redeemConnectCode((await connector.createConnectCode(viewer, [pick(a, "UTC")])).code))!;
    expect((await send(first.accounts[0].token, a, history)).status).toBe(200);
    await connector.createConnectCode(viewer, [pick(a, "Asia/Manila")]);
    expect((await admin.query("SELECT broker_timezone FROM app.account_connections WHERE account_id = $1", [a.id])).rows[0].broker_timezone).toBe("UTC");
  });
});

describe("redeeming a connection code", () => {
  test("every selected account gets its own token; an account that was not selected gets nothing", async () => {
    const viewer = await newUser();
    const [a, b, left] = [await addAccount(viewer), await addAccount(viewer), await addAccount(viewer)];
    const { code } = await connector.createConnectCode(viewer, [pick(a), pick(b)]);
    const result = (await connector.redeemConnectCode(code))!;
    expect(result.refused).toEqual([]);
    expect(result.accounts.map((x) => x.id)).toEqual([a.id, b.id]);
    expect(result.accounts[0]).toMatchObject({ label: a.label, environment: "demo", login: a.login, server: a.server, currency: "USD" });
    expect(new Set(result.accounts.map((x) => x.token)).size).toBe(2);
    expect(await rowsOf(left.id)).toEqual([]);
    const [row] = await rowsOf(a.id);
    expect(row).toMatchObject({ status: "active", pairing_code_hash: null, pairing_expires_at: null, token_hash: auth.sha256(result.accounts[0].token), last_seen_at: null });
    expect(JSON.stringify(await rowsOf(a.id))).not.toContain(result.accounts[0].token);
    // Authorized is not connected: nothing was received from MT5 yet.
    expect((await connector.listConnectorData(viewer)).sync[a.id].state).toBe("connecting");
    // One account's token never writes another account, even inside the same code.
    expect((await send(result.accounts[0].token, b, history)).status).toBe(409);
    expect(await count("open_positions", b.id)).toBe(0);
  });

  test("a code works once, also when two connectors use it at the same moment", async () => {
    const viewer = await newUser();
    const a = await addAccount(viewer);
    const { code } = await connector.createConnectCode(viewer, [pick(a)]);
    const results = await Promise.all([1, 2, 3].map(() => connector.redeemConnectCode(code)));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await connector.redeemConnectCode(code)).toBeNull();
    expect((await rowsOf(a.id)).filter((r) => r.status === "active")).toHaveLength(1);
  });

  test("expired, replaced, cancelled and unknown codes find nothing", async () => {
    const viewer = await newUser();
    const [a, b] = [await addAccount(viewer), await addAccount(viewer)];
    const old = await connector.createConnectCode(viewer, [pick(a)]);
    const fresh = await connector.createConnectCode(viewer, [pick(b)]);
    expect(await connector.redeemConnectCode(old.code)).toBeNull(); // replaced, although it named another account
    expect(await rowsOf(a.id)).toEqual([]);
    await admin.query("UPDATE app.connector_devices SET pairing_expires_at = now() - interval '1 second' WHERE account_id = $1", [b.id]);
    expect(await connector.redeemConnectCode(fresh.code)).toBeNull();
    const cancelled = await connector.createConnectCode(viewer, [pick(a)]);
    await connector.cancelConnectCode(viewer);
    expect(await connector.redeemConnectCode(cancelled.code)).toBeNull();
    expect(await connector.redeemConnectCode("AAAABBBBCCCC")).toBeNull();
  });

  test("a code is neither an Expert Advisor pairing code nor the reverse", async () => {
    const viewer = await newUser();
    const a = await addAccount(viewer);
    const { code } = await connector.createConnectCode(viewer, [pick(a)]);
    const identity = { login: a.login, server: a.server, company: "", currency: "USD", tradeMode: "demo", marginMode: "hedging" } as const;
    const terminal = { build: 5100, connected: true, offsetMinutes: 0 };
    expect((await connector.pairConnector({ v: 1, code, identity, terminal })).status).toBe(401);
    const pairing = await connector.createPairing(viewer);
    expect(await connector.redeemConnectCode(pairing.code)).toBeNull();
    expect(await connector.redeemConnectCode(code)).not.toBeNull(); // the Expert Advisor's code did not replace it
  });

  test("an account archived after the code was made is refused by name; the others connect", async () => {
    const viewer = await newUser();
    const [a, b] = [await addAccount(viewer), await addAccount(viewer)];
    const { code } = await connector.createConnectCode(viewer, [pick(a), pick(b)]);
    await admin.query("UPDATE app.accounts SET archived_at = now() WHERE id = $1", [a.id]);
    const result = (await connector.redeemConnectCode(code))!;
    expect(result.accounts.map((x) => x.id)).toEqual([b.id]);
    expect(result.refused).toHaveLength(1);
    expect(await rowsOf(a.id)).toEqual([]);
  });

  test("the working connector stays until the new code is redeemed, then its token is refused", async () => {
    const viewer = await newUser();
    const a = await addAccount(viewer);
    const first = (await connector.redeemConnectCode((await connector.createConnectCode(viewer, [pick(a)])).code))!.accounts[0].token;
    expect((await send(first, a, history)).status).toBe(200);
    const { code } = await connector.createConnectCode(viewer, [pick(a)]);
    expect((await send(first, a)).status).toBe(200);
    const second = (await connector.redeemConnectCode(code))!.accounts[0].token;
    expect((await send(first, a)).status).toBe(401);
    expect((await send(second, a, history)).status).toBe(200);
  });

  test("revoking one account leaves the other account of the same code connected", async () => {
    const viewer = await newUser();
    const [a, b] = [await addAccount(viewer), await addAccount(viewer)];
    const { accounts: [x, y] } = (await connector.redeemConnectCode((await connector.createConnectCode(viewer, [pick(a), pick(b)])).code))!;
    await connector.disconnectAccount(viewer, a.id);
    expect((await send(x.token, a, history)).status).toBe(401);
    expect((await send(y.token, b, history)).status).toBe(200);
  });

  test("a token that was never used expires after 90 days", async () => {
    const viewer = await newUser();
    const a = await addAccount(viewer);
    const { accounts: [x] } = (await connector.redeemConnectCode((await connector.createConnectCode(viewer, [pick(a)])).code))!;
    await admin.query("UPDATE app.connector_devices SET paired_at = now() - interval '91 days' WHERE account_id = $1", [a.id]);
    expect(await send(x.token, a, history)).toMatchObject({ status: 401, body: { code: "expired" } });
  });
});

describe("the first message of an account", () => {
  test("Real/Demo and the broker clock must match what the owner chose; nothing is stored before", async () => {
    const viewer = await newUser();
    const a = await addAccount(viewer);
    const { accounts: [x] } = (await connector.redeemConnectCode((await connector.createConnectCode(viewer, [pick(a, "UTC")])).code))!;
    expect(await send(x.token, a, { ...history, ...position("1") }, "real")).toMatchObject({ status: 409, body: { code: "mode" } });
    expect(await send(x.token, a, { ...history, ...position("1") }, "demo", 120)).toMatchObject({ status: 409, body: { code: "zone" } });
    expect(await count("open_positions", a.id)).toBe(0);
    expect(await count("account_snapshots", a.id)).toBe(0);
    expect((await connector.listConnectorData(viewer)).sync[a.id].state).toBe("failed");
    // The wrong zone never dated a record, so a new code may name the right one.
    const again = (await connector.redeemConnectCode((await connector.createConnectCode(viewer, [pick(a, "Asia/Manila")])).code))!;
    expect((await send(again.accounts[0].token, a, { ...history, ...position("1") }, "demo", 480)).status).toBe(200);
    expect((await rowsOf(a.id)).find((r) => r.status === "active")).toMatchObject({ mt5_trade_mode: "demo", mt5_company: "Synthetic Broker Ltd" });
  });

  test("one terminal, two accounts in turn: each keeps its own records and the inactive one its last data", async () => {
    const viewer = await newUser();
    const [a, b] = [await addAccount(viewer), await addAccount(viewer)];
    const { accounts: [x, y] } = (await connector.redeemConnectCode((await connector.createConnectCode(viewer, [pick(a), pick(b)])).code))!;
    const deals = (n: number) => ({ ...history, deals: [
      { ticket: `${n}1`, order: `${n}5`, position: `${n}`, time: "2026.12.19 08:00:00", type: "buy", entry: "in", symbol: "EURUSD", volume: "1", price: "1.1", profit: "0.00", commission: "0.00", swap: "0.00", fee: "0.00", sl: null, tp: null, reason: "client", riskMoney: null, rewardMoney: null },
      { ticket: `${n}2`, order: `${n}6`, position: `${n}`, time: "2026.12.19 09:00:00", type: "sell", entry: "out", symbol: "EURUSD", volume: "1", price: "1.101", profit: "100.00", commission: "0.00", swap: "0.00", fee: "0.00", sl: null, tp: null, reason: "client", riskMoney: null, rewardMoney: null },
    ] });
    expect((await send(x.token, a, { ...deals(10), ...position("10") })).status).toBe(200);
    expect((await connector.listConnectorData(viewer)).sync).toMatchObject({ [a.id]: { state: "connected" }, [b.id]: { state: "connecting" } });
    expect((await send(y.token, b, { ...deals(20), ...position("20") })).status).toBe(200);
    // Back to the first account: the same history again creates no second trade or deal.
    expect((await send(x.token, a, deals(10))).status).toBe(200);
    for (const account of [a, b]) {
      expect(await count("trades", account.id)).toBe(1);
      expect(await count("trade_deals", account.id)).toBe(2);
      expect(await count("open_positions", account.id)).toBe(1);
    }
  });

  test("several terminals at once stay independent", async () => {
    const viewer = await newUser();
    const list = [await addAccount(viewer), await addAccount(viewer), await addAccount(viewer)];
    const result = (await connector.redeemConnectCode((await connector.createConnectCode(viewer, list.map((a) => pick(a)))).code))!;
    const answers = await Promise.all(result.accounts.map((x, i) => send(x.token, list[i], { ...history, ...position(String(i + 1)) })));
    expect(answers.map((r) => r.status)).toEqual([200, 200, 200]);
    const { sync } = await connector.listConnectorData(viewer);
    expect(list.map((a) => sync[a.id].state)).toEqual(["connected", "connected", "connected"]);
  });
});
