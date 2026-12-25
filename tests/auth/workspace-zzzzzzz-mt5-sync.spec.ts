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
  await expect(page.getByTestId("connect-target")).toContainText(`For ${LABEL}${SERVER} · MT5 ••••${LOGIN.slice(-4)}`);
  // P2J-R: TradeAxis Connector leads; the Expert Advisor pairing is the fallback, one click away.
  await page.getByText("Advanced connection options").click();
  await expect(page.getByRole("button", { name: "Create pairing code" })).toBeVisible();
  await page.getByTestId("mt5-connect-panel").scrollIntoViewIfNeeded();
  await shot("3-connect-panel-for-account");
  await page.getByTestId("mt5-connect-panel").getByRole("button", { name: "Close" }).click();
  // The row: Demo badge, masked login, one status, and no financial entry for a demo account.
  await expect(card.getByText("Demo", { exact: true })).toBeVisible();
  await expect(card).toContainText(`••••${LOGIN.slice(-4)}`);
  await expect(card).not.toContainText(LOGIN);
  await expect(card.getByRole("button", { name: "Financial entry" })).toHaveCount(0);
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
  await page.getByText("Advanced connection options").click();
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
  await expect(page.getByTestId("live-broker")).toContainText("Last synchronized");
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
const livePosition = (o: Record<string, unknown>): Record<string, unknown> => ({ sl: null, tp: null, swap: "0.00", ...o });
const livePositions = (moved: boolean) => [
  livePosition({ ticket: "71009", symbol: "NZDCAD", type: "sell", volume: "0.50", priceOpen: "0.80500", time: "2026.12.20 08:00:00", priceCurrent: moved ? "0.80433" : "0.80471", sl: "0.80700", profit: moved ? "25.00" : "15.00" }),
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
  balanceDeal({ ticket: "60002", time: "2026.12.15 08:00:00", type: "credit", profit: "100.00" }),
];
// Account floating P&L as MT5 reports it with the first picture: 15.00 − 14.00 + 0.00 − 120.00 = −119.00. The credit (a broker credit
// operation of 100.00) differs from the earlier messages, so this first picture is always stored as a new account snapshot.
const liveAccount = { balance: "50297.00", equity: "50178.00", profit: "-119.00", margin: "1520.40", freeMargin: "48657.60", marginLevel: "3300.31", credit: "100.00" };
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
  await page.reload();
  await expect(page.getByTestId("live-broker")).toBeVisible({ timeout: 20_000 });
}

async function exec(text: string, values: unknown[] = []) {
  const url = process.env.LOCAL_URL;
  if (!url || !/@(127\.0\.0\.1|localhost):54322\//.test(url)) throw new Error("Synthetic fixtures need the disposable local stack (LOCAL_URL).");
  const db = new Client(url);
  await db.connect();
  try {
    await db.query(text, values);
  } finally {
    await db.end();
  }
}

const noPageOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
const MINUS = "\u2212";

test("P2J-R live MT5 data: below the calendar, margin cards, tabs with counts, precise positions table with totals", async () => {
  expect((await sync({ account: liveAccount, positions: livePositions(false), orders: liveOrders, deals: liveDeals })).status()).toBe(200);
  expect((await sync({ account: liveAccountMoved, positions: livePositions(true), orders: liveOrders, deals: liveDeals })).status()).toBe(200);
  await open(page, "/accounts/connections");
  await page.locator(".connection-card").filter({ hasText: LABEL }).getByRole("button", { name: "Overview" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(LABEL);
  const live = page.getByTestId("live-broker");
  await expect(live).toBeVisible();

  // Position: directly after the account calendar; every other Overview section is still there.
  const calendar = page.locator(".panel").filter({ has: page.getByText("Account calendar", { exact: true }) });
  await expect(calendar).toBeVisible();
  expect(await calendar.evaluate((el, id) => el.nextElementSibling?.getAttribute("data-testid") === id, "live-broker")).toBe(true);
  await expect(page.getByText("Recent closed trades", { exact: true })).toBeVisible();
  await expect(page.getByText("Monthly performance", { exact: true }).first()).toBeVisible();

  // Header: real state and the last successful synchronization, to the second.
  await expect(live.getByTestId("live-state")).toHaveText("Connected");
  await expect(live).toContainText(/Last synchronized [A-Z][a-z]{2} \d{1,2}, \d{2}:\d{2}:\d{2} \(Manila\)/);

  // Margin: four neutral cards. P2J-R1: they come from the newest message (the second, which moved prices), not from the throttled
  // snapshot history, which still holds only the first picture.
  const margin = live.getByRole("group", { name: "Margin" });
  await expect(margin.getByRole("group")).toHaveCount(4);
  await expect(margin.getByRole("group", { name: "Used margin: $1,520.40" })).toBeVisible();
  await expect(margin.getByRole("group", { name: "Free margin: $48,568.60" })).toBeVisible();
  await expect(margin.getByRole("group", { name: "Margin level: 3,294.46%" })).toBeVisible();
  await expect(margin.getByRole("group", { name: "Credit: $100.00" })).toBeVisible();
  expect(await margin.locator(".positive, .negative").count()).toBe(0);

  // Tabs with accurate counts; one table at a time.
  const tabs = live.getByRole("group", { name: "Live MT5 data" });
  await expect(tabs.getByRole("button")).toHaveText(["Open positions (4)", "Pending orders (2)", "Broker balance operations (2)"]);
  await expect(live.locator("table")).toHaveCount(1);

  const rows = live.locator("tbody tr");
  await expect(rows).toHaveCount(4);
  await expect(live.locator("thead th")).toHaveText(["Ticket", "Symbol", "Side", "Volume", "Entry price", "Current price", "Stop loss", "Take profit", "Floating P&L"]);
  const row = (ticket: string) => rows.filter({ hasText: ticket });
  await expect(row("71012").locator("td")).toHaveText(["71012", "EURUSD", "Buy", "2.00", "1.04210", "1.04105", "1.04000", "—", `${MINUS}$210.00`]);
  await expect(row("71010").locator("td")).toHaveText(["71010", "XAUUSD", "Buy", "0.10", "2,650.50", "2,648.20", "2,640.00", "2,680.00", `${MINUS}$23.00`]);
  await expect(row("71009").locator("td")).toHaveText(["71009", "NZDCAD", "Sell", "0.50", "0.80500", "0.80433", "0.80700", "—", "+$25.00"]);
  await expect(row("71009").locator("td").last()).toHaveClass(/positive/);
  await expect(row("71012").locator("td").last()).toHaveClass(/negative/);
  await expect(row("71011").locator("td").last()).toHaveText("$0.00");
  await expect(row("71011").locator("td").last()).not.toHaveClass(/positive|negative/);
  // Numbers right-aligned and tabular; one row height.
  expect(await row("71012").locator("td").nth(4).evaluate((el) => [getComputedStyle(el).textAlign, getComputedStyle(el).fontVariantNumeric])).toEqual(["right", "tabular-nums"]);
  const heights = await rows.evaluateAll((trs) => trs.map((tr) => Math.round(tr.getBoundingClientRect().height)));
  expect(new Set(heights).size).toBe(1);

  // Footer: total volume and the positions' reported floating P&L (25.00 − 23.00 + 0.00 − 210.00 = −208.00).
  await expect(live.locator("tfoot td").first()).toHaveText("Total · 4 positions");
  await expect(live.locator("tfoot td").nth(1)).toHaveText("3.85");
  await expect(live.getByTestId("positions-total")).toHaveText(`${MINUS}$208.00`);
  // P2J-R1: the account's own floating figure (−208.00) and these positions came in the same message and agree, so no note is needed.
  // They are never forced to agree: a differing MT5 figure would be shown beside the total with its own time (DB test "live figures").
  await expect(live.getByTestId("account-floating-note")).toHaveCount(0);

  await tabs.getByRole("button", { name: "Pending orders (2)" }).click();
  await expect(live.locator("tbody tr")).toHaveCount(2);
  await expect(live.locator("tbody tr").filter({ hasText: "81001" }).locator("td").nth(2)).toHaveText("Buy limit");
  await expect(live.locator("tbody tr").filter({ hasText: "81001" })).toContainText("Good till cancelled");
  await expect(live.locator("tbody tr").filter({ hasText: "81002" }).locator("td").nth(4)).toHaveText("1.03900");
  await tabs.getByRole("button", { name: "Broker balance operations (2)" }).click();
  await expect(live.locator("tbody tr").filter({ hasText: "60001" })).toContainText("+$50,000.00");
  await expect(live).toContainText("never added to Finances");
  expect(await count("SELECT count(*) AS n FROM app.ledger_entries")).toBe(0);
  // Keyboard: the tabs are reachable buttons.
  await tabs.getByRole("button", { name: "Open positions (4)" }).focus();
  await page.keyboard.press("Enter");
  await expect(live.locator("tbody tr")).toHaveCount(4);

  // Responsive: no page-level horizontal overflow, the table scrolls inside its own frame, all tabs reachable.
  for (const [width, height] of [[1440, 900], [820, 1180], [390, 844]] as const) {
    for (const theme of ["dark", "light"] as const) {
      const section = await liveSection(theme, width, height);
      expect(await noPageOverflow(), `${width} ${theme}`).toBe(true);
      for (const name of ["Open positions (4)", "Pending orders (2)", "Broker balance operations (2)"]) await expect(section.getByRole("button", { name })).toBeVisible();
    }
  }
  const frame = live.locator("[data-slot=table-container]");
  expect(await frame.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  await liveShots("after");
  await live.getByRole("button", { name: "Pending orders (2)" }).click();
  await live.screenshot({ path: `${LIVE_SHOTS}/after-desktop-dark-pending-orders.png`, animations: "disabled" });
  await live.getByRole("button", { name: "Broker balance operations (2)" }).click();
  await live.screenshot({ path: `${LIVE_SHOTS}/after-desktop-dark-balance-operations.png`, animations: "disabled" });
});

test("P2J-R live MT5 data: a new synchronization refreshes the open page without moving the layout", async () => {
  const live = await liveSection("dark", 1440, 900);
  await expect(live.getByTestId("positions-total")).toHaveText(`${MINUS}$208.00`);
  await page.evaluate(() => {
    (window as unknown as { shift: number }).shift = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) if (!e.hadRecentInput) (window as unknown as { shift: number }).shift += e.value;
    }).observe({ type: "layout-shift", buffered: false });
  });
  const top = await live.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
  const moved = livePositions(true).map((p) => (p.ticket === "71009" ? { ...p, priceCurrent: "0.80417", profit: "30.00" } : p));
  expect((await sync({ account: liveAccountMoved, positions: moved, orders: liveOrders, deals: liveDeals })).status()).toBe(200);
  // No reload: the page's own timer picks up the new synchronization.
  await expect(live.getByTestId("positions-total")).toHaveText(`${MINUS}$203.00`, { timeout: 45_000 });
  await expect(live.locator("tbody tr").filter({ hasText: "71009" }).locator("td").last()).toHaveText("+$30.00");
  expect(await live.evaluate((el) => el.getBoundingClientRect().top + window.scrollY)).toBe(top);
  expect(await page.evaluate(() => (window as unknown as { shift: number }).shift)).toBeLessThan(0.01);
});

test("P2J-R live MT5 data: empty, loading, stale and offline states", async () => {
  // Empty: the connector reports no positions and no orders.
  expect((await sync({ account: { ...liveAccount, profit: "0.00", equity: "50297.00", margin: "0.00", freeMargin: "50297.00", marginLevel: null }, positions: [], orders: [], deals: liveDeals })).status()).toBe(200);
  let live = await liveSection("dark", 1440, 900);
  const tabs = live.getByRole("group", { name: "Live MT5 data" });
  await expect(tabs.getByRole("button")).toHaveText(["Open positions (0)", "Pending orders (0)", "Broker balance operations (2)"]);
  await expect(live.locator("table")).toHaveCount(0);
  await expect(live).toContainText("No open positions.");
  await tabs.getByRole("button", { name: "Pending orders (0)" }).click();
  await expect(live).toContainText("No pending orders.");
  await live.screenshot({ path: `${LIVE_SHOTS}/state-empty.png`, animations: "disabled" });

  // Loading: the section keeps its frame while the live picture is on its way.
  await page.route("**/accounts/**", async (route) => {
    if (route.request().method() === "POST") await new Promise((r) => setTimeout(r, 2500));
    await route.fallback().catch(() => undefined);
  });
  await page.reload();
  const busy = page.locator("[data-testid=live-broker][aria-busy=true]");
  await expect(busy).toBeVisible({ timeout: 20_000 });
  await busy.scrollIntoViewIfNeeded();
  await busy.screenshot({ path: `${LIVE_SHOTS}/state-loading.png`, animations: "disabled" });
  // Wait for delayed requests still in the handler, so none is answered after the route is gone.
  await page.unrouteAll({ behavior: "wait" });
  await expect(page.locator("[data-testid=live-broker]:not([aria-busy])")).toBeVisible({ timeout: 20_000 });

  // Stale: MT5 itself reports no broker connection; figures are labelled with their time.
  expect((await sync({ terminal: { ...terminal, connected: false }, positions: livePositions(true), orders: liveOrders, deals: liveDeals })).status()).toBe(200);
  live = await liveSection("dark", 1440, 900);
  await expect(live.getByTestId("live-state")).toHaveText("Stale");
  await expect(live).toContainText("MT5 reports no connection to the broker.");
  await expect(live).toContainText("not current");
  await live.screenshot({ path: `${LIVE_SHOTS}/state-stale.png`, animations: "disabled" });

  // Offline: no message for longer than the threshold (the device's last contact moved back on the disposable stack).
  await exec("UPDATE app.connector_devices d SET last_seen_at = now() - interval '10 minutes' FROM app.accounts a WHERE a.id = d.account_id AND a.login = $1 AND d.status = 'active'", [LOGIN]);
  live = await liveSection("light", 1440, 900);
  await expect(live.getByTestId("live-state")).toHaveText("Offline");
  await expect(live).toContainText("The connector has not reported recently.");
  await live.screenshot({ path: `${LIVE_SHOTS}/state-offline-light.png`, animations: "disabled" });
  await page.evaluate(() => localStorage.removeItem("tradeaxis.theme"));

  // Back to the picture the later tests expect.
  expect((await sync()).status()).toBe(200);
});

/*
 * P2J-R1-R: live messages, as TradeAxis Connector sends them every second while a page is open. Shown on the open page, never stored.
 */
const liveMessage = (profit: number, over: Record<string, unknown> = {}, auth = token) => {
  const money = (v: number) => v.toFixed(2);
  return api.post("/api/connector/v1/live", {
    headers: { authorization: `Bearer ${auth}` },
    data: {
      v: 1, batchId: randomUUID(), seq: 1, sentAt: new Date().toISOString(), identity, terminal,
      account: { ...liveAccountMoved, equity: money(50297 + profit), profit: money(profit) },
      positions: [livePosition({ ticket: "71012", symbol: "EURUSD", type: "buy", volume: "2.00", priceOpen: "1.04210", time: "2026.12.20 08:15:00", priceCurrent: (1.0421 + profit / 200_000).toFixed(5), sl: "1.04000", tp: "1.05000", profit: money(profit) })],
      orders: [], deals: [], ...over,
    },
  });
};

test("P2J-R1-R: an open page follows live messages within seconds; tab, scroll and layout stay; nothing is stored; silence is Stale", async () => {
  expect((await sync({ account: liveAccountMoved, positions: livePositions(true), orders: liveOrders, deals: liveDeals })).status()).toBe(200);
  const live = await liveSection("dark", 1440, 900);
  const total = live.getByTestId("positions-total");
  const equity = page.locator(".account-summary .metric").filter({ hasText: "Equity" });
  const floating = page.locator(".account-summary .metric").filter({ hasText: "Floating P&L" });
  const stored = () => count("SELECT (SELECT count(*) FROM app.account_snapshots) + (SELECT count(*) FROM app.trading_events) + (SELECT count(*) FROM app.sync_runs) AS n");
  await expect(total).toHaveText(`${MINUS}$208.00`);
  expect((await liveMessage(-12)).status()).toBe(200);
  await expect(total).toHaveText(`${MINUS}$12.00`, { timeout: 3_000 });
  await expect(live.getByTestId("live-state")).toHaveText("Live");
  await expect(live.locator("tbody tr")).toHaveCount(1); // positions that closed left at once
  const before = await stored();
  await page.evaluate(() => {
    const w = window as unknown as { shift: number; same: Element | null };
    w.shift = 0;
    w.same = document.querySelector("[data-testid=live-broker] tbody tr");
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as { value: number }[]) w.shift += e.value;
    }).observe({ type: "layout-shift", buffered: false });
  });
  const scroll = await page.evaluate(() => window.scrollY);

  // Negative to positive, zero, and positive to negative: the position, the account and the colours follow each message.
  for (const [profit, text, tone] of [[8, "+$8.00", /positive/], [0, "$0.00", null], [250, "+$250.00", /positive/], [-31, `${MINUS}$31.00`, /negative/]] as const) {
    expect(await (await liveMessage(profit)).json()).toMatchObject({ ok: true, shown: true, watched: true });
    const cell = live.locator("tbody tr").locator("td").last();
    await expect(cell).toHaveText(text, { timeout: 3_000 });
    if (tone) await expect(cell).toHaveClass(tone);
    else await expect(cell).not.toHaveClass(/positive|negative/);
    await expect(floating).toContainText(text);
    await expect(equity).toContainText(`$${(50297 + profit).toLocaleString("en-US")}.00`);
  }
  await expect(live.getByTestId("account-floating-note")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { same: Element | null }).same?.isConnected)).toBe(true); // updated in place, not rebuilt
  expect(await page.evaluate(() => (window as unknown as { shift: number }).shift)).toBeLessThan(0.01);
  expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
  await live.screenshot({ path: `${LIVE_SHOTS}/state-live.png`, animations: "disabled" });

  // A chosen tab stays while figures move.
  await live.getByRole("button", { name: /^Pending orders/ }).click();
  await liveMessage(5);
  await expect(floating).toContainText("+$5.00");
  await expect(live.locator("table")).toHaveCount(0);
  await expect(live).toContainText("No pending orders.");
  expect(await stored()).toBe(before);

  // Refused messages show nothing; without a session there is no stream.
  expect((await liveMessage(9999, {}, `tax1_${"A".repeat(43)}`)).status()).toBe(401);
  expect((await liveMessage(9999, { identity: { ...identity, login: "7009999" } })).status()).toBe(409);
  await expect(floating).toContainText("+$5.00");
  const signedOut = await api.get("/api/live", { maxRedirects: 0 });
  expect(signedOut.status()).not.toBe(200);
  expect(signedOut.headers()["content-type"] ?? "").not.toContain("event-stream");

  // No message any more: figures stay, labelled with their time, and are no longer called live.
  await expect(live.getByTestId("live-state")).toHaveText("Stale", { timeout: 30_000 });
  await expect(live).toContainText("not current");
  await liveMessage(6);
  await expect(live.getByTestId("live-state")).toHaveText("Live", { timeout: 3_000 });
});

test("P2J-R1-R: a trade the broker closed appears in the open Journal without a reload, once", async () => {
  await open(page, "/journal");
  await page.getByLabel("Date range", { exact: true }).selectOption("all");
  await page.getByLabel("Journal environment").selectOption("demo");
  const rows = page.getByRole("button", { name: /^Open journal for/ });
  await expect(rows).toHaveCount(1);
  const closing = [
    deal({ ticket: "61011", order: "71091", position: "71091", time: "2026.12.18 09:00:00", type: "buy", entry: "in" }),
    deal({ ticket: "61012", order: "71092", position: "71091", time: "2026.12.18 11:00:00", type: "sell", entry: "out", price: "0.80100", profit: "50.00", reason: "sl" }),
  ];
  expect((await sync({ deals: [...liveDeals, ...closing] })).status()).toBe(200);
  await expect(rows).toHaveCount(2, { timeout: 10_000 });
  expect((await sync({ deals: [...liveDeals, ...closing] })).status()).toBe(200);
  expect(await count("SELECT count(*) AS n FROM app.trading_events WHERE deal_ticket = '61012' AND kind IN ('sl_executed', 'full_close')")).toBe(2);
  expect(await count("SELECT count(*) AS n FROM app.trades t JOIN app.accounts a ON a.id = t.account_id WHERE a.login = $1", [LOGIN])).toBe(2);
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
  expect(await count("SELECT count(*) AS n FROM app.trades t JOIN app.accounts a ON a.id = t.account_id WHERE a.login = $1", [LOGIN])).toBe(2);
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
