import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { expect, request, test, type APIRequestContext, type Page } from "@playwright/test";
import { Client } from "pg";
import { open } from "../e2e/hydrated";

/**
 * P2J-R signed-in acceptance on the disposable local stack (CI only): TradeAxis Connector's browser authorization. The page is opened the
 * way the connector opens it (challenge + detected accounts in the link), sign-in returns to it, the owner approves, and a simulated connector
 * (plain HTTP, no cookies, exactly what connector-desktop sends) claims with its verifier, synchronizes and disconnects itself. Synthetic
 * values only; the account and firm are deleted through the app at the end, so CI's count check is unchanged.
 */
const EMAIL = "owner@example.com";
const PASSWORD = "second long password 2";
const FIRM = "Desktop Test Broker";
const LABEL = "Desktop Demo 50K";
const LOGIN = "7006666";
const SERVER = "Synthetic-Desktop";
const SHOTS = "artifacts/acceptance/p2j-r-desktop";

test.describe.configure({ mode: "serial", timeout: 300_000 });

let page: Page;
let api: APIRequestContext;
const verifier = `tav1_${randomBytes(32).toString("base64url")}`;
const challenge = createHash("sha256").update(verifier).digest("hex");
const code = `${challenge.slice(0, 4)}-${challenge.slice(4, 8)}`.toUpperCase();
const identity = { login: LOGIN, server: SERVER, company: "Synthetic Broker Ltd", currency: "USD", tradeMode: "demo", marginMode: "hedging" };
const unknown = { ...identity, login: "7006667", server: "Unknown-Server" };
const terminal = { build: 5100, connected: true, offsetMinutes: 0 };
const detected = [{ identity, offsetMinutes: 0, terminal: "Synthetic MT5" }, { identity: unknown, offsetMinutes: 0, terminal: "Second MT5" }];
const link = `/connector/authorize?c=${challenge}&a=${Buffer.from(JSON.stringify(detected)).toString("base64url")}&n=CI-PC`;
let token = "";
let seq = 0;
const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });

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
const claim = () => api.post("/api/connector/v1/desktop/claim", { data: { v: 1, verifier, terminals: [{ identity, terminal }, { identity: unknown, terminal }] } });

test.beforeAll(async ({ browser }) => {
  mkdirSync(SHOTS, { recursive: true });
  page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  api = await request.newContext({ baseURL: "http://localhost:3000" });
});
test.afterAll(async () => {
  await api.dispose();
  await page.context().close();
});

test("C: the connector's link asks for sign-in and returns to the authorization page", async () => {
  await page.goto(link);
  await expect(page).toHaveURL(/\/login\?next=%2Fconnector%2Fauthorize/);
  await expect(page.getByText("Sign in to authorize TradeAxis Connector.")).toBeVisible();
  await page.getByLabel("Email address").fill(EMAIL);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(new RegExp(`/connector/authorize\\?c=${challenge}`));
  const card = page.getByTestId("desktop-authorize");
  await expect(card).toContainText("TradeAxis Connector on CI-PC asks to report these MT5 accounts");
  await expect(page.getByTestId("match-code")).toHaveText(code);
  // Neither account is saved yet: nothing can be ticked, and nothing is created.
  await expect(page.getByTestId("desktop-account")).toHaveCount(2);
  await expect(page.getByTestId("desktop-account").first()).toContainText("No saved account is MT5 login 7006666");
  await expect(page.getByLabel(`MT5 ${LOGIN} · ${SERVER}`)).toBeDisabled();
  await expect(page.getByRole("button", { name: "Authorize 0 accounts" })).toBeDisabled();
  expect(await count("SELECT count(*) AS n FROM app.accounts WHERE login IN ($1, $2)", [LOGIN, unknown.login])).toBe(0);
  // Sign-in never returns to any other page: a signed-in visit with another `next` goes to the Overview.
  await open(page, "/login?next=%2Fsettings");
  await expect(page).not.toHaveURL(/settings/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
});

test("setup: the owner adds the account in Accounts (Real/Demo and type chosen there)", async () => {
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
  // Connect MT5 now leads with TradeAxis Connector; the Expert Advisor is the fallback.
  const card = page.locator(".connection-card").filter({ hasText: LABEL });
  await card.getByRole("button", { name: `Connect MT5: ${LABEL}` }).click();
  const panel = page.getByTestId("mt5-connect-panel");
  await expect(panel.getByRole("link", { name: "Download TradeAxis Connector" })).toHaveAttribute("href", "/connector/TradeAxisConnectorSetup.exe");
  await expect(panel.getByRole("button", { name: "Create pairing code" })).toBeHidden();
  await panel.getByText("Fallback: MT5 Expert Advisor (manual pairing)").click();
  await expect(panel.getByRole("button", { name: "Create pairing code" })).toBeVisible();
  await panel.scrollIntoViewIfNeeded();
  await shot("1-connect-mt5-desktop-first");
});

test("C, D, K: approve in the browser; the connector claims once with its verifier and synchronizes", async () => {
  expect((await claim()).status()).toBe(200);
  expect((await (await claim()).json()).terminals.map((t: { status: string }) => t.status)).toEqual(["waiting", "waiting"]);

  await open(page, link);
  const matched = page.getByTestId("desktop-account").filter({ hasText: `MT5 ${LOGIN}` });
  await expect(matched).toContainText(`Matches ${LABEL} (Demo, Prop Evaluation in TradeAxis; kept as saved)`);
  await expect(matched.getByLabel("Broker server time zone")).toHaveValue("UTC");
  await expect(page.getByLabel(`MT5 ${LOGIN} · ${SERVER}`)).toBeChecked();
  await expect(page.getByLabel(`MT5 ${unknown.login} · ${unknown.server}`)).toBeDisabled();
  await shot("2-authorize-review");
  await page.getByRole("button", { name: "Authorize 1 account" }).click();
  await expect(page.getByRole("status")).toContainText(`Authorized ${LABEL}. Return to TradeAxis Connector`);
  await shot("3-authorized");

  // A wrong verifier finds nothing; the right one activates exactly the approved account.
  const wrong = await api.post("/api/connector/v1/desktop/claim", { data: { v: 1, verifier: `tav1_${randomBytes(32).toString("base64url")}`, terminals: [{ identity, terminal }] } });
  expect((await wrong.json()).terminals[0].status).toBe("waiting");
  const claimed = await (await claim()).json();
  expect(claimed.terminals[0]).toMatchObject({ login: LOGIN, status: "active", account: { environment: "demo" } });
  expect(claimed.terminals[1]).toMatchObject({ login: unknown.login, status: "waiting" });
  token = claimed.terminals[0].token;
  expect((await (await claim()).json()).terminals[0].status).toBe("waiting"); // single use

  const synced = await api.post("/api/connector/v1/sync", {
    headers: { authorization: `Bearer ${token}` },
    data: {
      v: 1, batchId: randomUUID(), seq: ++seq, sentAt: new Date().toISOString(), identity, terminal: { ...terminal, offsetMinutes: null },
      account: { balance: "50000.00", equity: "50020.00", profit: "20.00", margin: "40.00", freeMargin: "49980.00", marginLevel: "125050.00", credit: "0.00" },
      positions: [{ ticket: "81001", symbol: "EURUSD", type: "buy", volume: "1", priceOpen: "1.1", time: "2026.12.20 08:00:00", priceCurrent: "1.1002", sl: null, tp: null, profit: "20.00", swap: "0.00" }],
      orders: [], deals: [], history: { from: "1970.01.01 00:00:00", to: "2026.12.20 09:00:00", complete: true },
    },
  });
  expect(synced.status()).toBe(200);
  expect(await count("SELECT count(*) AS n FROM app.open_positions p JOIN app.accounts a ON a.id = p.account_id WHERE a.login = $1", [LOGIN])).toBe(1);
  expect(await count("SELECT count(*) AS n FROM app.accounts WHERE login IN ($1, $2)", [LOGIN, unknown.login])).toBe(1);

  // This browser now offers Open TradeAxis Connector instead of another download.
  await open(page, "/accounts/connections");
  await page.getByRole("button", { name: "+ Connect MT5", exact: true }).click();
  await expect(page.getByTestId("mt5-connect-panel").getByRole("link", { name: "Open TradeAxis Connector" })).toHaveAttribute("href", "tradeaxis-connector://open");
  await shot("4-open-connector");
});

test("AA: the connector disconnects itself; its token stops at once and the records stay", async () => {
  expect((await api.post("/api/connector/v1/revoke", { headers: { authorization: `Bearer ${token}` }, data: { v: 1 } })).status()).toBe(200);
  const refused = await api.post("/api/connector/v1/sync", {
    headers: { authorization: `Bearer ${token}` },
    data: { v: 1, batchId: randomUUID(), seq: ++seq, sentAt: new Date().toISOString(), identity, terminal, account: null },
  });
  expect(refused.status()).toBe(401);
  expect(await count("SELECT count(*) AS n FROM app.connector_devices d JOIN app.accounts a ON a.id = d.account_id WHERE a.login = $1 AND d.status = 'revoked'", [LOGIN])).toBe(1);
});

test("cleanup through the app", async () => {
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
  for (const table of ["accounts", "open_positions", "connector_devices", "account_connections"]) {
    expect(await count(`SELECT count(*) AS n FROM app.${table}`), table).toBe(0);
  }
});
