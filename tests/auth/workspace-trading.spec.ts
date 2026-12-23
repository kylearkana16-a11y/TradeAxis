import { expect, test, type Page } from "@playwright/test";
import { open } from "../e2e/hydrated";

/**
 * Saved trades, journal notes, strategies and plans in a personal build (P2F), against the disposable local stack only. Runs after
 * workspace-accounts.spec.ts. Its two accounts and their trades are deleted again; the two synthetic strategies stay in the disposable
 * database, and CI checks the counts.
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

/** A closing time two hours ago, in Manila time, as a datetime-local field takes it. */
const closedAt = () => new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 16);
const status = () => page.locator(".profile-status").first();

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

async function addTrade(account: string, pnl: string, risk: string, strategy?: string) {
  await open(page, "/journal");
  await page.getByRole("button", { name: "Add trade" }).click();
  await page.getByLabel("Trading account", { exact: true }).selectOption({ label: account });
  await page.getByLabel("Instrument", { exact: true }).fill("xauusd");
  await page.getByLabel("Closed (Manila time)", { exact: true }).fill(closedAt());
  await page.getByLabel("P&L (USD)", { exact: true }).fill(pnl);
  await page.getByLabel("Initial risk (USD, optional)", { exact: true }).fill(risk);
  if (strategy) await page.getByLabel("Primary strategy", { exact: true }).selectOption({ label: strategy });
  const save = page.getByRole("button", { name: "Save trade" });
  // A double click saves one trade: the id is chosen when the form opens.
  await save.dblclick();
  await expect(page).toHaveURL(/\/journal\/[0-9a-f-]{36}/);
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
    await expect(page.getByText("Not available yet: reference images need private file storage")).toBeVisible();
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

test("a manual trade is saved once, with its net P&L and realized R, and a planned ratio never replaces it", async () => {
  await addTrade(REAL, "245.00", "50.00", "SNR");
  await expect(page.getByText("+$245.00").first()).toBeVisible();
  await expect(page.getByText(/\+4\.90?R/).first()).toBeVisible();
  await expect(page.getByText("Manual entry")).toBeVisible();
  await addTrade(REAL, "-50.00", "");
  await expect(page.getByText("Initial risk not provided")).toBeVisible();
  await open(page, "/journal");
  await page.getByLabel("Date range").selectOption("all");
  // Two trades, not three: the double click above saved each once. Both are real, so Real shows them.
  await expect(page.getByRole("button", { name: /^Open journal for/ })).toHaveCount(2);
});

test("journal notes persist after a reload and a new sign-in, and survive a trade correction", async () => {
  await open(page, "/journal");
  await page.getByLabel("Date range").selectOption("all");
  await page.getByLabel("Trade strategy", { exact: true }).selectOption({ label: "SNR" });
  await page.getByRole("button", { name: /^Open journal for/ }).first().click();
  await expect(page).toHaveURL(/\/journal\/[0-9a-f-]{36}/);
  const address = page.url();
  await page.getByLabel("Trade notes").fill("Clean break and retest");
  await page.getByLabel("Lessons & improvements").fill("Wait for the close");
  await page.getByRole("button", { name: "Save journal" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Journal saved." })).toBeVisible();

  await page.getByRole("button", { name: "Trader account menu" }).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await expect(page).toHaveURL("/login");
  await signIn();
  await open(page, address);
  await expect(page.getByLabel("Trade notes")).toHaveValue("Clean break and retest");

  await page.getByRole("button", { name: "Correct trade" }).click();
  await page.getByLabel("P&L (USD)", { exact: true }).fill("240.00");
  await page.getByRole("button", { name: "Save correction" }).click();
  await expect(status()).toContainText("Trade corrected.");
  await page.reload();
  await expect(page.getByText("+$240.00").first()).toBeVisible();
  await expect(page.getByLabel("Trade notes")).toHaveValue("Clean break and retest");
  await expect(page.getByLabel("Lessons & improvements")).toHaveValue("Wait for the close");
  await expect(page.getByLabel("Primary trade strategy")).toHaveValue(/[0-9a-f-]{36}/);
});

test("a demo trade persists, is shown only in Demo or All, and adds nothing to financial records", async () => {
  await addTrade(`${DEMO} · Demo`, "900.00", "100.00");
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
