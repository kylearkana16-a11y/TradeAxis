import { expect, test, type Page } from "@playwright/test";

/** Expected figures were read from docs/design/TradeAxis_UI_Preview_V13.html in the same state. */
const metrics = (page: Page) => page.locator(".metric-val");
const accountRows = (page: Page) => page.locator(".account-row strong");
const options = (page: Page) => page.getByLabel("Overview account").locator("option");

let problems: string[];
test.beforeEach(async ({ page }) => {
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  await page.goto("/");
  // Selections made before hydration are discarded, so wait until React has attached to the controls and drawn the charts.
  await page.waitForFunction(() => {
    const control = document.querySelector("main select");
    return control !== null && Object.keys(control).some((key) => key.startsWith("__reactProps"));
  });
  await expect(page.locator(".recharts-area-curve")).toHaveCount(2);
});
test.afterEach(() => expect(problems).toEqual([]));

test("finance type shows one section and filters accounts", async ({ page }) => {
  await expect(page.locator(".ov-finance-box")).toHaveCount(1);
  await expect(page.locator(".ov-finance-box .metric")).toHaveCount(4);
  await expect(options(page)).toHaveCount(5);
  await expect(metrics(page)).toHaveText(["$846.00", "$2,250.00", "+$1,503.00", "177.7%", "+$997.04", "36.7%", "1.97", "30"]);

  await page.getByLabel("Overview account").selectOption("acg");
  await page.getByLabel("Finance type").selectOption("live");
  await expect(page.getByLabel("Overview account")).toHaveValue("all");
  await expect(options(page)).toHaveCount(2);
  await expect(page.locator(".ov-finance-box")).toHaveCount(1);
  await expect(page.locator(".ov-finance-box .metric")).toHaveCount(4);
  await expect(metrics(page)).toHaveText(["$500.00", "$0.00", "$0.00", "+$500.00", "+$2,282.74", "83.3%", "14.70", "12"]);
  await expect(page.getByRole("heading", { name: "Broker funding" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Prop cash flow" })).toHaveCount(0);
});

test("account and period filters drive metrics, charts, table and calendar", async ({ page }) => {
  await page.getByLabel("Overview account").selectOption("acg");
  await expect(metrics(page)).toHaveText(["$149.00", "$2,250.00", "+$2,101.00", "1410.1%", "+$868.68", "50.0%", "3.61", "12"]);
  await expect(page.locator(".chart-summary strong")).toHaveText(["+$868.68", "+$2,101.00"]);
  await expect(accountRows(page)).toHaveCount(1);
  await expect(page.locator(".cal-compact")).toContainText("+$868.68");

  await page.getByLabel("Overview account").selectOption("old");
  await expect(metrics(page)).toHaveText(["$99.00", "$0.00", "$0.00", "0.0%", "—", "N/A", "N/A", "0"]);
  await page.getByLabel("Overview period").selectOption("all");
  await expect(metrics(page)).toHaveText(["$498.00", "$0.00", "−$399.00", "-80.1%", "+$280.00", "66.7%", "4.50", "3"]);
});

test("portfolio report opens Reports", async ({ page }) => {
  await page.getByRole("button", { name: "Portfolio report" }).click();
  await expect(page).toHaveURL("/reports");
});

test("mobile layout does not overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // Polls because the sidebar margin animates after the resize, as in V13.
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});
