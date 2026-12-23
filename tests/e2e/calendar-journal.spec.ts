import { expect, test, type Page } from "@playwright/test";
import { open } from "./hydrated";

/** Expected figures were read from docs/design/TradeAxis_UI_Preview_V13.html in the same state. */
const metrics = (page: Page) => page.locator("main .metric-val");
const rows = (page: Page) => page.locator("main .account-row");
const title = (page: Page) => page.getByRole("heading", { level: 1 });

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const image = (name: string, mimeType = "image/png") => ({ name, mimeType, buffer: PNG });

let problems: string[];
test.beforeEach(({ page }) => {
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(`${m.text()} ${m.location().url}`));
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("request", (r) => {
    if (/^(https?|wss?):/.test(r.url()) && new URL(r.url()).hostname !== "localhost") problems.push(`external request: ${r.url()}`);
  });
});
test.afterEach(() => expect(problems).toEqual([]));

test("calendar filters by account, month and display mode", async ({ page }) => {
  await open(page, "/calendar");
  const first = page.getByRole("button", { name: /^View 2026-12-01 / });
  await expect(first).toContainText("+$341.67");
  await expect(first).not.toContainText("Prop cash");
  await page.getByRole("button", { name: "Cash flow" }).click();
  await expect(first).toContainText("−$149");
  await expect(first).not.toContainText("trades");
  await page.getByRole("button", { name: "Both" }).click();
  await expect(first).toContainText("P&L +$341.67");
  await expect(first).toContainText("Cash −$149");

  await page.getByLabel("Calendar account scope").selectOption("acg");
  await expect(first).toContainText("P&L +$180");
  await expect(page.locator(".calendar-summary")).toContainText("+$868.68");
  await page.getByRole("button", { name: "Previous month" }).click();
  await expect(page.getByText("November 2026")).toBeVisible();
  await expect(first).toHaveCount(0);
});

test("a date opens its daily overview, moves between days and returns", async ({ page }) => {
  await open(page, "/calendar");
  await page.getByRole("button", { name: /^View 2026-12-01 / }).click();
  await expect(page).toHaveURL(/\/calendar\/2026-12-01\?scope=all/);
  await expect(title(page)).toHaveText("Tuesday, December 1, 2026");
  await expect(metrics(page)).toHaveText(["+$341.67", "3", "66.7%", "5.10", "$149.00", "$0.00", "$0.00", "−$149.00"]);

  await page.getByRole("button", { name: "Previous date" }).click();
  await expect(title(page)).toHaveText("Monday, November 30, 2026");
  await expect(metrics(page).first()).toHaveText("—");
  await page.getByRole("button", { name: "Next date" }).click();
  await expect(title(page)).toHaveText("Tuesday, December 1, 2026");

  // Choosing an account narrows both trading and cash to it.
  await page.locator("tr", { hasText: "Personal Live" }).getByRole("button", { name: /^View day/ }).click();
  await expect(page).toHaveURL(/scope=personal/);
  await expect(metrics(page)).toHaveText(["+$245.00", "1", "100.0%", "N/A", "$0.00", "$0.00", "$0.00", "$0.00"]);

  await rows(page).first().click();
  await expect(title(page)).toContainText("T-1003");
  await page.getByRole("link", { name: "Back to daily overview" }).click();
  await expect(page).toHaveURL(/\/calendar\/2026-12-01\?scope=personal/);
  await page.getByRole("link", { name: "Back to calendar" }).click();
  await expect(page).toHaveURL("/calendar");
});

test("pending payouts and transfers stay out of settled prop cash", async ({ page }) => {
  await open(page, "/calendar/2026-12-18");
  await expect(page.locator(".stat-line", { hasText: "Pending payouts" })).toContainText("$750.00");
  await expect(metrics(page).last()).toHaveText("$0.00");
  await open(page, "/calendar/2026-12-03?scope=live");
  await expect(page.locator(".stat-line", { hasText: "Personal transfers" })).toContainText("+$500.00");
  await expect(metrics(page).last()).toHaveText("$0.00");
});

test("an account calendar opens that account's day and returns to the account", async ({ page }) => {
  await open(page, "/accounts/acg");
  await page.getByRole("button", { name: /^View 2026-12-01 / }).click();
  await expect(page).toHaveURL(/\/calendar\/2026-12-01\?scope=acg/);
  await expect(metrics(page).first()).toHaveText("+$180.00");
  await page.getByRole("link", { name: "Back to calendar" }).click();
  await expect(page).toHaveURL("/accounts/acg");
});

test("journal filters and search keep their state across a trade visit", async ({ page }) => {
  await open(page, "/journal");
  await expect(rows(page)).toHaveCount(42);
  await page.getByLabel("Account filter").selectOption("acg");
  await expect(metrics(page)).toHaveText(["+$868.68", "50.0%", "3.61", "12"]);
  await expect(rows(page)).toHaveCount(12);
  await page.getByLabel("Search trades").fill("t-1001");
  await expect(rows(page)).toHaveCount(1);
  await rows(page).getByRole("button").click();
  await expect(title(page)).toHaveText("XAUUSD · T-1001");
  await expect(metrics(page)).toHaveText(["+$180.00", "+$183.20", "$3.20", "+2.16R"]);
  await page.getByRole("link", { name: "Back to trade history" }).click();
  await expect(page.getByLabel("Search trades")).toHaveValue("t-1001");
  await page.getByLabel("Has images").check();
  await expect(page.getByText("No matching trades.")).toBeVisible();
});

test("the trade explorer filters, sorts, pages and shows every execution field", async ({ page }) => {
  await open(page, "/journal");
  await page.getByLabel("Date range").selectOption("all");
  await expect(rows(page)).toHaveCount(48);
  await page.getByLabel("Trades per page").selectOption("25");
  await expect(rows(page)).toHaveCount(25);
  await page.getByRole("button", { name: "Next trades" }).click();
  await expect(rows(page)).toHaveCount(23);
  await expect(page.getByRole("button", { name: "Next trades" })).toBeDisabled();

  await page.getByRole("button", { name: "Net P&L" }).click();
  await expect(rows(page).first()).toContainText("+$412.00");
  await page.getByRole("button", { name: "Net P&L" }).click();
  await expect(page.getByRole("columnheader", { name: "Net P&L" })).toHaveAttribute("aria-sort", "ascending");
  await expect(rows(page).first()).toContainText("−$83.33");

  await page.getByLabel("Trade outcome").selectOption("win");
  await page.getByLabel("Trade side").selectOption("Sell");
  await page.getByLabel("Trade session").selectOption("newyork");
  await expect(rows(page).first()).not.toContainText("−$");
  await page.getByRole("button", { name: "All columns" }).click();
  await expect(page.getByRole("columnheader")).toHaveCount(25);
  await expect(rows(page).first()).toContainText("New York");
  const width = page.viewportSize()!.width;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
});

test("one Save Journal keeps strategy, notes, lessons and improvements together, and supports Unassigned", async ({ page }) => {
  await open(page, "/journal/T-1001");
  const strategy = page.getByLabel("Primary trade strategy");
  await expect(strategy).toHaveValue("snr");
  // No separate strategy or risk save remains.
  await expect(page.getByRole("button", { name: /^Save (strategy|risk)$/ })).toHaveCount(0);
  const fill = async () => {
    await page.getByLabel("Trade notes").fill("Clean retest.");
    await strategy.selectOption("unassigned");
    await page.getByLabel("Lessons learned").fill("Hold longer.");
    await page.getByLabel("Improvements").fill("Trail the stop.");
  };
  await fill();
  await expect(page.getByText("Unsaved changes.")).toBeVisible();
  // Cancel restores the saved values.
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(strategy).toHaveValue("snr");
  await expect(page.getByLabel("Trade notes")).toHaveValue("");
  await fill();
  await page.getByRole("button", { name: "Save journal" }).click();
  await expect(page.getByText("Saved locally in this preview.")).toBeVisible();

  await page.reload();
  await expect(strategy).toHaveValue("unassigned");
  await expect(page.locator(".stat-line", { hasText: "Strategy" })).toContainText("Unassigned");
  await expect(page.getByLabel("Trade notes")).toHaveValue("Clean retest.");
  await expect(page.getByLabel("Lessons learned")).toHaveValue("Hold longer.");
  await expect(page.getByLabel("Improvements")).toHaveValue("Trail the stop.");
  await expect(metrics(page).first()).toHaveText("+$180.00");

  await open(page, "/journal");
  await page.getByLabel("Search trades").fill("unassigned");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("Notes saved");
  await expect(metrics(page).last()).toHaveText("42");
});

test("screenshots attach by category, preview, persist and can be removed", async ({ page }) => {
  await open(page, "/journal/T-1002");
  const upload = page.getByLabel("Upload trade screenshots");
  const cards = page.locator(".attachment-card");
  await page.getByLabel("Trade notes").fill("Typed before upload");
  await page.getByLabel("Screenshot type").selectOption("Entry");
  await upload.setInputFiles([image("entry-1.png"), image("entry-2.png"), image("vector.svg", "image/svg+xml")]);
  await expect(cards).toHaveCount(2);
  await expect(page.getByText("vector.svg: unsupported image type.")).toBeVisible();
  await page.getByLabel("Screenshot type").selectOption("Exit");
  await upload.setInputFiles(image("exit.png"));
  await expect(cards.locator("small")).toHaveText(["Manual upload · Entry", "Manual upload · Entry", "Manual upload · Exit"]);
  // An upload never saves typed text: only Save Journal does.
  await page.getByRole("button", { name: "Save journal" }).click();
  await expect(page.getByText("Saved locally in this preview.")).toBeVisible();

  await page.reload();
  await expect(cards).toHaveCount(3);
  await expect(page.getByLabel("Trade notes")).toHaveValue("Typed before upload");
  await cards.first().locator("img").click();
  const viewer = page.getByRole("dialog", { name: "entry-1.png" });
  await expect(viewer.getByRole("img", { name: "entry-1.png" })).toBeVisible();
  await viewer.getByRole("button", { name: /Close/ }).click();
  await expect(viewer).toBeHidden();

  await page.getByRole("button", { name: "Remove entry-1.png" }).click();
  await expect(cards).toHaveCount(2);
  await upload.setInputFiles(Array.from({ length: 7 }, (_, i) => image(`more-${i}.png`)));
  await expect(cards).toHaveCount(8);
  await expect(page.getByText("Maximum 8 images per trade in this preview.")).toBeVisible();

  await page.locator("#sidebar").getByRole("link", { name: "Journal" }).click();
  await page.getByLabel("Has images").check();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("8 images");
});

test("unknown trades and dates are reported", async ({ page }) => {
  await open(page, "/journal/nope");
  await expect(title(page)).toHaveText("Trade not found");
  expect((await page.request.get("/calendar/2026-02-30")).status()).toBe(404);
});

test.describe("in a browser outside Manila", () => {
  test.use({ timezoneId: "America/Los_Angeles" });
  test("dates stay on the reporting day", async ({ page }) => {
    await open(page, "/calendar/2026-12-01");
    await expect(title(page)).toHaveText("Tuesday, December 1, 2026");
    await page.getByRole("button", { name: "Next date" }).click();
    await expect(title(page)).toHaveText("Wednesday, December 2, 2026");
  });
});

test("mobile layouts do not overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/calendar", "/calendar/2026-12-03", "/journal", "/journal/T-1001"]) {
    await open(page, path);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBe(390);
  }
});

test("no page offers manual trade creation (P2F-R)", async ({ page }) => {
  for (const path of ["/", "/journal", "/calendar", "/accounts", "/accounts/acg", "/analytics", "/strategies", "/journal/T-1001"]) {
    await open(page, path);
    await expect(page.getByRole("heading", { level: 1 }), path).toBeVisible();
    await expect(page.getByRole("button", { name: /add (manual )?trade|new trade|record trade/i }), path).toHaveCount(0);
    await expect(page.getByRole("link", { name: /add (manual )?trade|new trade/i }), path).toHaveCount(0);
    await expect(page.getByText(/add manual trade/i), path).toHaveCount(0);
  }
});
