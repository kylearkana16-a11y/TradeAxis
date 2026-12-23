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

test("an account is saved with its firm, takes no fee or deposit, and appears in every selector", async () => {
  await open(page, "/accounts/connections");
  await page.getByRole("button", { name: "Add connection" }).click();
  await expect(page.getByLabel("Amount actually paid (USD)")).toBeDisabled();
  await page.getByLabel("Prop firm or broker name").fill(FIRM.toLowerCase());
  await page.getByLabel("Account name / plan").fill(LABEL);
  await page.getByLabel("MT5 account number").fill("90000001");
  await page.getByLabel("Exact broker server").fill("Test-Server");
  await page.getByLabel("Nominal account size (USD)").fill("50000");
  await page.getByRole("button", { name: "Save account" }).click();
  await expect(page.getByRole("status").filter({ hasText: "manual / not connected" })).toBeVisible();

  await page.reload();
  await expect(page.locator(".connection-card").getByText(LABEL)).toBeVisible();
  const selectors: [string, string][] = [
    ["/", "Overview account"],
    ["/calendar", "Calendar account scope"],
    ["/journal", "Account filter"],
    ["/analytics", "Account filter"],
    ["/finances", "Account filter"],
    ["/prop-firms", "Account filter"],
    ["/imports", "Destination account"],
  ];
  for (const [path, label] of selectors) {
    await open(page, path);
    await expect(page.getByLabel(label, { exact: true }).locator("option", { hasText: LABEL }), path).toHaveCount(1);
  }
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
