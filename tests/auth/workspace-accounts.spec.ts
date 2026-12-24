import { expect, test, type Page } from "@playwright/test";
import { open } from "../e2e/hydrated";

/**
 * Saved accounts and prop firms in a personal build, against the disposable local stack only (playwright.auth.config.ts). Runs after
 * auth.spec.ts, which leaves the owner with this password. Every record it makes is deleted again, and CI then checks that none is left.
 */
const EMAIL = "owner@example.com";
const PASSWORD = "second long password 2";
const FIRM = "Test Prop Firm";
const LABEL = "Disposable 50K";
const RENAMED = "Disposable 50K edited";
const REAL = "Disposable Real 25K";

test.describe.configure({ mode: "serial" });

let page: Page;
test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext()).newPage();
  await open(page, "/login");
  await page.getByLabel("Email address").fill(EMAIL);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
});
test.afterAll(() => page.context().close());

const notice = () => page.locator("#account-notice");
const financeScope = (name: string) => page.getByRole("group", { name: "Finance scope" }).getByRole("button", { name, exact: true }).click();

test("an empty workspace says so on each account page, with no sample record", async () => {
  await open(page, "/accounts");
  await expect(page.getByText("No trading accounts yet.")).toBeVisible();
  await open(page, "/prop-firms");
  await expect(page.getByText("No prop firms yet.")).toBeVisible();
  await open(page, "/accounts/connections");
  await expect(page.getByText("No account connections yet.")).toBeVisible();
  await expect(page.locator("body")).not.toContainText(/Alpha Pro|87041026|Example Broker/);
});

test("a prop firm is saved and survives a reload; a duplicate name is refused", async () => {
  await open(page, "/prop-firms");
  await page.getByRole("button", { name: "Add prop firm" }).click();
  await page.getByLabel("Prop firm name").fill(FIRM);
  await page.getByRole("dialog").getByRole("button", { name: "Add prop firm" }).click();
  await expect(notice()).toContainText("Prop firm added.");
  await page.reload();
  await expect(page.getByText(FIRM, { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Add prop firm" }).click();
  await page.getByLabel("Prop firm name").fill(FIRM.toUpperCase());
  await page.getByRole("dialog").getByRole("button", { name: "Add prop firm" }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("already exists");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
});

test("a demo Free Trial account is saved with its firm, takes no fee or deposit, and appears in every selector", async () => {
  await open(page, "/accounts/connections");
  await page.getByRole("button", { name: "Add connection" }).click();
  await expect(page.getByLabel("Amount actually paid (USD)")).toBeEnabled();
  await page.getByLabel("Prop firm or broker name").fill(FIRM.toLowerCase());
  await page.getByLabel("Account name / plan").fill(LABEL);
  await page.getByLabel("MT5 account number").fill("90000001");
  await page.getByLabel("Exact broker server").fill("Test-Server");
  await page.getByLabel("Nominal account size (USD)").fill("50000");
  await page.getByLabel("Prop account stage").selectOption("Free Trial");
  await page.getByRole("button", { name: "Save account" }).click();
  // A Free Trial is a demo account: a real one is refused and nothing is saved.
  await expect(page.getByRole("alert").filter({ hasText: "Choose Demo" })).toBeVisible();
  await page.getByLabel("Environment", { exact: true }).selectOption("demo");
  // Virtual money: a demo account takes no fee, and nothing is saved.
  await page.getByLabel("Amount actually paid (USD)").fill("49");
  await page.getByRole("button", { name: "Save account" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "virtual money only" })).toBeVisible();
  await page.getByLabel("Amount actually paid (USD)").fill("");
  await page.getByRole("button", { name: "Save account" }).click();
  await expect(page.getByRole("status").filter({ hasText: "manual / not connected" })).toBeVisible();

  await page.reload();
  const card = page.locator(".connection-card").filter({ hasText: LABEL });
  await expect(card).toBeVisible();
  await expect(card.getByText("Manual / Not connected")).toBeVisible();
  await expect(card.getByText("Last sync: —")).toBeVisible();

  // Lifecycle status and broker connection are separate; the Demo badge is on the row; the page has one footer.
  await open(page, "/accounts");
  const row = page.getByRole("row").filter({ hasText: LABEL });
  await expect(row.getByText("Demo", { exact: true })).toBeVisible();
  await expect(row.getByText("Created", { exact: true })).toBeVisible();
  await expect(row.getByText("Manual / Not connected")).toBeVisible();
  await expect(page.locator(".footer")).toHaveCount(1);
  // Overview starts at Real: the demo account is not offered until Demo or All is chosen, and nothing simulated is shown.
  await open(page, "/");
  await expect(page.getByLabel("Overview environment")).toHaveValue("real");
  await expect(page.getByLabel("Overview account").locator("option", { hasText: LABEL })).toHaveCount(0);
  await expect(page.getByText("Simulated results")).toHaveCount(0);
  await page.getByLabel("Overview environment").selectOption("demo");
  await expect(page.getByLabel("Overview account").locator("option", { hasText: `${LABEL} · Demo` })).toHaveCount(1);
  // P2I-R2: a demo Overview shows exactly the four trading cards: no finance section, entry button, banner or cash modes.
  await expect(page.locator(".axis-overview-clean .metric")).toHaveCount(4);
  await expect(page.locator(".axis-overview-clean .metric-label")).toHaveText(["Net P&L", "Win rate", "Profit factor", "Closed trades"]);
  await expect(page.getByLabel("Finance type")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add financial entry" })).toHaveCount(0);
  await expect(page.getByText("Simulated results")).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Calendar mode" })).toHaveCount(0);
  // With no real account in this workspace, All holds only the demo account, so it is not a mix; real cash stays visible.
  await page.getByLabel("Overview environment").selectOption("all");
  await expect(page.getByLabel("Overview account").locator("option", { hasText: `${LABEL} · Demo` })).toHaveCount(1);
  await expect(page.getByLabel("Finance type")).toHaveCount(1);
  await expect(page.getByText("Simulated results")).toHaveCount(0);
  await expect(page.getByText("Real and simulated results")).toHaveCount(0);
  await page.getByLabel("Overview environment").selectOption("real");

  const selectors: [string, string][] = [
    ["/calendar", "Calendar account scope"],
    ["/journal", "Account filter"],
    ["/analytics", "Account filter"],
    ["/prop-firms", "Account filter"],
  ];
  for (const [path, label] of selectors) {
    await open(page, path);
    // The calendar lists the accounts of its chosen environment only.
    if (path === "/calendar") {
      await expect(page.getByLabel(label, { exact: true }).locator("option", { hasText: `${LABEL} · Demo` }), path).toHaveCount(0);
      await page.getByLabel("Calendar environment").selectOption("demo");
    }
    await expect(page.getByLabel(label, { exact: true }).locator("option", { hasText: `${LABEL} · Demo` }), path).toHaveCount(1);
    if (path === "/calendar") await page.getByLabel("Calendar environment").selectOption("real");
  }
  // Finances hold actual money only: the demo account is not a filter there.
  await open(page, "/finances");
  await expect(page.getByLabel("Account filter", { exact: true }).locator("option", { hasText: LABEL })).toHaveCount(0);
  // The firm's saved name is used, whatever the case typed.
  await open(page, "/prop-firms");
  await expect(page.locator(".panel").filter({ hasText: FIRM }).getByText(LABEL).first()).toBeVisible();
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  expect(stored).not.toContain(LABEL);
});

test("an edit keeps the account's address, and it persists after signing out and in", async () => {
  await open(page, "/accounts");
  await page.getByRole("button", { name: `Edit ${LABEL}` }).click();
  await page.getByLabel("Account name / plan").fill(RENAMED);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(notice()).toContainText("Account updated.");
  await page.getByRole("button", { name: `View ${RENAMED}` }).click();
  await expect(page).toHaveURL(/\/accounts\/[0-9a-f-]{36}$/);
  const address = page.url();

  await page.getByRole("button", { name: "Trader account menu" }).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await expect(page).toHaveURL("/login");
  await page.getByLabel("Email address").fill(EMAIL);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
  await open(page, address);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(RENAMED);
  // Demo and Free Trial survive the edit, the reload and the new session.
  await expect(page.locator(".account-meta").getByText("Demo", { exact: true })).toBeVisible();
  // The real connection state, never the sample-data notice, and no balance presented as synchronized.
  await expect(page.getByText("Sample account data")).toHaveCount(0);
  await expect(page.getByRole("main").getByText("Manual / Not connected").first()).toBeVisible();
  await expect(page.getByText("No broker snapshot").first()).toBeVisible();
  await open(page, "/accounts");
  await page.getByRole("button", { name: `Edit ${RENAMED}` }).click();
  await expect(page.getByLabel("Stage", { exact: true })).toHaveValue("Free Trial");
  await expect(page.getByLabel("Environment", { exact: true })).toHaveValue("demo");
  await page.getByRole("button", { name: "Cancel" }).click();
});

test("archive and restore persist; a firm with accounts cannot be deleted", async () => {
  await open(page, "/accounts");
  await page.getByRole("button", { name: `Archive ${RENAMED}` }).click();
  await expect(notice()).toContainText("was archived");
  await page.reload();
  await page.getByRole("button", { name: "Archived (1)" }).click();
  await page.getByRole("button", { name: `Restore ${RENAMED}` }).click();
  await expect(notice()).toContainText("was restored");
  await page.reload();
  await expect(page.getByRole("button", { name: "Archived (0)" })).toBeVisible();

  await open(page, "/prop-firms");
  await page.getByRole("button", { name: `Delete ${FIRM}` }).click();
  await expect(page.getByRole("alertdialog")).toContainText("never deleted together with its accounts");
  await expect(page.getByRole("alertdialog").getByRole("button", { name: "Delete firm" })).toHaveCount(0);
  await page.getByRole("alertdialog").getByRole("button", { name: "Close" }).click();
});

test("financial records persist: an initial fee, a general expense, a settled payout and exact-text deletions", async () => {
  // Only the demo account exists: general records work, account-specific ones show an empty state and cannot be saved.
  await open(page, "/finances");
  await page.getByRole("button", { name: "Add financial record" }).click();
  await expect(page.getByLabel("Record scope")).toHaveValue("general");
  await expect(page.getByLabel("Linked account (optional)")).toHaveCount(0);
  await expect(page.getByLabel("Deductibility review")).toHaveValue("unreviewed");
  await page.getByLabel("Transaction type").selectOption("refund");
  await expect(page.getByLabel("Deductibility review")).toHaveCount(0);
  await page.getByLabel("Record scope").selectOption("account");
  await expect(page.getByText("No eligible real accounts")).toBeVisible();
  await expect(page.getByText("Demo accounts are excluded from actual financial records.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to Accounts" })).toHaveAttribute("href", "/accounts");
  await expect(page.getByRole("button", { name: "Save financial record" })).toBeDisabled();
  await page.getByRole("button", { name: "Cancel" }).click();

  // A real evaluation saved with its fee in one transaction.
  await open(page, "/accounts/connections");
  await page.getByRole("button", { name: "Add connection" }).click();
  await page.getByLabel("Prop firm or broker name").fill(FIRM);
  await page.getByLabel("Account name / plan").fill(REAL);
  await page.getByLabel("MT5 account number").fill("90000002");
  await page.getByLabel("Exact broker server").fill("Test-Server");
  await page.getByLabel("Nominal account size (USD)").fill("25000");
  await page.getByLabel("Amount actually paid (USD)").fill("149");
  await page.getByRole("button", { name: "Save account" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Initial financial records saved." })).toBeVisible();

  // A real software cost for the whole business; the demo account is not offered as its link.
  await open(page, "/finances");
  await page.getByRole("button", { name: "Add financial record" }).click();
  await page.getByLabel("Record scope").selectOption("general");
  await page.getByLabel("Category", { exact: true }).selectOption("TradingView");
  await page.getByLabel("Actual amount", { exact: true }).fill("14.95");
  await expect(page.getByLabel("Linked account (optional)").locator("option", { hasText: REAL })).toHaveCount(1);
  await expect(page.getByLabel("Linked account (optional)").locator("option", { hasText: RENAMED })).toHaveCount(0);
  await expect(page.getByLabel("Linked account (optional)")).toHaveValue("");
  await page.getByRole("button", { name: "Save financial record" }).click();
  await expect(page.getByRole("status")).toContainText("Financial record saved.");

  // A demo account is not offered for account-specific cash; a pending payout of the real account is marked received.
  await page.getByRole("button", { name: "Add financial record" }).click();
  await page.getByLabel("Record scope").selectOption("account");
  await expect(page.getByLabel("Trading account").locator("option", { hasText: RENAMED })).toHaveCount(0);
  // A prop account offers prop fees, payouts and refunds, never a deposit; only its expenses take a deductibility review.
  await expect(page.getByLabel("Record type / category").locator("option", { hasText: /deposit|withdrawal/i })).toHaveCount(0);
  await expect(page.getByLabel("Deductibility review")).toBeVisible();
  await page.getByLabel("Record type / category").selectOption({ label: "Payout pending (not received)" });
  await expect(page.getByLabel("Deductibility review")).toHaveCount(0);
  await page.getByLabel("Actual amount (USD)").fill("300");
  await page.getByRole("button", { name: "Save financial record" }).click();
  await expect(page.getByRole("status")).toContainText("Financial record saved.");
  await financeScope("All Finances");
  await expect(page.getByText("$300.00 pending")).toBeVisible();
  await financeScope("Prop Firms");
  await page.getByRole("group", { name: "Financial record type" }).getByRole("button", { name: "Pending payouts" }).click();
  // Received in two payments on the server: $200 first leaves $100 outstanding, then the rest.
  await page.getByRole("button", { name: "Record payment for payout of $300.00" }).click();
  await page.getByLabel("Received amount").fill("200");
  await page.getByRole("button", { name: "Confirm received" }).click();
  await expect(page.getByRole("status")).toContainText("Payment recorded.");
  await page.reload();
  await financeScope("Prop Firms");
  await page.getByRole("group", { name: "Financial record type" }).getByRole("button", { name: "Pending payouts" }).click();
  await expect(page.locator("main tbody tr").first()).toContainText("Partially Received");
  await page.getByRole("button", { name: "Record payment for payout of $100.00" }).click();
  await page.getByLabel("Received amount").fill("100.01");
  await page.getByRole("button", { name: "Confirm received" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "more than the outstanding $100.00" })).toBeVisible();
  await page.getByLabel("Received amount").fill("100");
  await page.getByRole("button", { name: "Confirm received" }).click();
  await expect(page.getByRole("status")).toContainText("Payout fully received.");

  // Saved on the server: the totals survive a reload, the general expense counts once, nothing is in browser storage.
  await page.reload();
  await financeScope("All Finances");
  await expect(page.getByText("$149.00 prop · $14.95 other")).toBeVisible();
  await expect(page.getByText("$0.00 pending")).toBeVisible();
  // Net result: $300.00 received − $163.95 paid.
  await expect(page.getByText(/^\+?\$136\.05$/).first()).toBeVisible();
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  expect(stored).not.toMatch(/TradingView|14\.95|300/);

  // Deleting a record needs its exact text.
  await page.getByRole("button", { name: /^Delete TradingView of / }).click();
  const dialog = page.getByRole("alertdialog", { name: "Delete financial record permanently?" });
  await dialog.getByLabel("Enter this text exactly to confirm").fill("DELETE TradingView 14.95");
  await dialog.getByRole("button", { name: "Delete record" }).click();
  await expect(page.getByRole("status")).toContainText("Financial record deleted.");
  await page.reload();
  await financeScope("All Finances");
  await expect(page.getByText("$149.00 prop · $0.00 other")).toBeVisible();

  // The real account goes with its own fee and payout, counted on the server.
  await open(page, "/accounts");
  await page.getByRole("button", { name: `Delete ${REAL}` }).click();
  const remove = page.getByRole("alertdialog", { name: "Delete account permanently?" });
  await expect(remove.locator(".stat-line").filter({ hasText: "Financial records" }).locator("strong")).toHaveText("2");
  await remove.getByLabel("Enter this text exactly to confirm").fill(`DELETE ${REAL}`);
  await remove.getByRole("button", { name: "Delete account" }).click();
  await expect(notice()).toContainText(`${REAL} was deleted.`);
});

test("permanent deletion needs the exact text, then the account and the empty firm are gone for good", async () => {
  await open(page, "/accounts");
  await page.getByRole("button", { name: `Delete ${RENAMED}` }).click();
  const dialog = page.getByRole("alertdialog", { name: "Delete account permanently?" });
  const remove = dialog.getByRole("button", { name: "Delete account" });
  await expect(dialog.getByRole("group", { name: "Records that will be deleted" })).toBeVisible();
  await dialog.getByLabel("Enter this text exactly to confirm").fill(`DELETE ${RENAMED} `);
  await expect(remove).toBeDisabled();
  await dialog.getByLabel("Enter this text exactly to confirm").fill(`DELETE ${RENAMED}`);
  await remove.click();
  await expect(notice()).toContainText(`${RENAMED} was deleted.`);
  await page.reload();
  await expect(page.getByText("No trading accounts yet.")).toBeVisible();

  await open(page, "/prop-firms");
  await page.getByRole("button", { name: `Delete ${FIRM}` }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete firm" }).click();
  await expect(notice()).toContainText("No account was changed.");
  await page.reload();
  await expect(page.getByText("No prop firms yet.")).toBeVisible();
});
