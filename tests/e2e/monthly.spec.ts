import { expect, test, type Page } from "@playwright/test";
import { open } from "./hydrated";

let problems: string[];
test.beforeEach(({ page }) => {
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
});
test.afterEach(() => expect(problems).toEqual([]));

const card = (page: Page) => page.getByTestId("monthly-analytics");
/** Every started month with its value, e.g. "Dec 2026: +$500.00". */
const month = (page: Page, name: string) => card(page).getByLabel("Month", { exact: true }).locator("option", { hasText: new RegExp(`^${name.slice(0, 3)} 2026`) });
const metrics = (page: Page) => page.locator("main .metric-val");

test("Monthly Analytics closes the Overview and matches its cards", async ({ page }) => {
  await open(page, "/");
  const [monthly, calendar] = [await card(page).boundingBox(), await page.locator(".calendar-summary").boundingBox()];
  expect(monthly!.y).toBeGreaterThan(calendar!.y + calendar!.height);
  await expect(month(page, "December")).toHaveText("Dec 2026: +$3,279.78");
  await expect(month(page, "November")).toHaveText("Nov 2026: +$500.00");
  // A month without trades has no value. It is not zero.
  await expect(month(page, "March")).toHaveText("Mar 2026: no value");
  await expect(card(page).locator(".recharts-bar-rectangle path")).toHaveCount(2);
  // The axis names every month, and no second set of month buttons repeats them.
  await expect(card(page).locator(".recharts-xAxis-tick-labels text")).toHaveCount(12);
  await expect(card(page).getByRole("button")).toHaveText([/^Open month/]);

  for (const [metric, text] of [["count", "42"], ["winRate", "50.0%"], ["expenses", "$875.00"], ["cash", "+$1,474.00"]]) {
    await card(page).getByLabel("Monthly metric").selectOption(metric);
    await expect(month(page, "December"), metric).toHaveText(`Dec 2026: ${text}`);
  }
  await card(page).getByLabel("Monthly metric").selectOption("gain");
  await expect(month(page, "December")).toHaveText("Dec 2026: +2.65%");
  await page.getByLabel("Overview account").selectOption("acg");
  await expect(month(page, "December")).toHaveText("Dec 2026: +1.73%");
});

test("a month opens its full context and returns", async ({ page }) => {
  await open(page, "/");
  await page.getByLabel("Overview account").selectOption("acg");
  await card(page).locator(".recharts-bar-rectangle").last().click();
  await expect(page).toHaveURL(/\/calendar\/month\/2026-12\?scope=acg/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("December 2026");
  await expect(page.locator(".breadcrumb")).toHaveText("Calendar / 2026-12");
  await expect(metrics(page).first()).toHaveText("+$868.68");
  await expect(page.locator(".calendar-summary")).toContainText("+$868.68");
  for (const name of ["Month statistics", "Streaks in this month", "Financial summary", "Strategy breakdown", "Instrument breakdown", "Session breakdown", "Closed trades"]) {
    await expect(page.getByRole("heading", { name, exact: true }), name).toBeVisible();
  }
  await expect(page.locator("main .account-row")).toHaveCount(12);
  await page.getByRole("button", { name: "Previous month" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("November 2026");
  await expect(metrics(page).first()).toHaveText("+$220.00");
  await page.getByRole("link", { name: "Back" }).click();
  await expect(page).toHaveURL("/");
  // The month page has its own month; the shared calendar stays where it was.
  await expect(page.locator(".trading-calendar strong").first()).toHaveText("December 2026");
});

test("unknown months are reported and layouts do not overflow", async ({ page }) => {
  expect((await page.request.get("/calendar/month/2026-13")).status()).toBe(404);
  for (const width of [390, 768]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ["/", "/calendar/month/2026-12"]) {
      await open(page, path);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${path} ${width}`).toBe(width);
    }
  }
});
