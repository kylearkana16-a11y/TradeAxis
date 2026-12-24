import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, test, vi } from "vitest";
import { firmKey, parseAccountFields } from "@/lib/accounts/account-input";
import { parseBatch, parseDesktopClaim, parseDetected, type DetectedAccount } from "@/lib/connector/protocol";

/*
 * P2J-R database tests: TradeAxis Connector (desktop) browser authorization, claims, multi-account synchronization, self-revocation, token
 * expiry and snapshot storage, as the restricted app role under row level security, on a disposable database. Synthetic accounts only.
 * Letters refer to the P2J-R test list.
 */

type Connector = typeof import("@/server/dal/connector");
const admin = new Client(inject("adminUrl"));
let connector: Connector;
let sha256: (s: string) => string;
let accounts: typeof import("@/server/dal/accounts");
let openWorkspace: typeof import("@/server/dal/workspace").openWorkspace;

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("TRADEAXIS_OWNER_ID", randomUUID());
  vi.stubEnv("DATABASE_URL", inject("appUrl"));
  connector = await import("@/server/dal/connector");
  ({ sha256 } = await import("@/server/connector-auth"));
  accounts = await import("@/server/dal/accounts");
  ({ openWorkspace } = await import("@/server/dal/workspace"));
  await admin.connect();
});
afterAll(() => admin.end());

type Viewer = { sub: string };
type Account = { id: string; login: string; server: string; label: string };
const count = async (sql: string, args: unknown[] = []) => Number((await admin.query(sql, args)).rows[0].n);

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

const terminal = { build: 5100, connected: true, offsetMinutes: 120 };
const identityOf = (a: Pick<Account, "login" | "server">, over: Record<string, string> = {}) =>
  ({ login: a.login, server: a.server, company: "Synthetic Broker Ltd", currency: "USD", tradeMode: "demo", marginMode: "hedging", ...over }) as const;
const detectedOf = (a: Pick<Account, "login" | "server">, over: Record<string, string> = {}): DetectedAccount =>
  ({ identity: identityOf(a, over) as DetectedAccount["identity"], offsetMinutes: 120, terminal: "Synthetic MT5" });

/** What the connector does: a secret verifier, its SHA-256 as the challenge in the link. */
function session() {
  const verifier = `tav1_${randomBytes(32).toString("base64url")}`;
  return { verifier, challenge: createHash("sha256").update(verifier).digest("hex") };
}
const claim = (verifier: string, accts: Pick<Account, "login" | "server">[], over: Record<string, string> = {}) => {
  const parsed = parseDesktopClaim({ v: 1, verifier, terminals: accts.map((a) => ({ identity: identityOf(a, over), terminal })) });
  if ("error" in parsed) throw new Error(parsed.error);
  return connector.claimDesktop(parsed);
};
async function approve(viewer: Viewer, challenge: string, accts: Account[], zone = "UTC") {
  const detected = accts.map((a) => detectedOf(a));
  return connector.authorizeDesktop(viewer, challenge, detected, accts.map((a) => ({ key: connector.desktopKey(a), accountId: a.id, zone })));
}
async function connectDesktop(viewer: Viewer, accts: Account[]) {
  const s = session();
  await approve(viewer, s.challenge, accts);
  const results = await claim(s.verifier, accts);
  return results.map((r) => {
    if (r.status !== "active") throw new Error(`not active: ${r.status}`);
    return { token: r.token, hash: sha256(r.token), seq: 0, account: accts.find((a) => a.login === r.login)! };
  });
}
type Device = Awaited<ReturnType<typeof connectDesktop>>[number];
const money = { balance: "50000.00", equity: "50010.00", profit: "10.00", margin: "120.00", freeMargin: "49890.00", marginLevel: "41675.00", credit: "0.00" };
function send(device: Device, over: Record<string, unknown> = {}) {
  device.seq++;
  return connector.ingestBatch(device.hash, parseBatch({
    v: 1, batchId: randomUUID(), seq: device.seq, sentAt: new Date().toISOString(), identity: identityOf(device.account), terminal, account: money, deals: [], ...over,
  }));
}

describe("P2J-R browser authorization (C, D, H, Z)", () => {
  test("C: approval in the browser, then a claim with the verifier, activates the device; the token synchronizes", async () => {
    const viewer = await newUser();
    const a = await addAccount(viewer);
    const s = session();
    expect(await claim(s.verifier, [a])).toEqual([{ login: a.login, server: a.server, status: "waiting" }]); // not approved yet
    const approved = await approve(viewer, s.challenge, [a], "MT5/NewYork+7");
    expect(approved.approved).toEqual([{ accountId: a.id, label: a.label }]);
    // Only the hash of challenge + identity is stored, never the verifier or the challenge itself.
    const rows = JSON.stringify((await admin.query("SELECT * FROM app.connector_devices")).rows);
    expect(rows).not.toContain(s.verifier);
    expect(rows).not.toContain(s.challenge);

    const [result] = await claim(s.verifier, [a]);
    expect(result).toMatchObject({ status: "active", account: { id: a.id, environment: "demo" } });
    const token = (result as { token: string }).token;
    expect(JSON.stringify((await admin.query("SELECT * FROM app.connector_devices")).rows)).not.toContain(token);
    const device = (await admin.query("SELECT * FROM app.connector_devices WHERE account_id = $1", [a.id])).rows[0];
    expect(device).toMatchObject({ status: "active", pairing_code_hash: null, pairing_expires_at: null, token_hash: sha256(token), mt5_login: a.login });
    expect((await admin.query("SELECT method, broker_timezone FROM app.account_connections WHERE account_id = $1", [a.id])).rows[0])
      .toEqual({ method: "agent", broker_timezone: "MT5/NewYork+7" });
    const answer = await send({ token, hash: sha256(token), seq: 0, account: a });
    expect(answer).toMatchObject({ status: 200, body: { status: "active" } });
    expect((await connector.listConnectorData(viewer)).sync[a.id].state).toMatch(/synchronizing|connected/);
  });

  test("D: replayed, expired, wrong-verifier and wrong-identity claims find nothing", async () => {
    const viewer = await newUser();
    const a = await addAccount(viewer);
    const s = session();
    await approve(viewer, s.challenge, [a]);
    expect((await claim(session().verifier, [a]))[0].status).toBe("waiting"); // another verifier
    expect((await claim(s.verifier, [{ login: "999999", server: a.server }]))[0].status).toBe("waiting"); // another login
    expect((await claim(s.verifier, [a], { currency: "EUR" }))[0].status).toBe("waiting"); // another currency
    expect((await claim(s.verifier, [a]))[0].status).toBe("active");
    expect((await claim(s.verifier, [a]))[0].status).toBe("waiting"); // used once

    const late = session();
    await approve(viewer, late.challenge, [a]);
    await admin.query("UPDATE app.connector_devices SET pairing_expires_at = now() - interval '1 second' WHERE status = 'pairing' AND account_id = $1", [a.id]);
    expect((await claim(late.verifier, [a]))[0].status).toBe("waiting");
  });

  test("H: a terminal whose account type changed is refused and its approval removed; an archived account cannot be claimed", async () => {
    const viewer = await newUser();
    const a = await addAccount(viewer);
    const s = session();
    await approve(viewer, s.challenge, [a]);
    const [refused] = await claim(s.verifier, [a], { tradeMode: "real" });
    // tradeMode is not part of the claim hash, so the approval is found, compared, and refused.
    expect(refused).toMatchObject({ status: "refused", error: expect.stringContaining("Real/Demo") });
    expect(await count("SELECT count(*) n FROM app.connector_devices WHERE account_id = $1", [a.id])).toBe(0);

    const b = await addAccount(viewer);
    const t = session();
    await approve(viewer, t.challenge, [b]);
    await accounts.setAccountArchived(viewer, b.id, true);
    expect((await claim(t.verifier, [b]))[0]).toMatchObject({ status: "refused", error: expect.stringContaining("no longer matches") });
  });

  test("I + J: only an exactly matching saved account can be approved; nothing is created; unknown and ambiguous are explained", async () => {
    const viewer = await newUser();
    const a = await addAccount(viewer);
    const workspace = "SELECT workspace_id FROM app.accounts WHERE id = $1";
    // Scoped to this workspace: other test files add accounts at the same time.
    const before = await count(`SELECT count(*) n FROM app.accounts WHERE workspace_id = (${workspace})`, [a.id]);
    const review = await connector.reviewDesktop(viewer, [detectedOf(a), detectedOf({ login: "31415926", server: "Unknown-Server" })]);
    expect(review[0]).toMatchObject({ match: { accountId: a.id, environment: "demo" }, zone: "MT5/NewYork+7", zoneConfirmed: false, replaces: false, modeMismatch: false });
    expect(review[1].match).toMatchObject({ create: true, problem: expect.stringContaining("Add it under Accounts") });
    const s = session();
    await expect(connector.authorizeDesktop(viewer, s.challenge, [detectedOf({ login: "31415926", server: "Unknown-Server" })],
      [{ key: "31415926|unknownserver", accountId: a.id, zone: "UTC" }])).rejects.toThrow(/changed/);
    await expect(approve(viewer, s.challenge, [a], "Not/AZone")).rejects.toThrow(/time zone/);
    await expect(approve(viewer, "not-a-challenge", [a])).rejects.toThrow(/damaged/);
    expect(await count(`SELECT count(*) n FROM app.accounts WHERE workspace_id = (${workspace})`, [a.id])).toBe(before);
    expect(await count("SELECT count(*) n FROM app.connector_devices WHERE account_id = $1", [a.id])).toBe(0);
    // A real account reported as demo by MT5 is flagged, never reclassified.
    const real = await addAccount(viewer, { type: "Personal Live", provider: "Synthetic Broker", environment: "real", stage: "", size: "" });
    expect((await connector.reviewDesktop(viewer, [detectedOf(real)]))[0].modeMismatch).toBe(true);
    expect((await admin.query("SELECT environment FROM app.accounts WHERE id = $1", [real.id])).rows[0].environment).toBe("real");
  });

  test("Z: another workspace can neither approve the owner's account nor reach it with its own claim", async () => {
    const owner = await newUser();
    const stranger = await newUser();
    const a = await addAccount(owner);
    const s = session();
    // The stranger names the owner's account id: the match is made in the stranger's workspace, where it does not exist.
    await expect(connector.authorizeDesktop(stranger, s.challenge, [detectedOf(a)], [{ key: connector.desktopKey(a), accountId: a.id, zone: "UTC" }]))
      .rejects.toThrow(/changed/);
    expect((await claim(s.verifier, [a]))[0].status).toBe("waiting");
    // The same MT5 login saved in the stranger's workspace is the stranger's own account.
    const theirs = await addAccount(stranger, { login: a.login });
    await approve(stranger, s.challenge, [theirs]);
    const [result] = await claim(s.verifier, [a]);
    expect(result).toMatchObject({ status: "active", account: { id: theirs.id } });
    expect(await count("SELECT count(*) n FROM app.connector_devices WHERE account_id = $1", [a.id])).toBe(0);
  });
});

describe("P2J-R multi-account synchronization (K, L, M, N, AA, AD)", () => {
  test("K + L + M: one authorization connects several accounts; concurrent messages stay per account", async () => {
    const viewer = await newUser();
    const accts = [await addAccount(viewer), await addAccount(viewer, { server: "Other-Live" }), await addAccount(viewer), await addAccount(viewer)];
    const devices = await connectDesktop(viewer, accts);
    expect(new Set(devices.map((d) => d.hash)).size).toBe(4);
    const positions = (n: number) => [{ ticket: String(7000 + n), symbol: "EURUSD", type: "buy", volume: "1", priceOpen: "1.1", time: "2026.12.20 08:00:00",
      priceCurrent: "1.101", sl: null, tp: null, profit: `${10 * (n + 1)}.00`, swap: "0.00" }];
    const answers = await Promise.all(devices.map((d, n) => send(d, { positions: positions(n), account: { ...money, profit: `${10 * (n + 1)}.00` } })));
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200, 200]);
    for (const [n, d] of devices.entries()) {
      const live = await connector.liveAccount(viewer, d.account.id);
      expect(live.positions).toEqual([expect.objectContaining({ ticket: String(7000 + n), profit: `${10 * (n + 1)}.00` })]);
      expect(live.snapshot?.floatingPl).toBe(`${10 * (n + 1)}.00`);
    }
    // One device can never write for a sibling account, even of the same connector.
    const cross = await connector.ingestBatch(devices[0].hash, parseBatch({ v: 1, batchId: randomUUID(), seq: 99, sentAt: new Date().toISOString(),
      identity: identityOf(accts[1]), terminal, account: money, deals: [] }));
    expect(cross).toMatchObject({ status: 409, body: { code: "identity" } });
  });

  test("N + AA: one account disconnecting by itself leaves the others synchronizing; its token stops at once", async () => {
    const viewer = await newUser();
    const [a, b] = [await addAccount(viewer), await addAccount(viewer)];
    const [da, db] = await connectDesktop(viewer, [a, b]);
    expect(await connector.revokeSelf(da.hash)).toBe(true);
    expect((await send(da)).status).toBe(401);
    expect(await connector.revokeSelf(da.hash)).toBe(false);
    expect((await send(db)).status).toBe(200);
    const sync = (await connector.listConnectorData(viewer)).sync;
    expect(sync[a.id].state).toBe("disconnected");
    expect(sync[b.id].state).toMatch(/synchronizing|connected/);
  });

  test("a desktop claim replaces the account's earlier connector (one reporter per account); EA pairing codes are counted apart", async () => {
    const viewer = await newUser();
    const a = await addAccount(viewer);
    const { code, deviceId } = await connector.createPairing(viewer);
    await connector.pairConnector({ v: 1, code, identity: identityOf(a) as never, terminal });
    await connector.approveDevice(viewer, deviceId, "UTC");
    const s = session();
    await approve(viewer, s.challenge, [a]);
    for (let i = 0; i < 3; i++) await connector.createPairing(viewer); // three EA codes still allowed beside a desktop approval
    await claim(s.verifier, [a]);
    expect((await admin.query("SELECT status FROM app.connector_devices WHERE id = $1", [deviceId])).rows[0].status).toBe("revoked");
    expect(await count("SELECT count(*) n FROM app.connector_devices WHERE account_id = $1 AND status = 'active'", [a.id])).toBe(1);
  });

  test("token expiry: 90 days without an accepted message revokes the device; any accepted message renews it", async () => {
    const viewer = await newUser();
    const [d] = await connectDesktop(viewer, [await addAccount(viewer)]);
    await admin.query("UPDATE app.connector_devices SET last_seen_at = now() - interval '89 days' WHERE token_hash = $1", [d.hash]);
    expect((await send(d)).status).toBe(200);
    await admin.query("UPDATE app.connector_devices SET last_seen_at = now() - interval '91 days' WHERE token_hash = $1", [d.hash]);
    expect(await send(d)).toMatchObject({ status: 401, body: { code: "expired" } });
    expect(await count("SELECT count(*) n FROM app.connector_devices WHERE status = 'revoked' AND account_id = $1", [d.account.id])).toBe(1);
  });

  test("AD: floating-only changes add a snapshot at most every 30 s; a balance change is stored at once", async () => {
    const viewer = await newUser();
    const [d] = await connectDesktop(viewer, [await addAccount(viewer)]);
    const snaps = () => count("SELECT count(*) n FROM app.account_snapshots WHERE account_id = $1", [d.account.id]);
    await send(d);
    expect(await snaps()).toBe(1);
    for (const profit of ["11.00", "12.00", "13.00"]) await send(d, { account: { ...money, profit, equity: `500${profit}` } });
    expect(await snaps()).toBe(1); // within 30 s: prices only, no new row
    await send(d, { account: { ...money, balance: "50150.00", equity: "50160.00" } });
    expect(await snaps()).toBe(2);
    await admin.query("UPDATE app.account_snapshots SET observed_at = observed_at - interval '31 seconds' WHERE account_id = $1", [d.account.id]);
    await send(d, { account: { ...money, balance: "50150.00", equity: "50170.00", profit: "20.00" } });
    expect(await snaps()).toBe(3);
  });
});

describe("P2J-R protocol", () => {
  test("detected accounts in the link are validated like sync messages", () => {
    const link = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
    const ok = parseDetected(link([detectedOf({ login: "123", server: "A-Demo" })]));
    expect(Array.isArray(ok) && ok[0].identity.login).toBe("123");
    expect(parseDetected("%%%")).toMatchObject({ error: expect.stringContaining("damaged") });
    expect(parseDetected(link([]))).toMatchObject({ error: expect.stringContaining("no signed-in") });
    expect(parseDetected(link([detectedOf({ login: "123", server: "A-Demo" }), detectedOf({ login: "123", server: "a demo" })]))).toMatchObject({ error: expect.stringContaining("twice") });
    expect(parseDetected(link([{ ...detectedOf({ login: "x", server: "A" }) }]))).toMatchObject({ error: expect.stringContaining("number") });
    expect(parseDetected(link(Array.from({ length: 21 }, (_, i) => detectedOf({ login: String(i), server: "S" }))))).toMatchObject({ error: expect.stringContaining("At most 20") });
    expect(parseDesktopClaim({ v: 1, verifier: "tav1_short", terminals: [] })).toMatchObject({ error: expect.stringContaining("invalid") });
    // The desktop connector may not know the server offset (market closed): null is accepted, never guessed.
    expect(parseBatch({ v: 1, batchId: randomUUID(), seq: 1, sentAt: new Date().toISOString(), identity: identityOf({ login: "1", server: "S" }),
      terminal: { build: 1, connected: true, offsetMinutes: null }, account: null })).not.toHaveProperty("error");
  });
});
