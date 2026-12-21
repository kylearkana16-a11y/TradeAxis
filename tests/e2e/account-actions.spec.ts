import { expect, test, type Page } from "@playwright/test";
import { hydrated, open, showsBar } from "./hydrated";

let problems: string[];
test.beforeEach(({ page }) => {
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
});
test.afterEach(() => expect(problems).toEqual([]));

const row = (page: Page, name: string) => page.locator(".account-row", { hasText: name });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const EMPTY = {
  id: "manual-empty", name: "Sample Firm", label: "Empty 10K", type: "Prop Evaluation", status: "Created", size: 10000, equity: null,
  balance: null, code: "SF", login: "555", broker: "Sample Firm", server: "Sample-Demo", platform: "MT5", observedAt: null,
};
const PREFIX = "tradeaxis.preview.";
const saved = (page: Page, key: string) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "null"), PREFIX + key);

/** Adds an account without any record, and one unrelated account that must survive. */
async function addEmptyAccount(page: Page) {
  await open(page, "/accounts");
  await page.evaluate(([prefix, empty]) => {
    localStorage.setItem(`${prefix}accounts`, JSON.stringify([empty, { ...empty, id: "manual-other", label: "Other 10K", login: "556" }]));
    localStorage.setItem(`${prefix}assignments`, JSON.stringify({ [empty.id]: ["snr"], "manual-other": ["crt"] }));
  }, [PREFIX, EMPTY] as const);
  await page.reload();
  await hydrated(page);
}

test("view opens the account overview from every listing", async ({ page }) => {
  for (const path of ["/accounts", "/prop-firms"]) {
    await open(page, path);
    await expect(page.getByRole("columnheader", { name: "Actions" }).first()).toBeVisible();
    await button(page, "View Alpha Pro 50K").click();
    await expect(page).toHaveURL("/accounts/acg");
  }
});

test("editing is validated, saved and shown on every page", async ({ page }) => {
  await open(page, "/accounts");
  await button(page, "Edit Alpha Pro 50K").click();
  const form = page.getByRole("dialog", { name: "Edit account" });
  await form.getByLabel("MT5 account number").fill("12a");
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(form.getByRole("alert")).toContainText("digits only");
  await form.getByLabel("MT5 account number").fill("87041285");
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(form.getByRole("alert")).toContainText("already exists");
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(page).toHaveURL("/accounts");
  await expect(button(page, "Edit Alpha Pro 50K")).toBeFocused();
  expect(await saved(page, "accountEdits")).toBeNull();

  await button(page, "Edit Alpha Pro 50K").click();
  await form.getByLabel("Account name / plan").fill("Alpha Renamed");
  await form.getByLabel("Status").selectOption("Breached");
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(form).toBeHidden();
  await expect(page.getByText("Account updated.")).toBeVisible();
  await expect(row(page, "Alpha Renamed")).toContainText("Breached");
  await expect(row(page, "Alpha Renamed")).toContainText("+$868.68");
  await open(page, "/");
  await expect(page.getByLabel("Overview account").locator("option", { hasText: "Alpha Renamed" })).toHaveCount(1);
  await open(page, "/journal/T-1001");
  await expect(page.getByText("Trade journal · Alpha Renamed")).toBeVisible();
});

test("deleting an account removes its records everywhere and survives a reload", async ({ page }) => {
  await open(page, "/accounts");
  await button(page, "Delete Alpha Pro 50K").click();
  const dialog = page.getByRole("alertdialog", { name: "Delete account permanently?" });
  await expect(dialog).toContainText("Alpha Capital Group · Prop Funded · MT5 #87041026");
  await expect(dialog.locator(".stat-line strong")).toHaveText(["15", "4", "0", "0", "0"]);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(button(page, "Delete Alpha Pro 50K")).toBeFocused();
  await expect(row(page, "Alpha Pro 50K")).toHaveCount(2);

  await button(page, "Delete Alpha Pro 50K").click();
  await page.getByLabel("Enter this text exactly to confirm").fill("DELETE Alpha Pro 50K");
  await page.getByRole("button", { name: "Delete account" }).click();
  await expect(page.getByText("Alpha Pro 50K was deleted.")).toBeVisible();
  await page.reload();
  await hydrated(page);
  await expect(page.getByRole("button", { name: "All accounts (4)" })).toBeVisible();
  await open(page, "/accounts/acg");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Account not found");
  await open(page, "/journal/T-1001");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Trade not found");
  await open(page, "/prop-firms");
  await expect(page.locator(".metric-val")).toHaveText(["$697.00", "$0.00", "−$598.00", "-85.8%"]);
  await open(page, "/strategies");
  await expect(page.locator(".strategy-list-row h2")).toHaveText(["SNR", "CRT", "Breakout"]);
});

test("a linked general expense outlives its account", async ({ page }) => {
  await open(page, "/accounts");
  await button(page, "Delete Live trading account").click();
  await expect(page.getByRole("alertdialog")).toContainText("General expenses linked to this account: 1");
  await page.getByLabel("Enter this text exactly to confirm").fill("DELETE Live trading account");
  await page.getByRole("button", { name: "Delete account" }).click();
  await open(page, "/finances");
  await page.getByRole("button", { name: "General expenses", exact: true }).click();
  await expect(page.locator("main tbody tr")).toHaveCount(1);
  await expect(page.locator("main tbody tr")).toContainText("TradingView");
});

test("archiving keeps the history and only leaves the active lists", async ({ page }) => {
  await open(page, "/prop-firms");
  const totals = await page.locator(".metric-val").allTextContents();
  await button(page, "Archive Alpha Pro 50K").click();
  await expect(page.locator("#account-notice")).toContainText("Alpha Pro 50K was archived.");
  await expect(page.locator("#account-notice")).toBeFocused();
  await expect(page.locator(".account-row")).toHaveCount(3);
  await expect(page.locator(".metric-val")).toHaveText(totals);
  await page.reload();
  await hydrated(page);
  await expect(page.locator(".account-row")).toHaveCount(3);
  await expect(page.getByLabel("Account filter").locator("option", { hasText: "Alpha Pro 50K (archived)" })).toHaveCount(1);

  await open(page, "/imports");
  await expect(page.getByLabel("Destination account").locator("option", { hasText: "#87041026" })).toHaveCount(0);
  await open(page, "/accounts");
  await expect(page.getByRole("button", { name: "All accounts (4)" })).toBeVisible();
  await page.getByRole("button", { name: "Archived (1)" }).click();
  await expect(row(page, "Alpha Pro 50K")).toContainText("+$868.68");
  await button(page, "Restore Alpha Pro 50K").click();
  await expect(page.getByRole("button", { name: "Archived (0)" })).toBeVisible();
  await expect(page.getByRole("button", { name: "All accounts (5)" })).toBeVisible();
});

test("an empty account needs the exact phrase, and deleting it leaves everything else", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await addEmptyAccount(page);
  const dialog = page.getByRole("alertdialog", { name: "Delete account permanently?" });
  const confirm = dialog.getByLabel("Enter this text exactly to confirm");
  const remove = dialog.getByRole("button", { name: "Delete account" });

  await button(page, "Delete Empty 10K").click();
  await expect(dialog).toContainText("It cannot be undone");
  await expect(dialog.locator(".stat-line strong")).toHaveText(["0", "0", "0", "0", "0"]);
  for (const text of ["", "DELETE", "delete Empty 10K", "DELETE Empty 10K ", "DELETE Other 10K"]) {
    await confirm.fill(text);
    await expect(remove).toBeDisabled();
    await confirm.press("Enter");
  }
  await confirm.fill("DELETE Empty 10K");
  await expect(remove).toBeEnabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  expect(await saved(page, "accounts")).toHaveLength(2);

  // Reopening starts empty; the copied phrase can be pasted.
  await button(page, "Delete Empty 10K").click();
  await expect(confirm).toHaveValue("");
  await dialog.getByRole("button", { name: "Copy confirmation" }).click();
  await expect(dialog.getByText("Copied.")).toBeVisible();
  await confirm.focus();
  await page.keyboard.press("ControlOrMeta+V");
  await expect(confirm).toHaveValue("DELETE Empty 10K");
  await remove.dblclick();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Empty 10K was deleted.")).toBeVisible();
  await expect(page.locator("#account-notice")).toBeFocused();
  await expect(row(page, "Empty 10K")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "All accounts (6)" })).toBeVisible();
  expect((await saved(page, "accounts")).map((a: { id: string }) => a.id)).toEqual(["manual-other"]);
  expect(await saved(page, "assignments")).toEqual({ "manual-other": ["crt"] });

  await open(page, "/accounts/manual-empty");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Account not found");
  await open(page, "/strategies/snr");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("SNR");
});

test("deleting the selected account resets the filters that pointed at it", async ({ page }) => {
  await addEmptyAccount(page);
  await page.locator("#sidebar").getByRole("link", { name: "Calendar" }).click();
  await page.getByLabel("Calendar account scope").selectOption("manual-empty");
  await page.locator("#sidebar").getByRole("link", { name: "Overview" }).click();
  await page.getByLabel("Overview account").selectOption("manual-empty");
  await page.locator("#sidebar").getByRole("link", { name: "Accounts", exact: true }).click();
  await button(page, "Delete Empty 10K").click();
  await page.getByLabel("Enter this text exactly to confirm").fill("DELETE Empty 10K");
  await page.getByRole("button", { name: "Delete account" }).click();
  await expect(page.locator(".account-row")).toHaveCount(6);
  await page.locator("#sidebar").getByRole("link", { name: "Overview" }).click();
  await expect(page.getByLabel("Overview account")).toHaveValue("all");
  await page.locator("#sidebar").getByRole("link", { name: "Calendar" }).click();
  await expect(page.getByLabel("Calendar account scope")).toHaveValue("all");
});

test("a record added in another tab stops the deletion until the new counts are confirmed", async ({ page, context }) => {
  await addEmptyAccount(page);
  await button(page, "Delete Empty 10K").click();
  await page.getByLabel("Enter this text exactly to confirm").fill("DELETE Empty 10K");
  const other = await context.newPage();
  await open(other, "/accounts");
  await other.evaluate((prefix) => {
    const record = { id: "M-x", account: "manual-empty", date: "2026-12-19", kind: "Evaluation fee", group: "expense", amount: 10, status: "Paid", source: "Manual preview" };
    localStorage.setItem(`${prefix}cash`, JSON.stringify([record]));
  }, PREFIX);
  await page.getByRole("button", { name: "Delete account" }).click();
  await expect(page.getByRole("alertdialog").getByRole("alert")).toContainText("Nothing was deleted");
  expect(await saved(page, "accounts")).toHaveLength(2);
  await expect(page.getByRole("alertdialog").locator(".stat-line strong")).toHaveText(["0", "1", "0", "0", "0"]);
  await page.getByRole("button", { name: "Delete account" }).click();
  await expect(page.getByText("Empty 10K was deleted.")).toBeVisible();
  expect(await saved(page, "cash")).toEqual([]);
});

test("dialogs and action columns fit a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await addEmptyAccount(page);
  for (const [name, role] of [["Delete Empty 10K", "alertdialog"], ["Edit Empty 10K", "dialog"]] as const) {
    await button(page, name).click();
    const box = (await page.getByRole(role).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await page.getByRole(role).getByRole("button", { name: "Cancel" }).click();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test("an open dialog shows only its own scrollbar, and dragging it keeps the dialog open", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 440 });
  await addEmptyAccount(page);
  const opacity = (axis: string) => page.locator(`.auto-scrollbar[data-axis=${axis}]`).evaluate((el) => Number(getComputedStyle(el).opacity));
  await button(page, "Delete Empty 10K").focus();
  await showsBar(page, "x", () => page.locator(".scroll-table").evaluate((el) => el.scrollBy({ left: -8 })));
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  // Looks every 50 ms: by default the last look is at 350 ms, so the 600 ms were never used.
  await expect.poll(() => opacity("x"), { timeout: 600, intervals: [50] }).toBe(0);

  await dialog.hover({ position: { x: 100, y: 100 } });
  await showsBar(page, "y", () => page.mouse.wheel(0, 40));
  const before = await dialog.evaluate((el) => el.scrollTop);
  const thumb = (await page.locator(".auto-scrollbar[data-axis=y]").boundingBox())!;
  await page.mouse.move(thumb.x + 3, thumb.y + 10);
  await page.mouse.down();
  await page.mouse.move(thumb.x + 3, thumb.y + 60, { steps: 4 });
  await page.mouse.up();
  expect(await dialog.evaluate((el) => el.scrollTop)).toBeGreaterThan(before);
  await expect(dialog).toBeVisible();
});
