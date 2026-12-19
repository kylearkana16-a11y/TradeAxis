import { expect, test, type Page } from "@playwright/test";

/** Expected figures were read from docs/design/TradeAxis_UI_Preview_V13.html in the same state. */
const metrics = (page: Page) => page.locator("main .metric-val");
const panel = (page: Page, title: string) =>
  page.locator("main .panel").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
const row = (page: Page, title: string, name: string) => panel(page, title).getByRole("row").filter({ hasText: name });
const card = (page: Page, name: string) =>
  page.locator(".strategy-list-row").filter({ has: page.getByRole("heading", { name, exact: true }) });

/** Interactions made before hydration are discarded, so wait until React has attached to the page. */
async function open(page: Page, path: string) {
  await page.goto(path);
  await page.waitForFunction(() => {
    const el = document.querySelector("main button, main a");
    return el !== null && Object.keys(el).some((key) => key.startsWith("__reactProps"));
  });
}

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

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

async function attribute(page: Page, tradeId: string, strategy: string) {
  await open(page, `/journal/${tradeId}`);
  await page.getByLabel("Primary trade strategy").selectOption(strategy);
  await page.getByRole("button", { name: "Save strategy" }).click();
  await expect(page.getByText("Primary strategy updated.")).toBeVisible();
}

test("analytics filters by account, period, instrument and strategy", async ({ page }) => {
  await open(page, "/analytics");
  await expect(metrics(page).nth(3)).toHaveText("42");
  await page.getByLabel("Account filter").selectOption("acg");
  await expect(metrics(page).first()).toHaveText("+$868.68");
  await expect(metrics(page).nth(3)).toHaveText("12");
  const advanced = panel(page, "Advanced statistics");
  await expect(advanced).toContainText("Expectancy per trade+$72.39");
  await expect(advanced).toContainText("Realized RN/A — initial risk not supplied");

  await page.getByLabel("Account filter").selectOption("edge");
  await page.getByLabel("Instrument filter").selectOption("EURUSD");
  await expect(metrics(page).first()).toHaveText("+$140.00");
  await expect(metrics(page).nth(3)).toHaveText("2");
  await expect(page.getByText("not split by instrument or strategy")).toBeVisible();
  await page.getByLabel("Strategy filter").selectOption("snr");
  await expect(metrics(page).nth(3)).toHaveText("0");
  await expect(metrics(page).nth(1)).toHaveText("N/A");
  await page.getByLabel("Strategy filter").selectOption("crt");
  await expect(metrics(page).nth(3)).toHaveText("2");
  await expect(panel(page, "Strategy comparison").locator("tbody tr")).toHaveCount(1);
});

test("creating a strategy assigns accounts without claiming their trades", async ({ page }) => {
  await open(page, "/strategies");
  await page.getByRole("button", { name: "+ Create strategy" }).click();
  await page.getByRole("button", { name: "Save strategy" }).click();
  await expect(page.getByText("Enter a strategy name (1–70 characters).")).toBeVisible();
  await page.getByLabel("Strategy name").fill("crt");
  await page.getByRole("button", { name: "Save strategy" }).click();
  await expect(page.getByText("Choose a unique strategy name.")).toBeVisible();

  await page.getByLabel("Strategy name").fill("Trend");
  await page.getByLabel("Entry criteria").fill("Break and retest");
  await page.getByRole("checkbox", { name: /Live trading account/ }).check();
  await page.getByRole("checkbox", { name: /Equity Edge 25K/ }).check();
  await page.getByLabel("Reference chart images (optional)").setInputFiles([
    { name: "setup.png", mimeType: "image/png", buffer: PNG },
    { name: "notes.txt", mimeType: "text/plain", buffer: PNG },
  ]);
  await page.getByRole("button", { name: "Save strategy" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Trend");
  await expect(page.getByText("Strategy saved in this browser. notes.txt: unsupported image type.")).toBeVisible();
  await expect(metrics(page).first()).toHaveText("—");
  await expect(metrics(page).nth(3)).toHaveText("0");
  await expect(row(page, "Performance by account", "Assigned")).toHaveCount(2);

  await page.reload();
  await page.getByRole("button", { name: "Strategy rules" }).click();
  await expect(page.getByText("Break and retest")).toBeVisible();
  await expect(page.getByRole("img", { name: "setup.png" })).toBeVisible();
});

test("saved reference images can be removed without changing the rest of the strategy", async ({ page }) => {
  await open(page, "/strategies");
  await page.getByRole("button", { name: "Edit SNR" }).click();
  await page.getByLabel("Reference chart images (optional)").setInputFiles([
    { name: "one.png", mimeType: "image/png", buffer: PNG },
    { name: "two.png", mimeType: "image/png", buffer: PNG },
  ]);
  await page.getByRole("button", { name: "Save strategy" }).click();
  await expect(page).toHaveURL("/strategies/snr");
  const saved = () =>
    page.evaluate(() => ({
      strategies: JSON.parse(localStorage.getItem("tradeaxis.preview.strategies")!) as { id: string; images: { name: string }[] }[],
      assignments: localStorage.getItem("tradeaxis.preview.assignments"),
    }));
  const before = await saved();

  await open(page, "/strategies");
  await page.getByRole("button", { name: "Edit SNR" }).click();
  await page.getByRole("button", { name: "Remove one.png" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  expect(await saved()).toEqual(before);

  await page.getByRole("button", { name: "Edit SNR" }).click();
  await page.getByRole("button", { name: "Remove one.png" }).click();
  await expect(page.getByText("1 image will be removed when you save.")).toBeVisible();
  await page.getByRole("button", { name: "Save strategy" }).click();
  await expect(page).toHaveURL("/strategies/snr");
  const strategies = before.strategies.map((s) => (s.id === "snr" ? { ...s, images: s.images.filter((i) => i.name === "two.png") } : s));
  expect(await saved()).toEqual({ ...before, strategies });
  await page.getByRole("button", { name: "Strategy rules" }).click();
  await expect(page.locator(".strategy-images img")).toHaveCount(1);
});

test("editing changes the playbook and assignments but keeps tagged history", async ({ page }) => {
  await open(page, "/strategies");
  const before = await card(page, "SNR").innerText();
  expect(before).toContain("3 assigned accounts");
  await page.getByRole("button", { name: "Edit SNR" }).click();
  await page.getByLabel("Strategy name").fill("SNR Plus");
  for (const box of await page.locator(".strategy-check input").all()) await box.uncheck();
  await page.getByRole("button", { name: "Save strategy" }).click();
  await expect(page).toHaveURL("/strategies/snr");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("SNR Plus");
  await expect(row(page, "Performance by account", "Historical")).toHaveCount(3);
  await page.getByRole("link", { name: "‹ All strategies" }).click();
  expect(await card(page, "SNR Plus").innerText()).toBe(before.replace("\nSNR\n", "\nSNR Plus\n").replace("3 assigned", "0 assigned"));
  await open(page, "/journal/T-1001");
  await expect(page.getByLabel("Primary trade strategy").locator("option:checked")).toHaveText("SNR Plus · not currently assigned");
});

test("strategy results follow account type, account and period", async ({ page }) => {
  await open(page, "/strategies/breakout");
  const count = metrics(page).nth(3);
  await expect(count).toHaveText("14");
  await page.getByLabel("Strategy account type").selectOption("live");
  await expect(count).toHaveText("12");
  await expect(page.getByLabel("Strategy specific account").locator("option")).toHaveCount(2);
  await page.getByLabel("Strategy account type").selectOption("prop");
  await expect(count).toHaveText("2");
  await page.getByLabel("Strategy reporting period").selectOption("all");
  await expect(count).toHaveText("4");
  await page.getByLabel("Strategy specific account").selectOption("edge");
  await expect(count).toHaveText("2");
  await expect(page).toHaveURL("/strategies/breakout?scope=prop&account=edge");
  await page.getByRole("button", { name: "All accounts", exact: true }).click();
  await expect(count).toHaveText("4");
  await page.getByRole("button", { name: /^View results for Alpha Pro 50K$/ }).click();
  await expect(count).toHaveText("1");
});

test("strategy calendar, day and journal links return to where they were opened", async ({ page }) => {
  await open(page, "/strategies/snr?account=acg");
  await page.getByRole("button", { name: "Calendar", exact: true }).click();
  await page.getByRole("button", { name: /^View 2026-12-01 / }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("SNR · 2026-12-01");
  await expect(metrics(page).first()).toHaveText("+$180.00");
  await page.getByRole("button", { name: "Open journal for T-1001" }).click();
  // The day page has a link of the same name, so wait until the journal has replaced it.
  await expect(page).toHaveURL(/\/journal\/T-1001/);
  await page.getByRole("link", { name: "‹ Back to strategy" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("SNR · 2026-12-01");
  await page.getByRole("link", { name: "‹ Back to strategy" }).click();
  await expect(page).toHaveURL("/strategies/snr?account=acg&tab=calendar");
  await page.getByRole("button", { name: "Previous month" }).click();
  await expect(page.getByText("November 2026")).toBeVisible();

  await open(page, "/accounts/acg");
  await page.locator(".strategy-assigned-row").getByRole("button", { name: "SNR ›" }).click();
  await expect(page).toHaveURL("/strategies/snr?account=acg");
  await expect(page.getByLabel("Strategy specific account")).toHaveValue("acg");
});

test("journal attribution updates every page and keeps Unassigned trades", async ({ page }) => {
  await open(page, "/analytics");
  const total = await metrics(page).allInnerTexts();
  await expect(row(page, "Strategy comparison", "SNR").getByRole("cell").nth(1)).toHaveText("14");
  await expect(row(page, "Strategy comparison", "Unassigned").getByRole("cell").nth(1)).toHaveText("0");

  await attribute(page, "T-1001", "unassigned");
  await open(page, "/analytics");
  await expect(row(page, "Strategy comparison", "SNR").getByRole("cell").nth(1)).toHaveText("13");
  await expect(row(page, "Strategy comparison", "Unassigned")).toContainText("+$180.00");
  expect(await metrics(page).allInnerTexts()).toEqual(total);

  await attribute(page, "T-1001", "crt");
  await open(page, "/strategies");
  await expect(card(page, "CRT")).toContainText("Closed trades\n15", { useInnerText: true });
  await page.getByRole("button", { name: "Overview of CRT" }).click();
  await expect(row(page, "Performance by account", "#87041026")).toContainText("+$180.00");
  await expect(metrics(page).nth(3)).toHaveText("15");
});

test("unknown strategies and mobile layouts", async ({ page }) => {
  await open(page, "/strategies/missing");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Strategy not found");
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/analytics", "/strategies", "/strategies/snr"]) {
    await open(page, path);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  }
});
