import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { expect, request, test, type APIRequestContext, type Page } from "@playwright/test";
import { Client } from "pg";
import { open } from "../e2e/hydrated";

/**
 * P2J signed-in acceptance on the disposable local stack (CI only): the owner connects MT5 in the app, a simulated connector (plain HTTP,
 * no cookies, exactly the messages connector/TradeAxisConnector.mq5 sends) pairs, waits for approval, synchronizes, and is revoked. All
 * values are synthetic. The account and firm are deleted through the app at the end, so CI's count check is unchanged.
 */
const EMAIL = "owner@example.com";
const PASSWORD = "second long password 2";
const FIRM = "Sync Test Broker";
const LABEL = "Sync Demo 50K";
const LOGIN = "7005555";
const SERVER = "Synthetic-Demo";
/** Navigation-path screenshots for the owner (uploaded by CI as authenticated-acceptance). */
const SHOTS = "artifacts/acceptance/p2j-connect";
const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${name}.png` });

test.describe.configure({ mode: "serial", timeout: 300_000 });

let page: Page;
let api: APIRequestContext;
let token = "";
let seq = 0;
test.beforeAll(async ({ browser }) => {
  mkdirSync(SHOTS, { recursive: true });
  page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  api = await request.newContext({ baseURL: "http://localhost:3000" });
  await open(page, "/login");
  await page.getByLabel("Email address").fill(EMAIL);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
});
test.afterAll(async () => {
  await api.dispose();
  await page.context().close();
});

async function count(text: string, values: unknown[] = []) {
  const url = process.env.LOCAL_URL;
  if (!url || !/@(127\.0\.0\.1|localhost):54322\//.test(url)) throw new Error("Synthetic fixtures need the disposable local stack (LOCAL_URL).");
  const db = new Client(url);
  await db.connect();
  try {
    return Number((await db.query(text, values)).rows[0].n);
  } finally {
    await db.end();
  }
}

const identity = { login: LOGIN, server: SERVER, company: "Synthetic Broker Ltd", currency: "USD", tradeMode: "demo", marginMode: "hedging" };
const terminal = { build: 5000, connected: true, offsetMinutes: 0 };
const deal = (o: Record<string, unknown>) => ({
  order: null, symbol: "NZDCAD", volume: "1.00", price: "0.80000", profit: "0.00", commission: "-3.00", swap: "0.00", fee: "0.00", sl: null, tp: null,
  reason: "client", riskMoney: null, rewardMoney: null, ...o,
});
const deals = [
  deal({ ticket: "61001", order: "71001", position: "71001", time: "2026.12.10 09:00:00", type: "buy", entry: "in", sl: "0.79800", tp: "0.80600", riskMoney: "100.00", rewardMoney: "300.00" }),
  deal({ ticket: "61002", order: "71002", position: "71001", time: "2026.12.10 11:00:00", type: "sell", entry: "out", price: "0.80600", profit: "303.00", reason: "tp" }),
];
const sync = (over: Record<string, unknown> = {}, auth = token) =>
  api.post("/api/connector/v1/sync", {
    headers: { authorization: `Bearer ${auth}` },
    data: {
      v: 1, batchId: randomUUID(), seq: ++seq, sentAt: new Date().toISOString(), identity, terminal,
      account: { balance: "50297.00", equity: "50312.00", profit: "15.00", margin: "40.00", freeMargin: "50272.00", marginLevel: "125780.00", credit: "0.00" },
      positions: [{ ticket: "71009", symbol: "NZDCAD", type: "sell", volume: "0.50", priceOpen: "0.80500", time: "2026.12.20 08:00:00", priceCurrent: "0.80470", sl: "0.80700", tp: null, profit: "15.00", swap: "0.00" }],
      orders: [], deals, history: { from: "1970.01.01 00:00:00", to: "2026.12.20 09:00:00", complete: true }, ...over,
    },
  });

test("setup: a demo account with the connector's login and server", async () => {
  await open(page, "/accounts/connections");
  await page.getByRole("button", { name: "Add connection" }).click();
  await page.getByLabel("Prop firm or broker name").fill(FIRM);
  await page.getByLabel("Account name / plan").fill(LABEL);
  await page.getByLabel("MT5 account number").fill(LOGIN);
  await page.getByLabel("Exact broker server").fill(SERVER);
  await page.getByLabel("Nominal account size (USD)").fill("50000");
  await page.getByLabel("Prop account stage").selectOption("Free Trial");
  await page.getByLabel("Environment", { exact: true }).selectOption("demo");
  await page.getByRole("button", { name: "Save account" }).click();
  await expect(page.getByRole("status").filter({ hasText: "manual / not connected" })).toBeVisible();
});

test("A, O: unauthorized requests are refused; nothing works without a valid code or token", async () => {
  expect((await api.post("/api/connector/v1/sync", { data: {} })).status()).toBe(401);
  expect((await sync({}, `tax1_${"A".repeat(43)}`)).status()).toBe(401);
  const wrong = await api.post("/api/connector/v1/pair", { data: { v: 1, code: "ABCDEFGH23", identity, terminal } });
  expect(wrong.status()).toBe(401);
  expect((await api.post("/api/connector/v1/pair", { data: "not json", headers: { "content-type": "text/plain" } })).status()).toBe(415);
});

test("an existing account offers Connect MT5 on its card and its own page, naming that account", async () => {
  await open(page, "/accounts");
  await expect(page.getByRole("link", { name: "Connect account" })).toBeVisible();
  await shot("1-accounts");
  await open(page, "/accounts/connections");
  await expect(page.getByRole("button", { name: "+ Connect MT5", exact: true })).toBeVisible();
  const card = page.locator(".connection-card").filter({ hasText: LABEL });
  await expect(card.getByRole("button", { name: `Connect MT5: ${LABEL}` })).toBeVisible();
  await shot("2-connections-card-connect");
  await card.getByRole("button", { name: `Connect MT5: ${LABEL}` }).click();
  await expect(page.getByTestId("connect-target")).toContainText(`For ${LABEL} · MT5 #${LOGIN} · ${SERVER}`);
  // P2J-R: TradeAxis Connector leads; the Expert Advisor pairing is the fallback, one click away.
  await page.getByText("Fallback: MT5 Expert Advisor (manual pairing)").click();
  await expect(page.getByRole("button", { name: "Create pairing code" })).toBeVisible();
  await page.getByTestId("mt5-connect-panel").scrollIntoViewIfNeeded();
  await shot("3-connect-panel-for-account");
  await page.getByTestId("mt5-connect-panel").getByRole("button", { name: "Close" }).click();
  await card.getByRole("button", { name: "Overview" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(LABEL);
  await shot("4-account-page-notice-connect");
  await page.getByRole("button", { name: "Connection", exact: true }).click();
  await expect(page.getByText("Not connected. Connect MT5 pairs the read-only connector with this saved account.")).toBeVisible();
  await shot("5-account-connection-tab");
});

test("Connect MT5: pairing code, connector pairs, owner approves the detected account, data is synchronized", async () => {
  // The owner's path for an existing account: its page, then Connect MT5 in the connection notice.
  await open(page, "/accounts/connections");
  await page.locator(".connection-card").filter({ hasText: LABEL }).getByRole("button", { name: "Overview" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(LABEL);
  await page.getByRole("button", { name: "Connect MT5", exact: true }).click();
  await expect(page).toHaveURL(/[?&]tab=connection&connect=1/);
  await expect(page.getByTestId("connect-target")).toContainText(LABEL);
  await page.getByText("Fallback: MT5 Expert Advisor (manual pairing)").click();
  await expect(page.getByRole("link", { name: "Download TradeAxisConnector.mq5" })).toHaveAttribute("href", "/connector/TradeAxisConnector.mq5");
  await page.getByRole("button", { name: "Create pairing code" }).click();
  const code = (await page.getByTestId("pairing-code").textContent())!.trim();
  expect(code).toMatch(/^[A-Z2-9]{10}$/);
  await page.getByTestId("mt5-connect-panel").scrollIntoViewIfNeeded();
  await shot("6-pairing-code");

  const paired = await api.post("/api/connector/v1/pair", { data: { v: 1, code, identity, terminal } });
  expect(paired.status()).toBe(200);
  token = (await paired.json()).token;
  // Single use.
  expect((await api.post("/api/connector/v1/pair", { data: { v: 1, code, identity, terminal } })).status()).toBe(401);
  // Before approval: acknowledged, nothing stored.
  expect((await sync()).status()).toBe(202);
  expect(await count("SELECT count(*) AS n FROM app.trade_deals d JOIN app.accounts a ON a.id = d.account_id WHERE a.login = $1", [LOGIN])).toBe(0);

  const pending = page.getByTestId("pending-connector");
  await expect(pending).toContainText(`MT5 ${LOGIN} · ${SERVER}`, { timeout: 20_000 });
  await expect(pending).toContainText(`Matches ${LABEL}`);
  await expect(pending.getByLabel("Broker server time zone")).toHaveValue("UTC");
  await pending.scrollIntoViewIfNeeded();
  await shot("7-approve-detected-account");
  await pending.getByRole("button", { name: "Approve and start sync" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Approved." })).toBeVisible();

  const accepted = await sync();
  expect(accepted.status()).toBe(200);
  expect(await accepted.json()).toMatchObject({ ok: true, status: "active", backfillDone: true });
  expect(await count("SELECT count(*) AS n FROM app.trades t JOIN app.accounts a ON a.id = t.account_id WHERE a.login = $1 AND t.external_key = 'POSITION:71001'", [LOGIN])).toBe(1);
  expect(await count("SELECT count(*) AS n FROM app.ledger_entries")).toBe(0);
  // Connecting linked the saved account; it never created a second one.
  expect(await count("SELECT count(*) AS n FROM app.accounts WHERE login = $1", [LOGIN])).toBe(1);
});

test("the synchronized trade reaches Journal; Account Details shows Connected, MT5 floating P&L and the open position", async () => {
  await open(page, "/accounts/connections");
  const card = page.locator(".connection-card").filter({ hasText: LABEL });
  await expect(card).toContainText("Connected");
  await card.getByRole("button", { name: "Overview" }).click();
  await expect(page.getByTestId("live-broker")).toContainText("71009");
  await expect(page.getByTestId("live-broker")).toContainText("Synchronized");
  await expect(page.locator(".metric").filter({ hasText: "Floating P&L" })).toContainText("15.00");
  // The demo account's synchronized trade, in the Journal's demo scope only: 303.00 − 3.00 − 3.00 = +297.00; MT5 risk 100.00 → 2.97R.
  await open(page, "/journal");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Trade journal");
  await page.getByLabel("Date range", { exact: true }).selectOption("all");
  await page.getByLabel("Journal environment").selectOption("demo");
  const rows = page.getByRole("button", { name: /^Open journal for/ });
  await expect(rows).toHaveCount(1);
  await expect(page.getByRole("group", { name: /^Realized net P&L: / }).first().locator(".metric-val")).toHaveText("+$297.00");
  await rows.first().click();
  await expect(page.getByText("Initial risk (MT5 at entry)")).toBeVisible();
  await expect(page.getByText("2.97R").first()).toBeVisible();
});

/*
 * P2J-R live MT5 data UI: a richer connector picture (several symbols with their own price precision, a profit, a loss and a flat
 * position, pending orders and broker balance operations), sent as two messages a few seconds apart. The second changes only prices, so
 * the account snapshot is not rewritten (floating-only changes are stored at most every 30 s) while the position rows are: the account's
 * floating P&L and the positions' total then legitimately differ, each with its own time.
 */
const LIVE_SHOTS = "artifacts/acceptance/p2j-r-live-mt5";
const livePosition = (o: Record<string, unknown>) => ({ sl: null, tp: null, swap: "0.00", ...o });
const livePositions = (moved: boolean) => [
  livePosition({ ticket: "71009", symbol: "NZDCAD", type: "sell", volume: "0.50", priceOpen: "0.80500", time: "2026.12.20 08:00:00", priceCurrent: moved ? "0.80430" : "0.80470", sl: "0.80700", profit: moved ? "25.00" : "15.00" }),
  livePosition({ ticket: "71010", symbol: "XAUUSD", type: "buy", volume: "0.10", priceOpen: "2650.50", time: "2026.12.20 08:05:00", priceCurrent: moved ? "2648.20" : "2649.10", sl: "2640.00", tp: "2680.00", profit: moved ? "-23.00" : "-14.00", swap: "-1.20" }),
  livePosition({ ticket: "71011", symbol: "USDJPY", type: "sell", volume: "1.25", priceOpen: "156.420", time: "2026.12.20 08:10:00", priceCurrent: "156.420", profit: "0.00" }),
  livePosition({ ticket: "71012", symbol: "EURUSD", type: "buy", volume: "2.00", priceOpen: "1.04210", time: "2026.12.20 08:15:00", priceCurrent: moved ? "1.04105" : "1.04150", sl: "1.04000", profit: moved ? "-210.00" : "-120.00" }),
];
const liveOrders = [
  { ticket: "81001", symbol: "XAUUSD", type: "buy_limit", volume: "0.20", price: "2635.00", stopLimit: null, sl: "2625.00", tp: "2670.00", state: "placed", time: "2026.12.20 08:20:00", expiration: null },
  { ticket: "81002", symbol: "EURUSD", type: "sell_stop", volume: "1.00", price: "1.03900", stopLimit: null, sl: null, tp: null, state: "placed", time: "2026.12.20 08:25:00", expiration: "2026.12.31 23:00:00" },
];
const balanceDeal = (o: Record<string, unknown>) => ({
  order: null, position: null, entry: null, symbol: null, volume: "0.00", price: "0.00", commission: "0.00", swap: "0.00", fee: "0.00", sl: null, tp: null,
  reason: null, riskMoney: null, rewardMoney: null, ...o,
});
const liveDeals = [
  ...deals,
  balanceDeal({ ticket: "60001", time: "2026.12.01 08:00:00", type: "balance", profit: "50000.00" }),
  balanceDeal({ ticket: "60002", time: "2026.12.15 08:00:00", type: "credit", profit: "0.00" }),
];
// Account floating P&L as MT5 reports it with the first picture: 15.00 − 14.00 + 0.00 − 120.00 = −119.00 (swap is not in position profit).
const liveAccount = { balance: "50297.00", equity: "50178.00", profit: "-119.00", margin: "1520.40", freeMargin: "48657.60", marginLevel: "3300.31", credit: "0.00" };
const liveAccountMoved = { ...liveAccount, equity: "50089.00", profit: "-208.00", freeMargin: "48568.60", marginLevel: "3294.46" };

async function liveSection(theme: "dark" | "light", width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.evaluate((m) => {
    if (m === "light") localStorage.setItem("tradeaxis.theme", "light");
    else localStorage.removeItem("tradeaxis.theme");
  }, theme);
  await page.reload();
  const section = page.getByTestId("live-broker");
  await expect(section).toBeVisible({ timeout: 20_000 });
  await section.scrollIntoViewIfNeeded();
  return section;
}

async function liveShots(phase: string) {
  mkdirSync(LIVE_SHOTS, { recursive: true });
  for (const [name, width, height] of [["desktop", 1440, 900], ["tablet", 820, 1180], ["mobile", 390, 844]] as const) {
    for (const theme of ["dark", "light"] as const) {
      const section = await liveSection(theme, width, height);
      await section.screenshot({ path: `${LIVE_SHOTS}/${phase}-${name}-${theme}.png`, animations: "disabled" });
    }
  }
  await page.evaluate(() => localStorage.removeItem("tradeaxis.theme"));
  await page.setViewportSize({ width: 1440, height: 900 });
}

test("P2J-R live MT5 data: section screenshots with positions, pending orders and balance operations", async () => {
  expect((await sync({ account: liveAccount, positions: livePositions(false), orders: liveOrders, deals: liveDeals })).status()).toBe(200);
  expect((await sync({ account: liveAccountMoved, positions: livePositions(true), orders: liveOrders, deals: liveDeals })).status()).toBe(200);
  await open(page, "/accounts/connections");
  await page.locator(".connection-card").filter({ hasText: LABEL }).getByRole("button", { name: "Overview" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(LABEL);
  await liveShots("before");
});

test("account switching and replay are refused; Disconnect revokes the token and keeps the data", async () => {
  const switched = await sync({ identity: { ...identity, login: "7009999" } });
  expect(switched.status()).toBe(409);
  await open(page, "/accounts/connections");
  const card = page.locator(".connection-card").filter({ hasText: LABEL });
  await expect(card).toContainText("Sync failed");
  expect((await sync()).status()).toBe(200);
  await page.reload();
  await card.getByRole("button", { name: "Disconnect" }).click();
  await card.getByRole("button", { name: "Confirm disconnect" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Disconnected." })).toBeVisible();
  expect((await sync()).status()).toBe(401);
  await page.reload();
  await expect(card).toContainText("Disconnected");
  expect(await count("SELECT count(*) AS n FROM app.trades t JOIN app.accounts a ON a.id = t.account_id WHERE a.login = $1", [LOGIN])).toBe(1);
});

test("cleanup through the app: deleting the account removes its synchronized records", async () => {
  await open(page, "/accounts");
  await page.getByRole("button", { name: `Delete ${LABEL}` }).click();
  const confirm = page.getByRole("alertdialog", { name: "Delete account permanently?" });
  await confirm.getByLabel("Enter this text exactly to confirm").fill(`DELETE ${LABEL}`);
  await confirm.getByRole("button", { name: "Delete account" }).click();
  await expect(page.locator("#account-notice")).toContainText(`${LABEL} was deleted.`);
  await open(page, "/prop-firms");
  await page.getByRole("button", { name: `Delete ${FIRM}` }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete firm" }).click();
  await page.reload();
  for (const table of ["trades", "trade_deals", "open_positions", "pending_orders", "trading_events", "account_connections"]) {
    expect(await count(`SELECT count(*) AS n FROM app.${table}`), table).toBe(0);
  }
  expect(await count("SELECT count(*) AS n FROM app.connector_devices WHERE status <> 'revoked'")).toBe(0);
});
