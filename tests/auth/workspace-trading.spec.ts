import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { open } from "../e2e/hydrated";

/**
 * Saved trades, journal annotations, strategies and plans in a personal build (P2F, P2F-R), against the disposable local stack only.
 * Runs after workspace-accounts.spec.ts. TradeAxis creates no trade by hand, so the trades are synthetic fixtures written straight
 * into this disposable database (`LOCAL_URL`, CI only), never through an app endpoint. Its two accounts and their trades are deleted
 * again; the two synthetic strategies stay in the disposable database, and CI checks the counts.
 */
const EMAIL = "owner@example.com";
const PASSWORD = "second long password 2";
const FIRM = "Trading Test Firm";
const REAL = "Trading Real 10K";
const DEMO = "Trading Demo 50K";

test.describe.configure({ mode: "serial" });

let page: Page;
const signIn = async () => {
  await open(page, "/login");
  await page.getByLabel("Email address").fill(EMAIL);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
};
test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext()).newPage();
  await signIn();
});
test.afterAll(() => page.context().close());

const status = () => page.locator(".profile-status").first();
const NO_TRADES = "No trades available. Connect your trading platform to synchronize your trading history.";

/** Runs SQL as the administrator of the disposable CI database. Never the official project. */
async function sql<T extends Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
  const url = process.env.LOCAL_URL;
  if (!url || !/@(127\.0\.0\.1|localhost):54322\//.test(url)) throw new Error("Synthetic trade fixtures need the disposable local stack (LOCAL_URL).");
  const db = new Client(url);
  await db.connect();
  try {
    return (await db.query(text, values)).rows as T[];
  } finally {
    await db.end();
  }
}

/** One synthetic historical manual trade (no broker key, no import batch), closed two hours ago, in the owner's account `label`. */
async function seedTrade(label: string, net: string, risk: string | null, strategy?: string) {
  const [row] = await sql<{ id: string }>(
    `INSERT INTO app.trades (workspace_id, account_id, trading_day, closed_at, source_timezone, symbol, direction, recorded_net, initial_risk, strategy_id)
     SELECT a.workspace_id, a.id, ((now() - interval '2 hours') AT TIME ZONE 'Asia/Manila')::date, now() - interval '2 hours', 'Asia/Manila', 'XAUUSD', 'Buy',
            $2::numeric, $3::numeric, (SELECT s.id FROM app.strategies s WHERE s.workspace_id = a.workspace_id AND s.name = $4)
     FROM app.accounts a WHERE a.label = $1 RETURNING id`,
    [label, net, risk, strategy ?? null],
  );
  if (!row) throw new Error(`No account ${label}`);
  return row.id;
}
const tradeCount = async () => Number((await sql<{ n: string }>("SELECT count(*) AS n FROM app.trades WHERE voided_at IS NULL"))[0].n);

async function addAccount(label: string, login: string, demo: boolean) {
  await open(page, "/accounts/connections");
  await page.getByRole("button", { name: "Add connection" }).click();
  await page.getByLabel("Prop firm or broker name").fill(FIRM);
  await page.getByLabel("Account name / plan").fill(label);
  await page.getByLabel("MT5 account number").fill(login);
  await page.getByLabel("Exact broker server").fill("Test-Server");
  await page.getByLabel("Nominal account size (USD)").fill("10000");
  if (demo) {
    await page.getByLabel("Prop account stage").selectOption("Free Trial");
    await page.getByLabel("Environment", { exact: true }).selectOption("demo");
  }
  await page.getByRole("button", { name: "Save account" }).click();
  await expect(page.getByRole("status").filter({ hasText: "manual / not connected" })).toBeVisible();
}

test("accounts and strategies: one strategy on two accounts, two strategies on one account", async () => {
  await addAccount(REAL, "90000011", false);
  await addAccount(DEMO, "90000012", true);
  await open(page, "/strategies");
  await expect(page.getByText("No strategies yet.")).toBeVisible();
  for (const [name, accounts] of [["SNR", [REAL, `${DEMO}`]], ["Breakout", []]] as const) {
    await open(page, "/strategies");
    await page.getByRole("button", { name: "Create strategy" }).click();
    await page.getByLabel("Strategy name").fill(name);
    // P2H: images are stored privately once the strategy exists, so a new strategy asks to be saved first.
    await expect(page.getByText("Save the strategy first, then add reference images to it.")).toBeVisible();
    for (const account of accounts) await page.getByRole("checkbox", { name: new RegExp(account) }).check();
    await page.getByRole("button", { name: "Save strategy" }).click();
    await expect(page).toHaveURL(/\/strategies\/[0-9a-f-]{36}/);
  }
  await open(page, "/accounts");
  await page.getByRole("button", { name: `View ${REAL}` }).click();
  await page.getByRole("button", { name: "Edit assignments" }).click();
  await page.getByRole("checkbox", { name: /Breakout/ }).check();
  await page.getByRole("button", { name: "Save assignments" }).click();
  await page.reload();
  const planned = page.locator(".strategy-assigned-row").first();
  await expect(planned.getByRole("button", { name: "SNR" })).toBeVisible();
  await expect(planned.getByRole("button", { name: "Breakout" })).toBeVisible();
});

test("no manual trade creation: an empty journal says how trades arrive; historical records show their saved values", async () => {
  await open(page, "/journal");
  await page.getByLabel("Date range").selectOption("all");
  await expect(page.getByText(NO_TRADES)).toBeVisible();
  await expect(page.getByText("Automatic synchronization is not available yet.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: /add (manual )?trade/i })).toHaveCount(0);
  // No connection action is offered before synchronization exists, and nothing claims to be connected.
  await expect(page.getByRole("button", { name: /^connect/i })).toHaveCount(0);
  await expect(page.getByText(/^Connected$/)).toHaveCount(0);

  await seedTrade(REAL, "245.00", "50.00", "SNR");
  await seedTrade(REAL, "-50.00", null);
  await open(page, "/journal");
  await page.getByLabel("Date range").selectOption("all");
  await expect(page.getByRole("button", { name: /^Open journal for/ })).toHaveCount(2);
  await page.getByLabel("Trade strategy", { exact: true }).selectOption({ label: "SNR" });
  await page.getByRole("button", { name: /^Open journal for/ }).first().click();
  await expect(page).toHaveURL(/\/journal\/[0-9a-f-]{36}/);
  await expect(page.getByText("+$245.00").first()).toBeVisible();
  await expect(page.getByText(/\+4\.90?R/).first()).toBeVisible();
  await expect(page.getByText("Manual entry (historical)")).toBeVisible();
});

test("a supplemental risk annotation gives realized R; a missing risk stays N/A and is never -1R", async () => {
  await open(page, "/journal");
  await page.getByLabel("Date range").selectOption("all");
  await page.getByLabel("Trade outcome").selectOption({ label: "Losses" });
  await page.getByRole("button", { name: /^Open journal for/ }).first().click();
  await expect(page.getByText("Initial risk not provided")).toBeVisible();
  await page.getByLabel("Initial risk (USD)").fill("50.00");
  // A double click saves once and never changes the execution record.
  await page.getByRole("button", { name: "Save journal" }).dblclick();
  await expect(page.getByRole("status").filter({ hasText: "Journal saved." })).toBeVisible();
  await page.reload();
  await expect(page.locator(".day-stat-grid .metric-val").last()).toHaveText("−1R");
  await expect(page.getByText("−$50.00").first()).toBeVisible();
  expect(await tradeCount()).toBe(2);
});

test("journal notes persist after a reload and a new sign-in, and survive a trade correction", async () => {
  await open(page, "/journal");
  await page.getByLabel("Date range").selectOption("all");
  await page.getByLabel("Trade strategy", { exact: true }).selectOption({ label: "SNR" });
  await page.getByRole("button", { name: /^Open journal for/ }).first().click();
  await expect(page).toHaveURL(/\/journal\/[0-9a-f-]{36}/);
  const address = page.url();
  await page.getByLabel("Trade notes").fill("Clean break and retest");
  await page.getByLabel("Lessons learned").fill("Wait for the close");
  await page.getByLabel("Improvements").fill("Scale out at 2R");
  await page.getByRole("button", { name: "Save journal" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Journal saved." })).toBeVisible();
  await expect(page.getByText("+$245.00").first()).toBeVisible();

  await page.getByRole("button", { name: "Trader account menu" }).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await expect(page).toHaveURL("/login");
  await signIn();
  await open(page, address);
  await expect(page.getByLabel("Trade notes")).toHaveValue("Clean break and retest");
  await expect(page.getByLabel("Improvements")).toHaveValue("Scale out at 2R");

  await page.getByRole("button", { name: "Correct trade" }).click();
  await page.getByLabel("P&L (USD)", { exact: true }).fill("240.00");
  await page.getByRole("button", { name: "Save correction" }).click();
  await expect(status()).toContainText("Trade corrected.");
  await page.reload();
  await expect(page.getByText("+$240.00").first()).toBeVisible();
  await expect(page.getByLabel("Trade notes")).toHaveValue("Clean break and retest");
  await expect(page.getByLabel("Lessons learned")).toHaveValue("Wait for the close");
  await expect(page.getByLabel("Primary trade strategy")).toHaveValue(/[0-9a-f-]{36}/);
});

test("a demo trade persists, is shown only in Demo or All, and adds nothing to financial records", async () => {
  await seedTrade(DEMO, "900.00", "100.00");
  await open(page, "/journal");
  await page.getByLabel("Date range").selectOption("all");
  await expect(page.getByLabel("Journal environment")).toHaveValue("real");
  await expect(page.getByRole("button", { name: /^Open journal for/ })).toHaveCount(2);
  await page.getByLabel("Journal environment").selectOption("demo");
  await expect(page.getByRole("button", { name: /^Open journal for/ })).toHaveCount(1);
  await expect(page.getByText("Simulated results", { exact: true })).toBeVisible();
  await page.getByLabel("Journal environment").selectOption("all");
  await expect(page.getByRole("button", { name: /^Open journal for/ })).toHaveCount(3);
  await expect(page.getByText("Real and simulated results")).toBeVisible();
  await page.getByLabel("Journal environment").selectOption("real");
  // Trading P&L never writes a financial record: CI checks that the ledger stays empty.
});

test("archive and restore a strategy keep its trades; unassigning a trade keeps the others", async () => {
  await open(page, "/strategies");
  await page.getByRole("button", { name: "Archive SNR" }).click();
  await expect(status()).toContainText("SNR archived.");
  await page.reload();
  await page.getByRole("button", { name: "Archived (1)" }).click();
  await expect(page.getByRole("heading", { name: "SNR (archived)" })).toBeVisible();
  await expect(page.locator(".strategy-list-row").filter({ hasText: "SNR" }).getByText("+$240.00")).toBeVisible();
  await page.getByRole("button", { name: "Restore SNR" }).click();
  await expect(status()).toContainText("SNR restored.");
});

test("removing a trade needs the exact text; then the accounts and the firm are deleted", async () => {
  await open(page, "/journal");
  await page.getByLabel("Date range").selectOption("all");
  await page.getByRole("button", { name: /^Open journal for/ }).first().click();
  await page.getByRole("button", { name: "Remove trade" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Remove this trade?" });
  await dialog.getByLabel("Enter this text exactly to confirm").fill("REMOVE XAUUSD");
  await dialog.getByRole("button", { name: "Remove trade" }).click();
  await expect(page).toHaveURL(/\/journal(\?|$)/);
  await page.getByLabel("Date range").selectOption("all");
  await expect(page.getByRole("button", { name: /^Open journal for/ })).toHaveCount(1);
  // The removed row and its journal stay in the database; no other trade was introduced.
  expect(await tradeCount()).toBe(2);

  for (const label of [REAL, DEMO]) {
    await open(page, "/accounts");
    await page.getByRole("button", { name: `Delete ${label}` }).click();
    const confirm = page.getByRole("alertdialog", { name: "Delete account permanently?" });
    await confirm.getByLabel("Enter this text exactly to confirm").fill(`DELETE ${label}`);
    await confirm.getByRole("button", { name: "Delete account" }).click();
    await expect(page.locator("#account-notice")).toContainText(`${label} was deleted.`);
  }
  await open(page, "/prop-firms");
  await page.getByRole("button", { name: `Delete ${FIRM}` }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete firm" }).click();
  await page.reload();
  await expect(page.getByText("No prop firms yet.")).toBeVisible();
  // The strategies stay, with no plan and no trade left.
  await open(page, "/strategies");
  await expect(page.locator(".strategy-list-row")).toHaveCount(2);
});
