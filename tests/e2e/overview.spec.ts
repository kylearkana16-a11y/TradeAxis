import { expect, test, type Page } from "@playwright/test";
import { hydrated, open } from "./hydrated";

const finance = (page: Page) => page.locator(".ov-finance-box .metric-val");
const metrics = (page: Page) => page.locator(".metric-val");
const options = (page: Page) => page.getByLabel("Overview account").locator("option");
const headline = (page: Page) => page.locator(".chart-summary strong");
const chartTab = (page: Page, name: string) => page.getByRole("group", { name: "Performance metric" }).getByRole("button", { name, exact: true });

let problems: string[];
test.beforeEach(async ({ page }) => {
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  await open(page, "/");
  await expect(page.locator(".recharts-area-curve")).toHaveCount(1);
});
test.afterEach(() => expect(problems).toEqual([]));

test("the three finance modes show their own cards, and the choice is saved", async ({ page }) => {
  const type = page.getByLabel("Finance type");
  await expect(type).toHaveValue("all");
  await expect(options(page)).toHaveCount(6);
  await expect(finance(page)).toHaveText(["$875.00", "$2,250.00", "+$1,474.00", "168.5%"]);
  await expect(page.locator(".ov-finance-box .metric-label")).toHaveText(["Expenses", "Payouts received", "Net financial result", "Financial ROI"]);

  await type.selectOption("prop");
  await expect(options(page)).toHaveCount(5);
  await expect(metrics(page)).toHaveText(["$846.00", "$2,250.00", "+$1,503.00", "177.7%", "+$997.04", "36.7%", "1.97", "30"]);

  await page.getByLabel("Overview account").selectOption("acg");
  await type.selectOption("live");
  await expect(page.getByLabel("Overview account")).toHaveValue("all");
  await expect(options(page)).toHaveCount(2);
  await expect(page.locator(".ov-finance-box")).toHaveCount(1);
  await expect(page.locator(".ov-finance-box .metric-label")).toHaveText(["Deposits", "Withdrawals", "Net funding", "Net trading profit"]);
  await expect(metrics(page)).toHaveText(["$500.00", "$0.00", "+$500.00", "+$2,282.74", "+$2,282.74", "83.3%", "14.70", "12"]);
  // Funding is neither a gain nor a loss.
  await expect(finance(page).nth(2)).not.toHaveClass(/positive|negative/);
  await page.reload();
  await hydrated(page);
  await expect(type).toHaveValue("live");
});

test("sections keep the approved order, without the former tables and charts", async ({ page }) => {
  await expect(page.locator(".account-row")).toHaveCount(0);
  for (const name of ["Accounts", "Realized P&L", "Prop cash flow", "Broker funding"]) await expect(page.getByRole("heading", { name, exact: true })).toHaveCount(0);
  const tops = [];
  for (const name of ["Trading performance", "Performance", "Performance Breakdown", "Trading calendar"]) {
    tops.push((await page.getByRole("heading", { name, exact: true }).boundingBox())!.y);
  }
  expect([...tops].sort((a, b) => a - b)).toEqual(tops);
});

test("one chart switches metric, unit and description", async ({ page }) => {
  await expect(headline(page)).toHaveText("+$3,279.78");
  // The whole portfolio has every figure: weighted by capital, summed balances, and the winning profit kept.
  for (const [name, value, text] of [["Growth", "+2.65%", "Not equity growth"], ["Balance", "$134,690.00", "not owned capital"], ["Profit Retention", "+73.32%", "gross winning-trade profit"]]) {
    await chartTab(page, name).click();
    await expect(headline(page), name).toHaveText(value);
    await expect(page.locator(".recharts-area-curve"), name).toHaveCount(1);
    await expect(page.locator("[data-slot=card]", { has: page.getByRole("heading", { name: "Performance", exact: true }) }), name).toContainText(text);
  }
  await chartTab(page, "Cash Flow").click();
  await expect(headline(page)).toHaveText("+$1,474.00");

  await page.getByLabel("Overview account").selectOption("acg");
  await expect(headline(page)).toHaveText("+$2,101.00");
  await chartTab(page, "Profit Retention").click();
  await expect(headline(page)).toHaveText("+72.27%");
  await chartTab(page, "Growth").click();
  await expect(headline(page)).toHaveText("+1.73%");
  await expect(page.locator(".recharts-cartesian-axis-tick-value", { hasText: "%" }).first()).toBeVisible();
  await chartTab(page, "Balance").click();
  await expect(headline(page)).toHaveText("$52,040.00");
  await chartTab(page, "Realized P&L").click();
  await expect(headline(page)).toHaveText("+$868.68");
  const chart = page.getByRole("group", { name: "Performance chart" });
  await chart.locator("svg.recharts-surface").hover();
  await expect(chart.locator(".recharts-tooltip-wrapper")).toContainText("Realized P&L");
});

test("the radial breakdown switches content and explains itself on hover", async ({ page }) => {
  const arc = page.locator("[data-radial]");
  await expect(arc.locator("line")).toHaveCount(66);
  await expect(arc.getByRole("img")).toHaveAccessibleName(/Trading Profit: Net trading profit \+\$3,279\.78\. Live trading \+\$2,282\.74, 69\.6%; Prop firms \+\$997\.04, 30\.4%/);
  await arc.locator("line").nth(5).hover();
  await expect(arc.getByRole("tooltip")).toContainText("Live trading");
  for (const [kind, text] of [["allocation", "$125,000.00"], ["distribution", "5"], ["expenses", "$875.00"], ["activity", "42"], ["strategy", "+$3,279.78"]]) {
    await page.getByLabel("Breakdown", { exact: true }).selectOption(kind);
    await expect(arc).toContainText(text);
  }
  const chart = await page.locator("[data-slot=card]", { has: page.getByRole("heading", { name: "Performance", exact: true }) }).boundingBox();
  const radial = await page.locator("[data-slot=card]", { has: page.getByRole("heading", { name: "Performance Breakdown" }) }).boundingBox();
  expect(radial!.y).toBe(chart!.y);
  expect(radial!.height).toBe(chart!.height);
  expect(radial!.width / (radial!.width + chart!.width)).toBeCloseTo(0.3, 1);
  await page.setViewportSize({ width: 768, height: 1024 });
  await expect.poll(async () => (await arc.boundingBox())!.y).toBeGreaterThan(chart!.y + chart!.height);
});

test("account and period filters drive metrics, charts and calendar", async ({ page }) => {
  await page.getByLabel("Finance type").selectOption("prop");
  await page.getByLabel("Overview account").selectOption("acg");
  await expect(metrics(page)).toHaveText(["$149.00", "$2,250.00", "+$2,101.00", "1410.1%", "+$868.68", "50.0%", "3.61", "12"]);
  await expect(headline(page)).toHaveText("+$868.68");
  await expect(page.locator(".calendar-summary")).toContainText("+$868.68");

  await page.getByLabel("Overview account").selectOption("old");
  await expect(metrics(page)).toHaveText(["$99.00", "$0.00", "$0.00", "0.0%", "—", "N/A", "N/A", "0"]);
  await page.getByLabel("Overview period").selectOption("all");
  await expect(metrics(page)).toHaveText(["$498.00", "$0.00", "−$399.00", "-80.1%", "+$280.00", "66.7%", "4.50", "3"]);
});

test("every part of the Overview follows the finance scope, the account and the strategy", async ({ page }) => {
  const net = page.locator(".metric-val").nth(4);
  const monthly = page.getByTestId("monthly-analytics");
  const summary = page.locator(".calendar-summary");
  const same = async (value: string) => {
    await expect(net).toHaveText(value);
    await expect(headline(page)).toHaveText(value);
    await expect(summary).toContainText(value);
    await expect(page.locator("[data-radial]")).toContainText(value);
    await expect(monthly).toContainText(value);
  };
  await same("+$3,279.78");
  await page.getByLabel("Finance type").selectOption("prop");
  await same("+$997.04");
  await page.getByLabel("Finance type").selectOption("live");
  await same("+$2,282.74");
  await page.getByLabel("Finance type").selectOption("all");
  await page.getByLabel("Overview account").selectOption("edge");
  await same("+$295.00");

  // A strategy counts its tagged trades. Capital and cash are not split by it.
  await page.getByLabel("Overview account").selectOption("all");
  await page.getByLabel("Overview strategy").selectOption("crt");
  const value = (await net.textContent())!;
  expect(value).not.toBe("+$3,279.78");
  await same(value);
  for (const name of ["Growth", "Balance", "Cash Flow"]) {
    await chartTab(page, name).click();
    await expect(headline(page), name).toHaveText("N/A");
  }
  // Retention needs only the tagged trades. This strategy lost money, so it is below zero.
  await chartTab(page, "Profit Retention").click();
  await expect(headline(page)).toHaveText("−4.79%");
  await page.getByRole("button", { name: /^View 2026-12-01 / }).click();
  await expect(page).toHaveURL(/strategy=crt/);
  await expect(page.getByText(/CRT trades/)).toBeVisible();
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

test("choices made before hydration are applied, not just displayed", async ({ page }) => {
  // Holds the scripts back so the choices are certain to land on server-rendered HTML.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/_next/static/**/*.js", async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/", { waitUntil: "commit" });
  await page.getByLabel("Overview period").selectOption("week");
  await page.getByLabel("Overview account").selectOption("edge");
  await expect(page.locator("html")).not.toHaveAttribute("data-hydrated");
  release();
  await hydrated(page);
  await page.getByRole("button", { name: "Portfolio report" }).click();
  await expect(page.getByLabel("From")).toHaveValue("2026-12-14");
  await expect(page.getByRole("combobox", { name: "Accounts" })).toHaveValue("edge");
});
